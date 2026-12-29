import { useState, useCallback, useRef } from 'react';
import { GameSession } from '../game/GameSession';
import type { AnswerResult } from '../game/GameSession';
import {
  startGame as startGameAPI,
  getCurrentGame,
  fetchNextBatch,
  winnowWord,
  divulgeWord,
} from '../services/api';
import { loadSettings, getGuestBand, setGuestBand, DEFAULT_SETTINGS } from '../services/settings';
import { giveFeedback } from '../services/feedback';
import type { PreloadedWord, OptionDetail, CompleteGameResponse } from '../types/index';

/** The kinds of game there are. */
export type GameMode = 'endless';

export const GAME_MODES: GameMode[] = ['endless'];

/** Words asked for each time the queue runs low. */
const BATCH_SIZE = 10;

const MAX_STRIKES = 3;

interface UseGameResult {
  currentWord: PreloadedWord | null;
  /** The word's number in the run, counting from 1 */
  wordNumber: number;
  selectedDefinition: number | null;   // Position of the definition the player picked
  correctIndex: number | null;         // Position of the right one, once the server has said
  showResult: boolean;
  strikes: number;
  isLoading: boolean;
  error: string | null;
  answerError: string | null;          // The last answer could not be checked; the word is still open
  hintsRemaining: number;              // Current hint count, as reported by the server (0 for guests)
  sessionScore: number;                // Running session score
  streak: number;                      // Right answers in a row
  lastPoints: number | null;           // Points for the word just answered (null before an answer)
  winnowedIndices: number[];           // Definitions ruled out by hints on this word
  optionDetails: OptionDetail[] | null; // The entry behind each definition, once revealed
  divulgedEarly: boolean;              // The entries were asked for before answering (the word scores nothing)
  /** The run has ended (third strike) and its results are waiting */
  isRunOver: boolean;
  /** Start a run in this mode, or carry on the one already open */
  begin: (mode: GameMode, userId?: number) => Promise<void>;
  selectDefinition: (index: number) => Promise<AnswerResult | null>;
  nextWord: () => void;
  winnow: () => Promise<void>;
  divulge: () => Promise<void>;
  /** End the run and bank its score. Null if the server could not be reached. */
  endRun: () => Promise<CompleteGameResponse | null>;
}

/**
 * Everything the game screen needs to play a run: the word on screen, what
 * has been revealed about it, and the score, strikes and hints as the server
 * reports them.
 */
export function useGame(): UseGameResult {
  const [session, setSession] = useState<GameSession | null>(null);
  // Bumped whenever the session moves to another word, so the screen re-renders
  const [position, setPosition] = useState(0);
  const [answeredBefore, setAnsweredBefore] = useState(0);
  const [selectedDefinition, setSelectedDefinition] = useState<number | null>(null);
  const [correctIndex, setCorrectIndex] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [strikes, setStrikes] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);

  // The server owns the hint count, the streak and the score
  const [hintsRemaining, setHintsRemaining] = useState<number>(0);
  const [sessionScore, setSessionScore] = useState<number>(0);
  const [streak, setStreak] = useState<number>(0);
  const [lastPoints, setLastPoints] = useState<number | null>(null);

  // What has been revealed about the current word
  const [winnowedIndices, setWinnowedIndices] = useState<number[]>([]);
  const [optionDetails, setOptionDetails] = useState<OptionDetail[] | null>(null);
  const [divulgedEarly, setDivulgedEarly] = useState(false);

  const hintInFlight = useRef(false);
  const batchInFlight = useRef(false);
  const isGuestGame = useRef(false);
  const isAdaptiveGame = useRef(false);

  /** Load the entries behind a word's definitions, unless the player has moved on. */
  const loadEntries = useCallback(async (game: GameSession, word: PreloadedWord): Promise<boolean> => {
    const result = await divulgeWord({ gameId: game.id, historyId: word.historyId });
    if (game.currentWord?.historyId !== word.historyId) return false;
    setOptionDetails(result.options);
    return true;
  }, []);

  /**
   * Put a word on screen. A word carried over from before a refresh brings
   * the hints already used on it.
   */
  const showWord = useCallback((game: GameSession) => {
    const word = game.currentWord;

    setSelectedDefinition(null);
    setCorrectIndex(null);
    setShowResult(false);
    setAnswerError(null);
    setLastPoints(null);
    setOptionDetails(null);
    setWinnowedIndices(word?.winnowed ?? []);
    setDivulgedEarly(word?.divulged ?? false);
    setPosition(game.position);

    if (word?.divulged) {
      // Already paid for: show the entries again
      void loadEntries(game, word).catch(err => console.error('Failed to reload the entries:', err));
    }
  }, [loadEntries]);

  /** Ask the server for more words and add them to the queue. */
  const fetchMoreWords = useCallback(async (game: GameSession) => {
    if (batchInFlight.current) return;

    batchInFlight.current = true;
    try {
      const batch = await fetchNextBatch({ gameId: game.id, batchSize: BATCH_SIZE });
      game.addWords(batch.words);
    } catch (err) {
      console.error('Failed to fetch more words', err);
    } finally {
      batchInFlight.current = false;
    }
  }, []);

  const begin = useCallback(async (mode: GameMode, userId?: number) => {
    setIsLoading(true);
    setError(null);

    try {
      // A run left open by a refresh or the back button is carried on, not replaced
      const open = await getCurrentGame(mode).catch(() => null);

      let game: GameSession;

      if (open) {
        game = new GameSession(open.gameId, open.words, {
          strikes: open.strikes,
          correctCount: open.correctWords,
        });
        if (open.words.length === 0) {
          // Every word sent so far was answered: fetch the next ones first
          const batch = await fetchNextBatch({ gameId: open.gameId, batchSize: BATCH_SIZE });
          game.addWords(batch.words);
        }

        // Settings still decide the sounds, even though the game is under way
        void loadSettings(userId).catch(() => undefined);

        isAdaptiveGame.current = open.adaptive;
        setAnsweredBefore(open.wordsCompleted);
        setStrikes(open.strikes);
        setHintsRemaining(open.hintsRemaining);
        setSessionScore(open.sessionScore);
        setStreak(open.streak);
      } else {
        // The player's settings: an account's from the server, a guest's from
        // this device
        let settings = DEFAULT_SETTINGS;
        try {
          settings = await loadSettings(userId);
        } catch (err) {
          console.warn('Failed to load settings, using the defaults', err);
        }

        // The server works out who is playing from the login token. An
        // account's Word Categories and word length are already on the server;
        // a guest's are sent along from the device.
        const started = await startGameAPI(
          mode,
          settings.defaultDifficulty,
          userId
            ? {}
            : {
                settings: { categories: settings.categories, wordLengthFilter: settings.wordLengthFilter },
                startBand: getGuestBand(),
              }
        );

        game = new GameSession(started.gameId, started.words);

        isAdaptiveGame.current = started.adaptive ?? false;
        setAnsweredBefore(0);
        setStrikes(0);
        setHintsRemaining(started.hintsRemaining ?? 0);
        setSessionScore(0);
        setStreak(0);
      }

      isGuestGame.current = !userId;
      setSession(game);
      showWord(game);

      if (game.needsMoreWords) {
        void fetchMoreWords(game);
      }
    } catch (err) {
      console.error('Failed to start a game:', err);
      setError('Failed to start game');
    } finally {
      setIsLoading(false);
    }
  }, [showWord, fetchMoreWords]);

  const selectDefinition = useCallback(async (index: number) => {
    if (!session || selectedDefinition !== null || session.isOver) return null;

    const word = session.currentWord;

    // Mark the choice straight away; whether it was right comes from the server
    setSelectedDefinition(index);
    setAnswerError(null);

    let result: AnswerResult;
    try {
      result = await session.submitAnswer(index);
    } catch (err) {
      // Nothing was recorded as far as we know: let the player answer again.
      // If the server did get it, it will reply with that first answer.
      console.error('Failed to submit answer:', err);
      setSelectedDefinition(null);
      setAnswerError("Couldn't check that answer. Check your connection and try again.");
      return null;
    }

    setSelectedDefinition(result.selectedIndex);
    setCorrectIndex(result.correctIndex);
    setShowResult(true);
    setWinnowedIndices([]);

    setStrikes(result.strikes);
    setLastPoints(result.pointsEarned);
    setStreak(result.streak);
    setSessionScore(result.sessionScore);
    setHintsRemaining(result.hintsRemaining);

    giveFeedback(result.isCorrect ? 'right' : 'wrong');

    // A guest's adaptive level lives on the device: remember where it has got to
    if (isGuestGame.current && isAdaptiveGame.current && result.band) {
      setGuestBand(result.band);
    }

    // The reward for answering: the entry for the word, and which word each
    // of the other definitions belonged to. Loaded in the background so the
    // right-or-wrong result is not held up by it. (Nothing to load if the
    // player had already divulged them.)
    if (word && !optionDetails) {
      void loadEntries(session, word).catch(err => console.error('Failed to load the entry for the word:', err));
    }

    // Adaptive difficulty has moved: the words already waiting are at the old
    // band, so replace them now rather than ten words later
    if (result.bandChanged && !result.runOver) {
      session.dropQueuedWords();
      void fetchMoreWords(session);
    }

    return result;
  }, [session, selectedDefinition, optionDetails, loadEntries, fetchMoreWords]);

  const nextWord = useCallback(() => {
    if (!session || session.isOver || session.strikes >= MAX_STRIKES) return;

    if (session.wordsWaiting === 0) {
      // The refill has not arrived yet (slow connection): stay on this word
      // and try again; the button can be pressed again in a moment
      void fetchMoreWords(session);
      return;
    }

    session.advance();
    showWord(session);

    // Top the queue up before it runs out
    if (session.needsMoreWords) {
      void fetchMoreWords(session);
    }
  }, [session, showWord, fetchMoreWords]);

  /**
   * Spend a hint. The server picks a wrong definition to rule out (the
   * browser does not know which ones are wrong) and takes the hint.
   */
  const winnow = useCallback(async () => {
    const word = session?.currentWord;
    if (!session || !word || hintsRemaining <= 0 || selectedDefinition !== null || divulgedEarly) return;
    if (hintInFlight.current) return;

    hintInFlight.current = true;
    try {
      const result = await winnowWord({ gameId: session.id, historyId: word.historyId });
      setHintsRemaining(result.hintsRemaining);

      // Ignore the reply if the player has moved on in the meantime
      if (session.currentWord?.historyId === word.historyId) {
        setWinnowedIndices(previous => previous.includes(result.removedIndex) ? previous : [...previous, result.removedIndex]);
      }
    } catch (err) {
      console.error('Failed to use a hint:', err);
    } finally {
      hintInFlight.current = false;
    }
  }, [session, hintsRemaining, selectedDefinition, divulgedEarly]);

  /**
   * Show the dictionary entry behind each definition before answering. The
   * server scores the word as zero for this. (Once a word is answered the
   * entries are shown anyway, at no cost.)
   */
  const divulge = useCallback(async () => {
    const word = session?.currentWord;
    if (!session || !word || optionDetails || selectedDefinition !== null) return;
    if (hintInFlight.current) return;

    hintInFlight.current = true;
    try {
      if (await loadEntries(session, word)) {
        setDivulgedEarly(true);
        // Everything is on show now, including what hints had ruled out
        setWinnowedIndices([]);
      }
    } catch (err) {
      console.error('Failed to load the definitions\' details:', err);
    } finally {
      hintInFlight.current = false;
    }
  }, [session, optionDetails, selectedDefinition, loadEntries]);

  const endRun = useCallback(async () => {
    if (!session) return null;

    try {
      return await session.end('quit');
    } catch (err) {
      console.error('Failed to end the run:', err);
      return null;
    }
  }, [session]);

  return {
    currentWord: session?.currentWord ?? null,
    wordNumber: answeredBefore + position + 1,
    selectedDefinition,
    correctIndex,
    showResult,
    strikes,
    isLoading,
    error,
    answerError,
    hintsRemaining,
    sessionScore,
    streak,
    lastPoints,
    winnowedIndices,
    optionDetails,
    divulgedEarly,
    isRunOver: strikes >= MAX_STRIKES || (session?.isOver ?? false),
    begin,
    selectDefinition,
    nextWord,
    winnow,
    divulge,
    endRun,
  };
}

import { useState, useCallback, useRef } from 'react';
import { GameSession } from '../game/GameSession';
import type { AnswerResult } from '../game/GameSession';
import {
  fetchNextBatch,
  winnowWord,
  divulgeWord,
  decideRisk,
  takeExtraStrike,
  spendHintCredit,
  getPlan,
  isGameFinishedError,
  errorMessage,
} from '../services/api';
import { recordWord } from '../services/lexicon';
import { track } from '../services/analytics';
import { takeGame, BATCH_SIZE, type GameOptions } from '../services/gameStart';
import { setGuestBand } from '../services/settings';
import { rememberOpenRun, rememberSprint } from '../services/startMemory';
import { giveFeedback } from '../services/feedback';
import type { PreloadedWord, OptionDetail, CompleteGameResponse } from '../types/index';

/**
 * The kinds of game there are.
 *   endless:   no clock; three strikes end it.
 *   sprint:    against the clock, for a length the player picks.
 *   daily:     the same two-minute game for everyone, once a day.
 *   placement: five words, one from each level, that find a new player's level.
 *   pack:      a run through a word list of its own (a themed run).
 *   review:    the player's missed words again, from their lexicon.
 */
export type GameMode = 'endless' | 'sprint' | 'daily' | 'placement' | 'pack' | 'review';

export const GAME_MODES: GameMode[] = ['endless', 'sprint', 'daily', 'placement', 'pack', 'review'];

/** The games whose words all arrive at the start: no more are fetched, and the last one ends the game. */
const hasFixedWordList = (mode: GameMode) => mode === 'daily' || mode === 'placement' || mode === 'pack' || mode === 'review';

/** Practice: placement and review. No strikes, no hints, nothing banked. */
export const isPractice = (mode: GameMode) => mode === 'placement' || mode === 'review';

/** The games with no hints: everyone plays the daily on the same terms, and practice has none. */
export const hasNoHints = (mode: GameMode) => mode === 'daily' || isPractice(mode);

const MAX_STRIKES = 3;

interface UseGameResult {
  currentWord: PreloadedWord | null;
  /** The word's number in the run, counting from 1 */
  wordNumber: number;
  /** How many words the game has in all, when that is fixed (the daily challenge); otherwise null */
  totalWords: number | null;
  selectedDefinition: number | null;   // Position of the definition the player picked
  correctIndex: number | null;         // Position of the right one, once the server has said
  showResult: boolean;
  strikes: number;
  isLoading: boolean;
  /** Why the game could not start, in words fit to show; null if it did */
  error: string | null;
  answerError: string | null;          // The last answer could not be checked; the word is still open
  hintsRemaining: number;              // Current hint count, as reported by the server (0 for guests)
  sessionScore: number;                // Running session score
  streak: number;                      // Right answers in a row
  lastPoints: number | null;           // Points for the word just answered (null before an answer)
  winnowedIndices: number[];           // Definitions ruled out by hints on this word
  optionDetails: OptionDetail[] | null; // The entry behind each definition, once revealed
  divulgedEarly: boolean;              // The entries were asked for before answering (the word scores nothing)
  /** The run has ended and its results are waiting */
  isRunOver: boolean;
  /** When the clock runs out, on this device's clock (ms); null for a game with no clock */
  deadline: number | null;
  /** Start a run in this mode, or carry on the one already open */
  begin: (mode: GameMode, userId?: number, options?: GameOptions) => Promise<void>;
  selectDefinition: (index: number) => Promise<AnswerResult | null>;
  nextWord: () => void;
  winnow: () => Promise<void>;
  divulge: () => Promise<void>;
  /** End the run and bank its score. Null if the server could not be reached. */
  endRun: () => Promise<CompleteGameResponse | null>;
  /** The clock on screen has reached zero: get the results. Null if the server could not be reached. */
  timeUp: () => Promise<CompleteGameResponse | null>;
  /** A risk word is on offer: take it (its question appears) or pass (it is gone, at no cost) */
  settleRisk: (accept: boolean) => Promise<void>;
  /** The strikes that end this game: three, or four once a spare has been taken */
  strikeLimit: number;
  /** Take the sponsor slot's spare strike (once a game) */
  takeSpareStrike: () => Promise<void>;
  /** Hint credits the account holds (bought in a hint pack); 0 for guests */
  hintCredits: number;
  /** Spend one to put a hint back in hand */
  useHintCredit: () => Promise<void>;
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
  const [totalWords, setTotalWords] = useState<number | null>(null);
  const [selectedDefinition, setSelectedDefinition] = useState<number | null>(null);
  const [correctIndex, setCorrectIndex] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [strikes, setStrikes] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [strikeLimit, setStrikeLimit] = useState(MAX_STRIKES);
  const strikeLimitRef = useRef(MAX_STRIKES);
  const [hintCredits, setHintCredits] = useState(0);
  // Bumped when a risk word is taken or passed, so the screen shows what replaced it
  const [, setRiskSettled] = useState(0);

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
  // An answer on its way to the server, so "time is up" can wait for it to land
  const answerInFlight = useRef<Promise<unknown> | null>(null);
  const isGuestGame = useRef(false);
  const isAdaptiveGame = useRef(false);
  const isTimedGame = useRef(false);
  const hasFixedWords = useRef(false);
  const noHints = useRef(false);
  // Placement has no strikes: three misses do not end it
  const noStrikeOut = useRef(false);
  const riskInFlight = useRef(false);
  // Whose game this is and how far it has got, for the note the start screen keeps of it
  const played = useRef<{ mode: GameMode | null; userId?: number; answered: number }>({ mode: null, answered: 0 });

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
    // The daily challenge's words all arrive at the start
    if (batchInFlight.current || hasFixedWords.current) return;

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

  const begin = useCallback(async (mode: GameMode, userId?: number, options?: GameOptions) => {
    setIsLoading(true);
    setError(null);

    try {
      // Carries on a run left open by a refresh or the back button, or starts
      // a new one. If the start screen already began fetching it, that is used.
      const opened = await takeGame(mode, userId, options);

      const game = new GameSession(opened.gameId, opened.words, {
        strikes: opened.strikes,
        correctCount: opened.correctWords,
      });

      isAdaptiveGame.current = opened.adaptive;
      isGuestGame.current = !userId;
      isTimedGame.current = opened.deadline !== null;
      hasFixedWords.current = hasFixedWordList(mode);
      noHints.current = hasNoHints(mode);
      noStrikeOut.current = isPractice(mode);
      played.current = { mode, userId, answered: opened.wordsCompleted };
      // The start screen says when a sprint is running: tell it when this one's clock runs out
      if (mode === 'sprint') rememberSprint(userId, opened.deadline);
      // Counted once per game begun, not per refresh of one in progress
      if (opened.wordsCompleted === 0) track('game_start', mode);
      setAnsweredBefore(opened.wordsCompleted);
      setTotalWords(hasFixedWordList(mode) ? opened.wordsCompleted + opened.words.length : null);
      setStrikes(opened.strikes);
      setHintsRemaining(opened.hintsRemaining);
      setSessionScore(opened.sessionScore);
      setStreak(opened.streak);
      setDeadline(opened.deadline);
      setStrikeLimit(opened.strikeLimit);
      strikeLimitRef.current = opened.strikeLimit;

      // An account may hold hint credits to spend when a game's own hints run out
      if (userId && !hasNoHints(mode)) {
        void getPlan().then(plan => setHintCredits(plan.hintCredits)).catch(() => undefined);
      }

      setSession(game);
      showWord(game);

      if (game.needsMoreWords) {
        void fetchMoreWords(game);
      }
    } catch (err) {
      console.error('Failed to start a game:', err);
      // The server's own words when it refused (the daily challenge was
      // already played, say); otherwise a connection problem
      setError(errorMessage(err, "Couldn't start a game. Check your connection and try again."));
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

    const sending = session.submitAnswer(index);
    answerInFlight.current = sending.catch(() => undefined);

    let result: AnswerResult;
    try {
      result = await sending;
    } catch (err) {
      if (isGameFinishedError(err)) {
        // The game was closed before this answer arrived: the clock ran out.
        // The answer did not count; fetch the results the server has.
        const results = await session.end('timeout').catch(() => null);
        if (results) {
          return {
            isCorrect: false,
            correctIndex: -1,
            selectedIndex: index,
            strikes: results.strikes,
            correctCount: results.correctWords,
            runOver: true,
            endedBy: results.reason === 'strikes' ? 'strikes' : 'timeout',
            expired: true,
            gameResults: results,
            pointsEarned: 0,
            hintsRemaining: 0,
            sessionScore: results.finalScore,
            streak: 0,
            bandChanged: false,
          } satisfies AnswerResult;
        }
      }

      // Nothing was recorded as far as we know: let the player answer again.
      // If the server did get it, it will reply with that first answer.
      console.error('Failed to submit answer:', err);
      setSelectedDefinition(null);
      setAnswerError("Couldn't check that answer. Check your connection and try again.");
      return null;
    }

    if (result.expired) {
      // Too late: the server did not count it, and has sent the results
      setSelectedDefinition(null);
      return result;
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

    // The start screen shows an endless run that can be carried on: keep its
    // note of this one current, so going back there shows the run as it stands
    played.current.answered += 1;
    if (played.current.mode === 'endless') {
      rememberOpenRun(
        played.current.userId,
        result.runOver ? null : { wordsCompleted: played.current.answered, sessionScore: result.sessionScore }
      );
    }

    // A guest's lexicon lives on the device: note the word just met. (A word
    // whose answer was shown first is listed, but is no evidence of knowing it.)
    if (isGuestGame.current && result.entry) {
      recordWord(result.entry, result.isCorrect, word?.band, !divulgedEarly);
    }

    // A guest's adaptive level lives on the device: remember where it has got to
    if (isGuestGame.current && isAdaptiveGame.current && result.band) {
      setGuestBand(result.band);
    }

    // The reward for answering: the entry for the word, and which word each
    // of the other definitions belonged to. Loaded in the background so the
    // right-or-wrong result is not held up by it. (Nothing to load if the
    // player had already divulged them.) Against the clock there is no time
    // to read it, so it is only fetched when the game stops on a third strike.
    const pausesToRead = !isTimedGame.current || result.endedBy === 'strikes';
    if (word && !optionDetails && pausesToRead) {
      void loadEntries(session, word).catch(err => console.error('Failed to load the entry for the word:', err));
    }

    // Adaptive difficulty has moved: the words already waiting are at the old
    // band, so replace them now rather than ten words later
    if (result.bandChanged && !result.runOver) {
      session.dropQueuedWords();
      void fetchMoreWords(session);
    }

    return result;
  }, [session, selectedDefinition, optionDetails, divulgedEarly, loadEntries, fetchMoreWords]);

  const nextWord = useCallback(() => {
    if (!session || session.isOver || (session.strikes >= strikeLimitRef.current && !noStrikeOut.current)) return;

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
    if (!session || !word || hintsRemaining <= 0 || selectedDefinition !== null || divulgedEarly || noHints.current) return;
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
   * entries are shown anyway, at no cost.) Not in the daily challenge, which
   * everyone plays on the same terms.
   */
  const divulge = useCallback(async () => {
    const word = session?.currentWord;
    if (!session || !word || optionDetails || selectedDefinition !== null || noHints.current) return;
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

  const timeUp = useCallback(async () => {
    if (!session) return null;

    // An answer sent just before zero is given the chance to land: the server
    // allows it a moment's grace, and closing the game first would lose it
    await answerInFlight.current;

    try {
      return await session.end('timeout');
    } catch (err) {
      console.error('Failed to get the results:', err);
      return null;
    }
  }, [session]);

  /**
   * Settle a risk word. Taking it swaps the offer for its question; passing
   * takes it out of the run and brings up the next word.
   */
  const settleRisk = useCallback(async (accept: boolean) => {
    const word = session?.currentWord;
    if (!session || !word?.risk || word.risk.taken || riskInFlight.current) return;

    riskInFlight.current = true;
    try {
      const question = await decideRisk({ gameId: session.id, historyId: word.historyId, accept });
      track('risk', accept ? 'taken' : 'passed');

      if (accept && question) {
        session.replaceCurrentWord(question);
      } else {
        session.dropCurrentWord();
        if (session.needsMoreWords) void fetchMoreWords(session);
      }
      showWord(session);
      // The position has not changed, but the word has: make the screen take it up
      setRiskSettled(count => count + 1);
    } catch (err) {
      console.error('Failed to settle the risk word:', err);
      setAnswerError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      riskInFlight.current = false;
    }
  }, [session, showWord, fetchMoreWords]);

  /** The sponsor slot's reward: this game now ends on a fourth strike. */
  const takeSpareStrike = useCallback(async () => {
    if (!session) return;
    try {
      const limit = await takeExtraStrike(session.id);
      strikeLimitRef.current = limit;
      setStrikeLimit(limit);
    } catch (err) {
      console.error('Failed to take the spare strike:', err);
    }
  }, [session]);

  /** Spend a hint credit: one hint back in hand. */
  const useHintCredit = useCallback(async () => {
    if (!session || hintInFlight.current) return;

    hintInFlight.current = true;
    try {
      const result = await spendHintCredit(session.id);
      setHintsRemaining(result.hintsRemaining);
      setHintCredits(result.hintCredits);
    } catch (err) {
      console.error('Failed to spend a hint credit:', err);
    } finally {
      hintInFlight.current = false;
    }
  }, [session]);

  return {
    currentWord: session?.currentWord ?? null,
    wordNumber: answeredBefore + position + 1,
    totalWords,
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
    isRunOver: (strikes >= strikeLimit && !noStrikeOut.current) || (session?.isOver ?? false),
    deadline,
    begin,
    selectDefinition,
    nextWord,
    winnow,
    divulge,
    endRun,
    timeUp,
    settleRisk,
    strikeLimit,
    takeSpareStrike,
    hintCredits,
    useHintCredit,
  };
}

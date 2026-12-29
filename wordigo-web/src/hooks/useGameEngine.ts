import { useState, useCallback, useRef } from 'react';
import { GameEngine } from '../game/GameEngine';
import type { AnswerResult } from '../game/GameEngine';
import { EndlessMode } from '../game/EndlessMode';
import { SprintMode } from '../game/SprintMode';
import {
  startGame as startGameAPI,
  fetchNextBatch,
  winnowWord,
  divulgeWord,
} from '../services/api';
import { loadSettings, getGuestBand, setGuestBand, DEFAULT_SETTINGS } from '../services/settings';
import { giveFeedback } from '../services/feedback';
import type { PreloadedWord, OptionDetail } from '../types/index';

export type GameMode = 'endless' | 'sprint' | 'categories' | 'daily' | null;

/** Words asked for each time the queue runs low. */
const BATCH_SIZE = 10;

interface UseGameEngineResult {
  engine: GameEngine | null;
  currentWord: PreloadedWord | null;
  selectedDefinition: number | null;   // Position of the definition the player picked
  correctIndex: number | null;         // Position of the right one, once the server has said
  showResult: boolean;
  strikes: number;
  correctCount: number;
  currentWordIndex: number;
  totalWords: number;
  isLoading: boolean;
  error: string | null;
  answerError: string | null;          // The last answer could not be checked; the word is still open
  isFetchingBatch: boolean;
  hintsRemaining: number;              // Current hint count, as reported by the server (0 for guests)
  sessionScore: number;                // Running session score
  streak: number;                      // Right answers in a row
  lastPoints: number | null;           // Points for the word just answered (null before an answer)
  winnowedIndices: number[];           // Definitions ruled out by hints on this word
  optionDetails: OptionDetail[] | null; // The entry behind each definition, once revealed
  divulgedEarly: boolean;              // The entries were asked for before answering (the word scores nothing)
  handleSelectDefinition: (index: number, timeRemaining: number) => Promise<AnswerResult | null>;
  handleNextWord: () => void;
  handleWinnowClick: () => Promise<void>;
  handleDivulgeClick: () => Promise<void>;
  startGame: (mode: GameMode, userId?: number, difficulty?: string, useTimer?: boolean) => Promise<void>;
  resetGame: () => Promise<void>;
}

export function useGameEngine(): UseGameEngineResult {
  const [engine, setEngine] = useState<GameEngine | null>(null);
  const [selectedDefinition, setSelectedDefinition] = useState<number | null>(null);
  const [correctIndex, setCorrectIndex] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [strikes, setStrikes] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [currentWordIndex, setCurrentWordIndex] = useState(0);
  const [totalWords, setTotalWords] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [isFetchingBatch, setIsFetchingBatch] = useState(false);

  // Scoring system state. The server owns the hint count, the streak and the score.
  const [hintsRemaining, setHintsRemaining] = useState<number>(0);
  const [sessionScore, setSessionScore] = useState<number>(0);
  const [streak, setStreak] = useState<number>(0);
  const [lastPoints, setLastPoints] = useState<number | null>(null);

  // Hints used on the current word
  const [winnowedIndices, setWinnowedIndices] = useState<number[]>([]);
  const [optionDetails, setOptionDetails] = useState<OptionDetail[] | null>(null);
  const [divulgedEarly, setDivulgedEarly] = useState(false);
  const hintInFlight = useRef(false);
  const batchInFlight = useRef(false);
  const isGuestGame = useRef(false);
  const isAdaptiveGame = useRef(false);

  /** Clear everything that belongs to the word on screen. */
  const resetWordState = useCallback(() => {
    setSelectedDefinition(null);
    setCorrectIndex(null);
    setShowResult(false);
    setAnswerError(null);
    setWinnowedIndices([]);
    setOptionDetails(null);
    setDivulgedEarly(false);
    setLastPoints(null);
  }, []);

  const startGame = useCallback(async (
    mode: GameMode,
    userId?: number,
    difficulty?: string,
    useTimer: boolean = true
  ) => {
    if (!mode) return;

    try {
      setIsLoading(true);
      setError(null);

      // The player's settings: an account's from the server, a guest's from
      // this device. They decide the difficulty unless the mode chose one.
      let settings = DEFAULT_SETTINGS;
      try {
        settings = await loadSettings(userId);
      } catch (err) {
        console.warn('Failed to load settings, using the defaults', err);
      }

      const selectedDifficulty = difficulty || settings.defaultDifficulty;

      // The server works out who is playing from the login token. An account's
      // Word Categories and word length are already on the server; a guest's
      // are sent along from the device.
      const gameData = await startGameAPI(
        selectedDifficulty,
        useTimer,
        userId
          ? {}
          : {
              settings: { categories: settings.categories, wordLengthFilter: settings.wordLengthFilter },
              startBand: getGuestBand(),
            }
      );
      isGuestGame.current = !userId;
      isAdaptiveGame.current = gameData.adaptive ?? false;

      // Create appropriate game engine based on mode
      let gameEngine: GameEngine;

      if (mode === 'endless') {
        gameEngine = new EndlessMode(
          gameData.gameId,
          gameData.words,
          selectedDifficulty
        );
      } else {
        gameEngine = new SprintMode(
          gameData.gameId,
          gameData.words,
          gameData.timeLimit,
          selectedDifficulty
        );
      }

      setEngine(gameEngine);
      setStrikes(0);
      setCorrectCount(0);
      setCurrentWordIndex(0);
      setTotalWords(gameData.totalWords);
      resetWordState();
      setIsLoading(false);

      // Initialize scoring system. The server owns the hint count.
      setHintsRemaining(gameData.hintsRemaining ?? 0);
      setSessionScore(0);
      setStreak(0);
    } catch (err) {
      setError('Failed to start game');
      setIsLoading(false);
      throw err;
    }
  }, [resetWordState]);

  /** Ask the server for more words and add them to the queue. */
  const fetchMoreWords = useCallback(async (gameEngine: GameEngine) => {
    if (batchInFlight.current) return;

    batchInFlight.current = true;
    setIsFetchingBatch(true);
    try {
      const batchData = await fetchNextBatch({ gameId: gameEngine.id, batchSize: BATCH_SIZE });
      gameEngine.addWords(batchData.words);
      setTotalWords(gameEngine.totalWords);
    } catch (err) {
      console.error('Failed to fetch next batch of words', err);
    } finally {
      batchInFlight.current = false;
      setIsFetchingBatch(false);
    }
  }, []);

  /**
   * Show the entry behind each definition of a word that has been answered.
   * There is nothing left to give away, so this is free.
   */
  const revealAnsweredWord = useCallback(async (gameEngine: GameEngine, word: PreloadedWord) => {
    try {
      const result = await divulgeWord({ gameId: gameEngine.id, historyId: word.historyId });

      // Ignore the reply if the player has moved on in the meantime
      if (gameEngine.currentWord?.historyId === word.historyId) {
        setOptionDetails(result.options);
      }
    } catch (err) {
      // The answer still stands; the player just does not get the entries
      console.error('Failed to load the entry for the word:', err);
    }
  }, []);

  const handleSelectDefinition = useCallback(async (index: number, timeRemaining: number) => {
    if (!engine || selectedDefinition !== null) return null;

    const word = engine.currentWord;

    // Mark the choice straight away; whether it was right comes from the server
    setSelectedDefinition(index);
    setAnswerError(null);

    let result: AnswerResult;
    try {
      result = await engine.submitAnswer(index, timeRemaining);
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
    setCorrectCount(result.correctCount);
    setLastPoints(result.pointsEarned ?? 0);
    setStreak(result.streak ?? 0);

    giveFeedback(result.isCorrect ? 'right' : 'wrong');

    // A guest's adaptive level lives on the device: remember where it has got to
    if (isGuestGame.current && isAdaptiveGame.current && result.band) {
      setGuestBand(result.band);
    }

    if (result.sessionScore !== undefined) {
      setSessionScore(result.sessionScore);
      setHintsRemaining(result.hintsRemaining ?? 0);
    }

    // The reward for answering: the entry for the word, and which word each
    // of the other definitions belonged to. Loaded in the background so the
    // right-or-wrong result is not held up by it. (Nothing to load if the
    // player had already divulged them.)
    if (word && !optionDetails) {
      void revealAnsweredWord(engine, word);
    }

    // Adaptive difficulty has moved: the words already waiting are at the old
    // band, so replace them now rather than ten words later
    if (result.bandChanged && !result.shouldEndGame) {
      engine.dropQueuedWords();
      void fetchMoreWords(engine);
    }

    // Handle auto-advance for sprint mode. If the game is ending instead, the
    // parent component handles the move to the results screen.
    if (!result.shouldEndGame && result.shouldAdvance) {
      const delay = engine.getDelayBeforeAdvance(result.isCorrect);
      setTimeout(() => {
        resetWordState();
        engine.advanceToNextWord();
        setCurrentWordIndex(engine.state.currentWordIndex);
      }, delay);
    }

    return result;
  }, [engine, selectedDefinition, optionDetails, resetWordState, revealAnsweredWord, fetchMoreWords]);

  const handleNextWord = useCallback(() => {
    if (!engine) return;

    // Check if game should end (3 strikes)
    if (engine.state.strikes >= 3) {
      // Let parent component handle game end
      return;
    }

    // Advance to next word
    resetWordState();
    engine.advanceToNextWord();
    setCurrentWordIndex(engine.state.currentWordIndex);

    // Top the queue up before it runs out (endless mode)
    if (engine.shouldFetchMoreWords()) {
      void fetchMoreWords(engine);
    }
  }, [engine, resetWordState, fetchMoreWords]);

  /**
   * Spend a hint. The server picks a wrong definition to rule out (the
   * browser does not know which ones are wrong) and takes the hint.
   */
  const handleWinnowClick = useCallback(async () => {
    const word = engine?.currentWord;
    if (!engine || !word || hintsRemaining <= 0 || selectedDefinition !== null) return;
    if (hintInFlight.current) return;

    hintInFlight.current = true;
    try {
      const result = await winnowWord({ gameId: engine.id, historyId: word.historyId });
      setHintsRemaining(result.hintsRemaining);

      // Ignore the reply if the player has moved on in the meantime
      if (engine.currentWord?.historyId === word.historyId) {
        setWinnowedIndices(prev => prev.includes(result.removedIndex) ? prev : [...prev, result.removedIndex]);
      }
    } catch (err) {
      console.error('Failed to use a hint:', err);
    } finally {
      hintInFlight.current = false;
    }
  }, [engine, hintsRemaining, selectedDefinition]);

  /**
   * Show the dictionary entry behind each definition before answering. The
   * server scores the word as zero for this. (Once a word is answered the
   * entries are shown anyway, at no cost.)
   */
  const handleDivulgeClick = useCallback(async () => {
    const word = engine?.currentWord;
    if (!engine || !word || optionDetails) return;
    // Only before an answer: afterwards the reveal is automatic
    if (selectedDefinition !== null) return;
    if (hintInFlight.current) return;

    hintInFlight.current = true;
    try {
      const result = await divulgeWord({ gameId: engine.id, historyId: word.historyId });

      if (engine.currentWord?.historyId === word.historyId) {
        setOptionDetails(result.options);
        setDivulgedEarly(true);
        // Everything is on show now, including what hints had ruled out
        setWinnowedIndices([]);
      }
    } catch (err) {
      console.error('Failed to load the definitions\' details:', err);
    } finally {
      hintInFlight.current = false;
    }
  }, [engine, optionDetails, selectedDefinition]);

  const resetGame = useCallback(async () => {
    if (engine && !engine.state.isComplete) {
      try {
        // Bank the score earned so far
        await engine.quit();
      } catch (err) {
        console.error('Failed to cleanup game on reset:', err);
      }
    }

    setEngine(null);
    resetWordState();
    setStrikes(0);
    setCorrectCount(0);
    setCurrentWordIndex(0);
    setTotalWords(0);
    setError(null);
    // Reset scoring state
    setHintsRemaining(0);
    setSessionScore(0);
    setStreak(0);
  }, [engine, resetWordState]);

  return {
    engine,
    currentWord: engine?.currentWord || null,
    selectedDefinition,
    correctIndex,
    showResult,
    strikes,
    correctCount,
    currentWordIndex,
    totalWords,
    isLoading,
    error,
    answerError,
    isFetchingBatch,
    hintsRemaining,
    sessionScore,
    streak,
    lastPoints,
    winnowedIndices,
    optionDetails,
    divulgedEarly,
    handleSelectDefinition,
    handleNextWord,
    handleWinnowClick,
    handleDivulgeClick,
    startGame,
    resetGame,
  };
}

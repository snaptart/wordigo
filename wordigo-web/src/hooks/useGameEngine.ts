import { useState, useCallback, useRef } from 'react';
import { GameEngine } from '../game/GameEngine';
import type { AnswerResult } from '../game/GameEngine';
import { EndlessMode } from '../game/EndlessMode';
import { SprintMode } from '../game/SprintMode';
import {
  startGame as startGameAPI,
  fetchNextBatch,
  getUserPreferences,
  winnowWord,
  divulgeWord,
} from '../services/api';
import { getExtraCollections } from '../services/collections';
import type { PreloadedWord, OptionDetail } from '../types/index';

export type GameMode = 'endless' | 'sprint' | 'categories' | 'daily' | null;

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
  winnowedIndices: number[];           // Definitions ruled out by hints on this word
  optionDetails: OptionDetail[] | null; // The entry behind each definition, once divulged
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

  // Scoring system state. The server owns the hint count and the score.
  const [hintsRemaining, setHintsRemaining] = useState<number>(0);
  const [sessionScore, setSessionScore] = useState<number>(0);

  // Hints used on the current word
  const [winnowedIndices, setWinnowedIndices] = useState<number[]>([]);
  const [optionDetails, setOptionDetails] = useState<OptionDetail[] | null>(null);
  const hintInFlight = useRef(false);

  // Optional question sets, fixed for the length of a game
  const collections = useRef<string[]>([]);

  /** Clear everything that belongs to the word on screen. */
  const resetWordState = useCallback(() => {
    setSelectedDefinition(null);
    setCorrectIndex(null);
    setShowResult(false);
    setAnswerError(null);
    setWinnowedIndices([]);
    setOptionDetails(null);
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

      let selectedDifficulty = difficulty || 'medium';

      // For endless mode, load user's preferred difficulty if logged in
      if (mode === 'endless' && userId && !difficulty) {
        try {
          const preferences = await getUserPreferences(userId);
          selectedDifficulty = preferences.defaultDifficulty;
        } catch (err) {
          console.warn('Failed to load user preferences, using medium difficulty', err);
        }
      }

      collections.current = getExtraCollections();

      // The server works out who is playing from the login token
      const gameData = await startGameAPI(selectedDifficulty, useTimer, collections.current);

      // Create appropriate game engine based on mode
      let gameEngine: GameEngine;

      if (mode === 'endless') {
        gameEngine = new EndlessMode(
          gameData.gameId,
          gameData.words,
          selectedDifficulty
        );
      } else if (mode === 'sprint') {
        gameEngine = new SprintMode(
          gameData.gameId,
          gameData.words,
          gameData.timeLimit,
          selectedDifficulty
        );
      } else {
        // For now, default to sprint mode for other modes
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
    } catch (err) {
      setError('Failed to start game');
      setIsLoading(false);
      throw err;
    }
  }, [resetWordState]);

  const handleSelectDefinition = useCallback(async (index: number, timeRemaining: number) => {
    if (!engine || selectedDefinition !== null) return null;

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

    if (result.sessionScore !== undefined) {
      setSessionScore(result.sessionScore);
      setHintsRemaining(result.hintsRemaining ?? 0);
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
  }, [engine, selectedDefinition, resetWordState]);

  const handleNextWord = useCallback(async () => {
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

    // Check if we need to fetch next batch (for endless mode)
    if (engine.shouldFetchMoreWords() && !isFetchingBatch) {
      setIsFetchingBatch(true);
      try {
        const batchData = await fetchNextBatch({
          gameId: engine.id,
          batchSize: 20,
          collections: collections.current,
        });

        engine.addWords(batchData.words);
        setTotalWords(engine.totalWords);
      } catch (err) {
        console.error('Failed to fetch next batch of words', err);
      } finally {
        setIsFetchingBatch(false);
      }
    }
  }, [engine, isFetchingBatch, resetWordState]);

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
   * Show the dictionary entry behind each definition. Before the word is
   * answered the server scores it as zero for this; afterwards it is free.
   */
  const handleDivulgeClick = useCallback(async () => {
    const word = engine?.currentWord;
    if (!engine || !word || optionDetails) return;
    // Not while an answer is on its way to the server
    if (selectedDefinition !== null && !showResult) return;
    if (hintInFlight.current) return;

    hintInFlight.current = true;
    try {
      const result = await divulgeWord({ gameId: engine.id, historyId: word.historyId });

      if (engine.currentWord?.historyId === word.historyId) {
        setOptionDetails(result.options);
        // Everything is on show now, including what hints had ruled out
        setWinnowedIndices([]);
      }
    } catch (err) {
      console.error('Failed to load the definitions\' details:', err);
    } finally {
      hintInFlight.current = false;
    }
  }, [engine, optionDetails, selectedDefinition, showResult]);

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
    winnowedIndices,
    optionDetails,
    handleSelectDefinition,
    handleNextWord,
    handleWinnowClick,
    handleDivulgeClick,
    startGame,
    resetGame,
  };
}

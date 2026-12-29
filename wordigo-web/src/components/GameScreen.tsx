import { useEffect, useState, useRef } from 'react';
import { useGameEngine, type GameMode } from '../hooks/useGameEngine';
import { useTimer as useGameTimer } from '../hooks/useTimer';
import { completeGameOnExit, getCurrentUser } from '../services/api';
import type { CompleteGameResponse } from '../types/index';
import WordDisplay from './WordDisplay';
import DefinitionButton from './DefinitionButton';
import Timer from './Timer';
import StrikeCounter from './StrikeCounter';
import GameHints from './GameHints';
import type { User } from '../hooks/useAuth';

interface GameScreenProps {
  mode: GameMode;
  userId?: number;
  user: User | null;
  isGuest: boolean;
  difficulty?: string;
  useTimer?: boolean;
  onGameComplete: (results: CompleteGameResponse) => void;
  onExit: () => void;
}

const MAX_STRIKES = 3;

/** Set `wordigo_debug` to "1" in localStorage to see how each question was built. */
const showDebug = (() => {
  try {
    return localStorage.getItem('wordigo_debug') === '1';
  } catch {
    return false;
  }
})();

function GameScreen({
  mode,
  userId,
  user,
  isGuest,
  difficulty,
  useTimer = true,
  onGameComplete,
  onExit,
}: GameScreenProps) {
  const {
    engine,
    currentWord,
    selectedDefinition,
    correctIndex,
    showResult,
    strikes,
    currentWordIndex,
    totalWords,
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
    handleSelectDefinition,
    handleNextWord,
    handleWinnowClick,
    handleDivulgeClick,
    startGame,
  } = useGameEngine();

  const [timerEnabled, setTimerEnabled] = useState(useTimer);
  const [initialTimeLimit, setInitialTimeLimit] = useState(180);
  const [allTimeScore, setAllTimeScore] = useState<number>(0);
  const [isExiting, setIsExiting] = useState(false);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const hasStartedGame = useRef(false);
  const engineRef = useRef(engine);

  const handleTimeout = async () => {
    if (engine) {
      timer.stop();
      const results = await engine.handleTimeout(timer.timeRemaining);
      onGameComplete(results);
    }
  };

  const timer = useGameTimer(initialTimeLimit, timerEnabled, handleTimeout);

  // Safety net: if the player leaves mid-run without using the end-run button
  // (browser back, closing the tab, navigating away), bank the score anyway.
  // The server ignores this if the game has already been closed.
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    const bankUnfinishedGame = () => {
      const current = engineRef.current;
      if (current && !current.state.isComplete) {
        completeGameOnExit(current.id);
      }
    };

    window.addEventListener('pagehide', bankUnfinishedGame);
    return () => {
      window.removeEventListener('pagehide', bankUnfinishedGame);
      bankUnfinishedGame();
    };
  }, []);

  // Fetch all-time score for logged-in users
  useEffect(() => {
    const fetchAllTimeScore = async () => {
      if (!isGuest && user) {
        try {
          // Fetch user data from backend to get total_points_all_time
          const currentUser = await getCurrentUser();
          setAllTimeScore(currentUser.total_points_all_time || 0);
        } catch (error) {
          console.error('Failed to fetch all-time score:', error);
          setAllTimeScore(0);
        }
      }
    };

    fetchAllTimeScore();
  }, [isGuest, user]);

  // Start the game when component mounts
  useEffect(() => {
    if (hasStartedGame.current) return;
    hasStartedGame.current = true;

    startGame(mode, userId, difficulty, useTimer).then(() => {
      if (mode === 'endless') {
        setInitialTimeLimit(180);
        timer.reset(180);
        setTimerEnabled(true);
        // TODO: Change this back to true when timer is ready for production
        // timer.start();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, userId, difficulty, useTimer]);

  // Handle answer selection: `index` is the position of the chosen definition
  const handleAnswer = async (index: number) => {
    if (selectedDefinition !== null || !currentWord || !engine) return;

    // The server says whether it was right. Null means it could not be
    // reached; the word stays open and a message is shown.
    const result = await handleSelectDefinition(index, timer.timeRemaining);
    if (!result) return;

    // If that was the last strike the run is over, but the screen stays where
    // it is: the right answer and its entry are there to be read first, and
    // the player moves on to the results when they are ready.
    if (engine.state.isComplete) {
      timer.stop();
      setConfirmingEnd(false);
    }
  };

  // The run has ended (third strike) and its results are waiting
  const isRunOver = strikes >= MAX_STRIKES || (engine?.state.isComplete ?? false);

  // Move on: to the next word, or to the results if the run is over
  const handleNext = async () => {
    if (!engine) return;

    if (isRunOver) {
      timer.stop();
      const results = engine.state.gameResults ?? await engine.quit();
      onGameComplete(results);
      return;
    }

    // The hook clears the word's own state: selection, hints, revealed entries
    handleNextWord();
  };

  // End the run. A run with at least one answer is banked and shown on the
  // results screen; an untouched one just goes back to the start screen.
  const endRun = async () => {
    if (isExiting) return;

    if (!engine || engine.state.isComplete) {
      if (engine?.state.gameResults) {
        onGameComplete(engine.state.gameResults);
      } else {
        onExit();
      }
      return;
    }

    setIsExiting(true);
    timer.stop();

    try {
      const results = await engine.quit();
      if (results.wordsCompleted > 0) {
        onGameComplete(results);
      } else {
        onExit();
      }
    } catch (err) {
      console.error('Failed to save the run on exit:', err);
      onExit();
    }
  };

  // The end-run button asks first once there is a score to bank, so a stray
  // tap cannot end a long run
  const handleEndRunClick = () => {
    const answered = currentWordIndex + (showResult ? 1 : 0);
    if (answered === 0 || isRunOver) {
      void endRun();
    } else {
      setConfirmingEnd(true);
    }
  };

  // Keyboard play: 1-4 pick a definition, Enter or Space moves on, W winnows,
  // D divulges, Esc ends the run. The handlers change on every render, so the
  // listener reads the latest ones through a ref.
  const keyActions = useRef({ handleAnswer, handleNext, handleEndRunClick, handleWinnowClick, handleDivulgeClick });
  const keyState = useRef({ showResult, confirmingEnd, winnowedIndices, optionCount: 0 });

  useEffect(() => {
    keyActions.current = { handleAnswer, handleNext, handleEndRunClick, handleWinnowClick, handleDivulgeClick };
    keyState.current = { showResult, confirmingEnd, winnowedIndices, optionCount: currentWord?.definitions.length ?? 0 };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;

      // Leave typing alone, and let a focused button handle its own Enter/Space
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const onButton = tag === 'BUTTON' || tag === 'A';

      const actions = keyActions.current;
      const state = keyState.current;
      const key = event.key.toLowerCase();

      if (key >= '1' && key <= '9') {
        const index = Number(key) - 1;
        if (index < state.optionCount && !state.showResult && !state.winnowedIndices.includes(index)) {
          event.preventDefault();
          void actions.handleAnswer(index);
        }
      } else if ((key === 'enter' || key === ' ') && !onButton) {
        if (state.showResult) {
          event.preventDefault();
          void actions.handleNext();
        }
      } else if (key === 'n' && state.showResult) {
        void actions.handleNext();
      } else if (key === 'w') {
        void actions.handleWinnowClick();
      } else if (key === 'd') {
        void actions.handleDivulgeClick();
      } else if (key === 'escape') {
        if (state.confirmingEnd) setConfirmingEnd(false);
        else actions.handleEndRunClick();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (isLoading) {
    return (
      <div className="loading-container">
        <p className="loading-text">Starting game...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="error-container" role="alert">
        <p className="error-text">Couldn't start a game. Check your connection and try again.</p>
        <button className="text-button is-primary" onClick={onExit}>back to the start</button>
      </div>
    );
  }

  if (!currentWord || !engine) {
    return (
      <div className="loading-container">
        <p className="loading-text">Loading...</p>
      </div>
    );
  }

  const answeredCorrectly = showResult && correctIndex !== null && selectedDefinition === correctIndex;

  return (
    <div className="app">
      <header className="game-header">
        <div className="header-left">
          {confirmingEnd ? (
            <div className="end-run-confirm" role="group" aria-label="End this run?">
              <span className="end-run-question">end run and bank {sessionScore} pts?</span>
              <button className="end-run-button end-run-yes" onClick={() => void endRun()} disabled={isExiting}>
                end run
              </button>
              <button className="end-run-button" onClick={() => setConfirmingEnd(false)} disabled={isExiting}>
                keep playing
              </button>
            </div>
          ) : (
            <button className="end-run-button" onClick={handleEndRunClick} disabled={isExiting}>
              end run
            </button>
          )}
        </div>
        <div className="header-center" aria-live="polite">
          {showResult && lastPoints !== null && (
            answeredCorrectly ? (
              <div className="points-earned-header">
                +{lastPoints} pts
                {streak > 1 && <span className="streak-note"> · {streak} in a row</span>}
              </div>
            ) : (
              <div className="points-earned-header points-missed">
                strike {strikes} of {MAX_STRIKES}
              </div>
            )
          )}
        </div>
        <div className="header-right">
          <div className="score-display">
            {!isGuest ? `${sessionScore}/${allTimeScore}` : sessionScore}
          </div>
        </div>
      </header>

      <div className="game-container">
        <div key={currentWordIndex}>
          <WordDisplay
            word={currentWord.word}
            pos={currentWord.pos}
            pronunciation={currentWord.pronunciation}
          />

          <div className="definitions-container">
            {currentWord.definitions.map((definition, index) => (
              <DefinitionButton
                key={index}
                definition={definition}
                onClick={() => handleAnswer(index)}
                isSelected={selectedDefinition === index}
                isCorrect={showResult && correctIndex === index}
                isIncorrect={showResult && selectedDefinition === index && correctIndex !== index}
                disabled={showResult || selectedDefinition !== null}
                // Which word a definition really belongs to is only known once
                // the server has sent the entries: after an answer, or on "divulge"
                detail={optionDetails?.[index]}
                isWinnowed={winnowedIndices.includes(index)}
                showDebug={showDebug}
              />
            ))}

            {answerError && (
              <p className="answer-error" role="alert">{answerError}</p>
            )}

            {/* Shown once the word is answered. After the last strike it leads to the results. */}
            {mode === 'endless' && showResult && (
              <div className="next-word-container">
                {isRunOver && <span className="run-over-note">that was your third strike</span>}
                <button onClick={handleNext} className="next-word-button">
                  {isRunOver ? 'see results →' : 'next word →'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'none' }}>
        <Timer
          timeRemaining={timer.timeRemaining}
          isRunning={timer.isRunning}
          onTick={timer.setTime}
          onTimeout={handleTimeout}
        />
      </div>

      <StrikeCounter
        strikes={strikes}
        hintsRemaining={hintsRemaining}
        currentWord={currentWordIndex + 1}
        totalWords={mode === 'endless' ? undefined : totalWords}
        divulged={divulgedEarly}
        onDivulge={handleDivulgeClick}
        divulgeDisabled={divulgedEarly || selectedDefinition !== null}
        onWinnow={handleWinnowClick}
        winnowDisabled={winnowedIndices.length >= 3 || selectedDefinition !== null || hintsRemaining === 0 || divulgedEarly}
      />

      {/* Shown once per device: what the score, the buttons and the dots mean */}
      <GameHints isGuest={isGuest} />
    </div>
  );
}

export default GameScreen;

import { useEffect, useState, useRef } from 'react';
import { useGameEngine, type GameMode } from '../hooks/useGameEngine';
import { useTimer as useGameTimer } from '../hooks/useTimer';
import { completeGameOnExit, getCurrentUser } from '../services/api';
import type { CompleteGameResponse } from '../types/index';
import WordDisplay from './WordDisplay';
import DefinitionButton from './DefinitionButton';
import Timer from './Timer';
import StrikeCounter from './StrikeCounter';
import Menu from './Menu';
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
  onProfile: () => void;
  onSettings: () => void;
  onHistory: () => void;
  onWordLookup: () => void;
  onLogout: () => void;
  onLogin: () => void;
}

function GameScreen({
  mode,
  userId,
  user,
  isGuest,
  difficulty,
  useTimer = true,
  onGameComplete,
  onExit,
  onProfile,
  onSettings,
  onHistory,
  onWordLookup,
  onLogout,
  onLogin,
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
    winnowedIndices,
    optionDetails,
    handleSelectDefinition,
    handleNextWord,
    handleWinnowClick,
    handleDivulgeClick,
    startGame,
  } = useGameEngine();

  const [showMenu, setShowMenu] = useState(false);
  const [timerEnabled, setTimerEnabled] = useState(useTimer);
  const [initialTimeLimit, setInitialTimeLimit] = useState(180);
  const [lastPointsEarned, setLastPointsEarned] = useState<number>(0);
  const [allTimeScore, setAllTimeScore] = useState<number>(0);
  const [isExiting, setIsExiting] = useState(false);
  const hasStartedGame = useRef(false);
  const previousSessionScore = useRef(sessionScore);
  const engineRef = useRef(engine);

  const handleTimeout = async () => {
    if (engine) {
      timer.stop();
      const results = await engine.handleTimeout(timer.timeRemaining);
      onGameComplete(results);
    }
  };

  const timer = useGameTimer(initialTimeLimit, timerEnabled, handleTimeout);

  // Track points earned from session score changes
  useEffect(() => {
    if (sessionScore > previousSessionScore.current) {
      setLastPointsEarned(sessionScore - previousSessionScore.current);
    }
    previousSessionScore.current = sessionScore;
  }, [sessionScore]);

  // Safety net: if the player leaves mid-run without using the exit button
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

    // Check if game ended
    if (engine.state.isComplete && engine.state.gameResults) {
      timer.stop();
      onGameComplete(engine.state.gameResults);
    }
  };

  // Handle next word for endless mode
  const handleNext = async () => {
    if (!engine) return;

    // Check if game is over (3 strikes)
    if (strikes >= 3) {
      timer.stop();
      const results = engine.state.gameResults ?? await engine.quit();
      onGameComplete(results);
      return;
    }

    // Reset the points earned display when moving to next word (the hook
    // clears the word's own state: selection, hints, divulged entries)
    setLastPointsEarned(0);
    handleNextWord();
  };

  // Leave the game. A run with at least one answer is banked and shown on the
  // results screen; an untouched one just goes back to the start screen.
  const handleExit = async () => {
    if (isExiting) return;

    if (!engine || engine.state.isComplete) {
      onExit();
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

  if (isLoading) {
    return (
      <div className="loading-container">
        <p className="loading-text">Starting game...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="error-container">
        <p className="error-text">{error}</p>
        <button onClick={onExit}>Back to Start</button>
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

  // The entries behind the definitions are on show once the server has sent them
  const showMetadata = optionDetails !== null;

  return (
    <div className="app">
      <header className="game-header">
        <div className="header-left">
          <button className="back-button" onClick={handleExit} disabled={isExiting} aria-label="End run and save score">
            ←
          </button>
        </div>
        <div className="header-center">
          {lastPointsEarned > 0 && (
            <div className="points-earned-header">
              +{lastPointsEarned} pts
            </div>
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
            {currentWord.definitions.map((definition, index) => {
              // Which word a definition really belongs to is only known once
              // the player has asked the server to divulge it
              const detail = optionDetails?.[index];

              return (
                <DefinitionButton
                  key={index}
                  definition={definition}
                  onClick={() => handleAnswer(index)}
                  isSelected={selectedDefinition === index}
                  isCorrect={showResult && correctIndex === index}
                  isIncorrect={showResult && selectedDefinition === index && correctIndex !== index}
                  disabled={showResult || selectedDefinition !== null}
                  strategy={detail?.strategy}
                  difficultyBand={detail?.difficultyBand}
                  overallDifficultyScore={detail?.overallDifficultyScore}
                  simpleCategory={detail?.simpleCategory}
                  word={detail?.word}
                  syllables={detail?.syllables}
                  pos={detail?.pos}
                  posName={detail?.posName}
                  ipa={detail?.ipa}
                  showMetadata={showMetadata}
                  isWinnowed={winnowedIndices.includes(index)}
                />
              );
            })}

            {answerError && (
              <p className="answer-error" role="alert">{answerError}</p>
            )}

            {/* Next Word button for endless mode - only show after answer selected */}
            {mode === 'endless' && showResult && (
              <div className="next-word-container">
                <button onClick={handleNext} className="next-word-button">
                  {strikes >= 3 ? 'game over →' : 'next word →'}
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
        showMetadata={showMetadata}
        onToggleMetadata={handleDivulgeClick}
        onWinnow={handleWinnowClick}
        winnowDisabled={winnowedIndices.length >= 3 || selectedDefinition !== null || hintsRemaining === 0}
      />

      {/* Global Menu Overlay */}
      <Menu
        isOpen={showMenu}
        onClose={() => setShowMenu(false)}
        user={user}
        isGuest={isGuest}
        onProfile={onProfile}
        onSettings={onSettings}
        onHistory={() => {
          timer.stop();
          onHistory();
        }}
        onWordLookup={() => {
          timer.stop();
          onWordLookup();
        }}
        onLogout={onLogout}
        onLogin={onLogin}
      />
    </div>
  );
}

export default GameScreen;

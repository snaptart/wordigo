import { useEffect, useState, useRef } from 'react';
import { useGame, type GameMode } from '../hooks/useGame';
import { useAuth } from '../hooks/useAuth';
import { getCurrentUser } from '../services/api';
import type { CompleteGameResponse } from '../types/index';
import WordDisplay from './WordDisplay';
import DefinitionButton from './DefinitionButton';
import StrikeCounter from './StrikeCounter';
import GameHints from './GameHints';

interface GameScreenProps {
  mode: GameMode;
  /** The run is over (or was ended) and these are its results */
  onFinished: (results: CompleteGameResponse) => void;
  /** Leave without results: nothing was played, or the game could not start */
  onLeave: () => void;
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

function GameScreen({ mode, onFinished, onLeave }: GameScreenProps) {
  const { user, isGuest } = useAuth();
  const userId = user?.id;

  const {
    currentWord,
    wordNumber,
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
    isRunOver,
    begin,
    selectDefinition,
    nextWord,
    winnow,
    divulge,
    endRun,
  } = useGame();

  const [allTimeScore, setAllTimeScore] = useState<number>(0);
  const [isExiting, setIsExiting] = useState(false);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const hasBegun = useRef(false);

  // Start a run, or carry on the one left open, when the screen appears
  useEffect(() => {
    if (hasBegun.current) return;
    hasBegun.current = true;
    void begin(mode, userId);
  }, [begin, mode, userId]);

  // The all-time score, for logged-in players
  useEffect(() => {
    if (!userId) return;

    let cancelled = false;
    getCurrentUser()
      .then(current => {
        if (!cancelled) setAllTimeScore(current.total_points_all_time || 0);
      })
      .catch(err => console.error('Failed to fetch all-time score:', err));

    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Pick a definition: `index` is its position
  const handleAnswer = async (index: number) => {
    if (selectedDefinition !== null || !currentWord) return;

    // The server says whether it was right. If that was the last strike the
    // run is over, but the screen stays where it is: the right answer and its
    // entry are there to be read first.
    const result = await selectDefinition(index);
    if (result?.runOver) {
      setConfirmingEnd(false);
    }
  };

  // End the run. A run with at least one answer is banked and shown on the
  // results screen; an untouched one just goes back to the start screen.
  const finishRun = async () => {
    if (isExiting) return;
    setIsExiting(true);

    const results = await endRun();
    if (results && results.wordsCompleted > 0) {
      onFinished(results);
    } else {
      onLeave();
    }
  };

  // Move on: to the next word, or to the results if the run is over
  const handleNext = () => {
    if (isRunOver) {
      void finishRun();
    } else {
      nextWord();
    }
  };

  // The end-run button asks first once there is a score to bank, so a stray
  // tap cannot end a long run
  const handleEndRunClick = () => {
    const answered = wordNumber - 1 + (showResult ? 1 : 0);
    if (answered === 0 || isRunOver) {
      void finishRun();
    } else {
      setConfirmingEnd(true);
    }
  };

  // Keyboard play: 1-4 pick a definition, Enter or Space moves on, W winnows,
  // D divulges, Esc ends the run. The handlers change on every render, so the
  // listener reads the latest ones through a ref.
  const keyActions = useRef({ handleAnswer, handleNext, handleEndRunClick, winnow, divulge });
  const keyState = useRef({ showResult, confirmingEnd, winnowedIndices, optionCount: 0 });

  useEffect(() => {
    keyActions.current = { handleAnswer, handleNext, handleEndRunClick, winnow, divulge };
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
          actions.handleNext();
        }
      } else if (key === 'n' && state.showResult) {
        actions.handleNext();
      } else if (key === 'w') {
        void actions.winnow();
      } else if (key === 'd') {
        void actions.divulge();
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

  if (error || !currentWord) {
    return (
      <div className="error-container" role="alert">
        <p className="error-text">Couldn't start a game. Check your connection and try again.</p>
        <button className="text-button is-primary" onClick={onLeave}>back to the start</button>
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
              <button className="end-run-button end-run-yes" onClick={() => void finishRun()} disabled={isExiting}>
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
        <div key={currentWord.historyId}>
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
            {showResult && (
              <div className="next-word-container">
                {isRunOver && <span className="run-over-note">that was your third strike</span>}
                <button onClick={handleNext} className="next-word-button" disabled={isExiting}>
                  {isRunOver ? 'see results →' : 'next word →'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <StrikeCounter
        strikes={strikes}
        hintsRemaining={hintsRemaining}
        currentWord={wordNumber}
        divulged={divulgedEarly}
        onDivulge={divulge}
        divulgeDisabled={divulgedEarly || selectedDefinition !== null}
        onWinnow={winnow}
        winnowDisabled={winnowedIndices.length >= 3 || selectedDefinition !== null || hintsRemaining === 0 || divulgedEarly}
      />

      {/* Shown once per device: what the score, the buttons and the dots mean */}
      <GameHints isGuest={isGuest} />
    </div>
  );
}

export default GameScreen;

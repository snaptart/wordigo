import { useEffect, useState, useRef } from 'react';
import { useGame, type GameMode } from '../hooks/useGame';
import { useAuth } from '../hooks/useAuth';
import { useCountdown, formatClock } from '../hooks/useCountdown';
import { getCurrentUser } from '../services/api';
import type { GameOptions } from '../services/gameStart';
import type { CompleteGameResponse } from '../types/index';
import { QUESTION_TYPE_WORD, optionsAreWords, instructionFor } from '../game/questionTypes';
import WordDisplay from './WordDisplay';
import DefinitionButton from './DefinitionButton';
import StrikeCounter from './StrikeCounter';
import GameHints from './GameHints';

interface GameScreenProps {
  mode: GameMode;
  /** What the player chose for a new game (a sprint's length and difficulty) */
  options?: GameOptions;
  /** The run is over (or was ended) and these are its results */
  onFinished: (results: CompleteGameResponse) => void;
  /** Leave without results: nothing was played, or the game could not start */
  onLeave: () => void;
}

const MAX_STRIKES = 3;

// Against the clock the game moves on by itself after an answer: long enough
// to see whether it was right, and a little longer to take in the right
// definition after a wrong one. A key or the button skips the wait.
const MOVE_ON_AFTER_RIGHT_MS = 700;
const MOVE_ON_AFTER_WRONG_MS = 1600;

/** The clock gets louder for the last seconds. */
const LAST_SECONDS = 10;

/** Set `wordigo_debug` to "1" in localStorage to see how each question was built. */
const showDebug = (() => {
  try {
    return localStorage.getItem('wordigo_debug') === '1';
  } catch {
    return false;
  }
})();

function GameScreen({ mode, options, onFinished, onLeave }: GameScreenProps) {
  const { user, isGuest } = useAuth();
  const userId = user?.id;
  const isDaily = mode === 'daily';

  const {
    currentWord,
    wordNumber,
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
    isRunOver,
    deadline,
    begin,
    selectDefinition,
    nextWord,
    winnow,
    divulge,
    endRun,
    timeUp,
  } = useGame();

  const [allTimeScore, setAllTimeScore] = useState<number>(0);
  const [isExiting, setIsExiting] = useState(false);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  // The clock on screen has reached zero; the results are being fetched
  const [timeIsUp, setTimeIsUp] = useState(false);
  // The run ended on a third strike: the screen stays so the answer can be read
  const [struckOut, setStruckOut] = useState(false);
  const hasBegun = useRef(false);
  const isTimed = deadline !== null;

  // Start a run, or carry on the one left open, when the screen appears
  useEffect(() => {
    if (hasBegun.current) return;
    hasBegun.current = true;
    void begin(mode, userId, options);
  }, [begin, mode, userId, options]);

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

  // End the run. A run with at least one answer is banked and shown on the
  // results screen; an untouched one just goes back to where it was started.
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

  // The clock on screen. It only shows the time: when it reaches zero the
  // server is asked for the results, and the server decides what counted.
  const handleTimeUp = () => {
    // After a third strike the run is already over and the player is reading
    if (struckOut || isExiting) return;

    setTimeIsUp(true);
    setConfirmingEnd(false);
    void timeUp().then(results => {
      if (!results) return; // No connection: the "see results" button tries again
      if (results.wordsCompleted > 0) onFinished(results);
      else onLeave();
    });
  };

  // Once the run has ended on a third strike there is nothing left to time
  const secondsLeft = useCountdown(struckOut ? null : deadline, handleTimeUp);

  // Pick a definition: `index` is its position
  const handleAnswer = async (index: number) => {
    if (selectedDefinition !== null || !currentWord || timeIsUp) return;

    const result = await selectDefinition(index);
    if (!result?.runOver) return;

    setConfirmingEnd(false);

    if (result.endedBy === 'strikes' && !result.expired) {
      // The last strike. The screen stays where it is: the right answer and
      // its entry are there to be read first.
      setStruckOut(true);
      return;
    }

    // Time ran out, or that was the last word of the daily challenge. An
    // answer that counted is shown for a moment before the results.
    const results = result.gameResults;
    if (!results) return;

    const show = () => (results.wordsCompleted > 0 ? onFinished(results) : onLeave());
    if (result.expired) show();
    else window.setTimeout(show, result.isCorrect ? MOVE_ON_AFTER_RIGHT_MS : MOVE_ON_AFTER_WRONG_MS);
  };

  // Move on: to the next word, or to the results if the run is over
  const handleNext = () => {
    if (isRunOver || timeIsUp) {
      void finishRun();
    } else {
      nextWord();
    }
  };

  // Against the clock, an answered word moves on by itself
  useEffect(() => {
    if (!isTimed || !showResult || isRunOver || timeIsUp) return;

    const answeredRight = correctIndex !== null && selectedDefinition === correctIndex;
    const timer = window.setTimeout(nextWord, answeredRight ? MOVE_ON_AFTER_RIGHT_MS : MOVE_ON_AFTER_WRONG_MS);
    return () => window.clearTimeout(timer);
  }, [isTimed, showResult, isRunOver, timeIsUp, correctIndex, selectedDefinition, nextWord]);

  // The end-run button asks first once there is a score to bank, so a stray
  // tap cannot end a long run
  const handleEndRunClick = () => {
    const answered = wordNumber - 1 + (showResult ? 1 : 0);
    if ((answered === 0 && !isDaily) || isRunOver || timeIsUp) {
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
        <p className="error-text">{error ?? "Couldn't start a game. Check your connection and try again."}</p>
        <button className="text-button is-primary" onClick={onLeave}>
          {isDaily ? 'to the daily challenge' : 'back to the start'}
        </button>
      </div>
    );
  }

  const answeredCorrectly = showResult && correctIndex !== null && selectedDefinition === correctIndex;
  const instruction = instructionFor(currentWord.type);
  const showsWords = optionsAreWords(currentWord.type);
  const endQuestion = isDaily
    ? `end today's challenge with ${sessionScore} pts? there is no second go`
    : `end run and bank ${sessionScore} pts?`;

  return (
    <div className="app">
      <header className="game-header">
        <div className="header-left">
          {confirmingEnd ? (
            <div className="end-run-confirm" role="group" aria-label="End this run?">
              <span className="end-run-question">{endQuestion}</span>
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
        <div className="header-center">
          {secondsLeft !== null && (
            <div
              className={`game-clock ${secondsLeft <= LAST_SECONDS ? 'is-low' : ''}`}
              role="timer"
              aria-label={`${formatClock(secondsLeft)} left`}
            >
              {formatClock(secondsLeft)}
            </div>
          )}
          <div className="header-feedback" aria-live="polite">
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
        </div>
        <div className="header-right">
          <div className="score-display">
            {!isGuest ? `${sessionScore}/${allTimeScore}` : sessionScore}
          </div>
        </div>
      </header>

      <div className="game-container">
        <div key={currentWord.historyId}>
          {currentWord.type === QUESTION_TYPE_WORD ? (
            // "Which word is this?": the definition is the question
            <div className="definition-prompt">
              <span className="definition-prompt-text">{currentWord.prompt}</span>
              {currentWord.posName && <span className="definition-prompt-pos">{currentWord.posName}</span>}
            </div>
          ) : (
            <WordDisplay
              word={currentWord.word}
              pos={currentWord.pos}
              pronunciation={currentWord.pronunciation}
            />
          )}

          {/* The kinds of question other than the classic one say what is being asked */}
          {instruction && <p className="question-instruction">{instruction}</p>}

          <div className={`definitions-container ${instruction ? 'has-instruction' : ''}`}>
            {currentWord.definitions.map((definition, index) => (
              <DefinitionButton
                key={index}
                definition={definition}
                showsWord={showsWords}
                onClick={() => handleAnswer(index)}
                isSelected={selectedDefinition === index}
                isCorrect={showResult && correctIndex === index}
                isIncorrect={showResult && selectedDefinition === index && correctIndex !== index}
                disabled={showResult || selectedDefinition !== null || timeIsUp}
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

            {/* Time ran out: the results are on their way (the button is for a lost connection) */}
            {timeIsUp ? (
              <div className="next-word-container" role="status">
                <span className="run-over-note">time's up</span>
                <button onClick={() => void finishRun()} className="next-word-button" disabled={isExiting}>
                  see results →
                </button>
              </div>
            ) : showResult && (
              /* Shown once the word is answered. After the last strike it leads to the results. */
              <div className="next-word-container">
                {struckOut && <span className="run-over-note">that was your third strike</span>}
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
        totalWords={totalWords ?? undefined}
        divulged={divulgedEarly}
        // The daily challenge is played on the same terms by everyone: no hints
        onDivulge={isDaily ? undefined : divulge}
        divulgeDisabled={divulgedEarly || selectedDefinition !== null || timeIsUp}
        onWinnow={isDaily ? undefined : winnow}
        winnowDisabled={winnowedIndices.length >= 3 || selectedDefinition !== null || hintsRemaining === 0 || divulgedEarly || timeIsUp}
      />

      {/* Shown once per device: what the score, the buttons and the dots mean.
          Not against the clock: the sprint and daily pages explain those first. */}
      {!isTimed && <GameHints isGuest={isGuest} />}
    </div>
  );
}

export default GameScreen;

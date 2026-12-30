import { useEffect, useState, useRef } from 'react';
import { useGame, hasNoHints, isPractice, type GameMode } from '../hooks/useGame';
import { useAuth } from '../hooks/useAuth';
import { useCountdown, formatClock } from '../hooks/useCountdown';
import { useFeatures, useSponsor } from '../hooks/useFeatures';
import { getCurrentUser } from '../services/api';
import type { GameOptions } from '../services/gameStart';
import type { CompleteGameResponse } from '../types/index';
import { QUESTION_TYPE_WORD, optionsAreWords, instructionFor } from '../game/questionTypes';
import WordDisplay from './WordDisplay';
import DefinitionButton from './DefinitionButton';
import StrikeCounter from './StrikeCounter';
import GameHints from './GameHints';
import { ThumbTab, ThumbTabs } from './ThumbTab';

interface GameScreenProps {
  mode: GameMode;
  /** What the player chose for a new game (a sprint's length and difficulty) */
  options?: GameOptions;
  /** The run is over (or was ended) and these are its results */
  onFinished: (results: CompleteGameResponse) => void;
  /** Leave without results: nothing was played, or the game could not start */
  onLeave: () => void;
}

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
  const isPlacement = mode === 'placement';
  // Placement and review: no strikes to count
  const practice = isPractice(mode);
  const noHints = hasNoHints(mode);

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
    settleRisk,
    strikeLimit,
    takeSpareStrike,
    hintCredits,
    useHintCredit: spendHintCredit,
  } = useGame();

  // The sponsor slot: one line of text and, beside it, the offer of a spare strike. Off unless the server has both.
  const features = useFeatures();
  const sponsor = useSponsor();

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

    // The last word of placement or a pack: stay on it, as after any answer,
    // until the player moves on to the results
    if (result.endedBy === 'completed' && !isTimed) return;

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
    if ((answered === 0 && !isDaily && !practice) || isRunOver || timeIsUp) {
      void finishRun();
    } else {
      setConfirmingEnd(true);
    }
  };

  // Keyboard play: 1-4 pick a definition, Enter or Space moves on, W winnows,
  // D divulges, Esc ends the run. The handlers change on every render, so the
  // listener reads the latest ones through a ref.
  const keyActions = useRef({ handleAnswer, handleNext, handleEndRunClick, winnow, divulge, settleRisk });
  const keyState = useRef({ showResult, confirmingEnd, winnowedIndices, optionCount: 0, riskOffered: false });

  useEffect(() => {
    keyActions.current = { handleAnswer, handleNext, handleEndRunClick, winnow, divulge, settleRisk };
    keyState.current = {
      showResult,
      confirmingEnd,
      winnowedIndices,
      optionCount: currentWord?.definitions.length ?? 0,
      riskOffered: !!currentWord?.risk && !currentWord.risk.taken,
    };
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

      // A risk word on offer: T (or Enter) takes it, P passes
      if (state.riskOffered) {
        if (key === 't' || (key === 'enter' && !onButton)) {
          event.preventDefault();
          void actions.settleRisk(true);
        } else if (key === 'p') {
          void actions.settleRisk(false);
        } else if (key === 'escape') {
          if (state.confirmingEnd) setConfirmingEnd(false);
          else actions.handleEndRunClick();
        }
        return;
      }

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
          {isDaily
            ? 'to the daily challenge'
            : mode === 'review'
              ? 'back to your lexicon'
              : mode === 'pack'
                ? 'back to the themed runs'
                : 'back to the start'}
        </button>
      </div>
    );
  }

  const answeredCorrectly = showResult && correctIndex !== null && selectedDefinition === correctIndex;
  const instruction = instructionFor(currentWord.type);
  const showsWords = optionsAreWords(currentWord.type);
  const endQuestion = isDaily
    ? `end today's challenge with ${sessionScore} pts? there is no second go`
    : isPlacement
      ? 'skip the rest? your level will not be set'
      : practice
        ? 'end this review?'
        : `end run and bank ${sessionScore} pts?`;
  const riskOffer = currentWord.risk && !currentWord.risk.taken ? currentWord.risk : null;

  return (
    <div className="app game-screen">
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
              {isPlacement ? 'skip' : practice ? 'end review' : 'end run'}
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
                  {currentWord.risk && <span className="streak-note"> · risk ×{currentWord.risk.multiplier}</span>}
                  {streak > 1 && <span className="streak-note"> · {streak} in a row</span>}
                </div>
              ) : practice ? (
                <div className="points-earned-header points-missed">not this one</div>
              ) : (
                <div className="points-earned-header points-missed">
                  strike {strikes} of {strikeLimit}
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
        {riskOffer ? (
          // A risk word: nothing of the question is here yet. The server sends it only if the risk is taken.
          <div className="risk-offer" key={`risk-${currentWord.historyId}`} role="group" aria-labelledby="risk-title">
            <div className="word-display">
              <div className="word-headword-line">
                <span className="word-text" id="risk-title">risk</span>
                <span className="word-pronunciation">/ˈrɪsk/</span>
                <span className="word-pos">noun</span>
              </div>
            </div>
            <p className="risk-definition">
              : a harder word (level {currentWord.band}) for {riskOffer.multiplier === 3 ? 'triple' : `${riskOffer.multiplier} times the`} points.
              A wrong answer is a strike, as usual. Passing costs nothing.
            </p>
            <div className="risk-choices">
              <button className="text-button is-primary" onClick={() => void settleRisk(true)}>take the risk</button>
              <button className="text-button" onClick={() => void settleRisk(false)}>pass</button>
            </div>
            {answerError && <p className="answer-error" role="alert">{answerError}</p>}
          </div>
        ) : (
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

            {/* How the run ended, said where the player is reading. The way on is the tab at the right. */}
            {timeIsUp ? (
              <p className="run-over-note" role="status">time's up</p>
            ) : showResult && struckOut && (
              <p className="run-over-note">that was your third strike</p>
            )}
          </div>
        </div>
        )}
      </div>

      {/* The way on, as a thumb tab at the right: always within reach, whatever the length of the definitions.
          When time has run out the results are on their way by themselves (the tab is for a lost connection);
          once a word is answered it leads to the next one, or after the last strike or word to the results. */}
      {!riskOffer && (timeIsUp || showResult) && (
        <ThumbTabs column="game">
          {timeIsUp ? (
            <ThumbTab lines={['see', 'results']} label="see results" onClick={() => void finishRun()} disabled={isExiting} />
          ) : !isRunOver ? (
            <ThumbTab lines={['next', 'word']} label="next word" onClick={handleNext} disabled={isExiting} />
          ) : isPlacement ? (
            <ThumbTab lines={['see', 'level']} label="see your level" onClick={handleNext} disabled={isExiting} />
          ) : (
            <ThumbTab lines={['see', 'results']} label="see results" onClick={handleNext} disabled={isExiting} />
          )}
        </ThumbTabs>
      )}

      {/* What a game can be given: the sponsor slot's spare strike (when one strike from the end), and a bought hint */}
      {!riskOffer && !isRunOver && !timeIsUp && (
        <div className="game-extras">
          {features.rewardedStrike && sponsor && mode === 'endless' && strikes === strikeLimit - 1 && strikeLimit === 3 && (
            <aside className="sponsor-slot" aria-label="From our sponsor">
              <span className="sponsor-label">sponsor</span>
              {sponsor.url
                ? <a href={sponsor.url} target="_blank" rel="noopener noreferrer sponsored">{sponsor.text}</a>
                : <span>{sponsor.text}</span>}
              <button className="text-button is-primary" onClick={() => void takeSpareStrike()}>take a spare strike</button>
            </aside>
          )}
          {!noHints && !isGuest && hintsRemaining === 0 && hintCredits > 0 && selectedDefinition === null && (
            <button className="text-button" onClick={() => void spendHintCredit()}>
              use a hint credit ({hintCredits} left)
            </button>
          )}
        </div>
      )}

      <StrikeCounter
        strikes={strikes}
        strikeLimit={strikeLimit}
        hintsRemaining={hintsRemaining}
        currentWord={wordNumber}
        totalWords={totalWords ?? undefined}
        divulged={divulgedEarly}
        // The daily challenge is played on the same terms by everyone, and placement is a measurement: no hints
        onDivulge={noHints ? undefined : divulge}
        divulgeDisabled={divulgedEarly || selectedDefinition !== null || timeIsUp || !!riskOffer}
        onWinnow={noHints ? undefined : winnow}
        winnowDisabled={winnowedIndices.length >= 3 || selectedDefinition !== null || hintsRemaining === 0 || divulgedEarly || timeIsUp || !!riskOffer}
        showStrikes={!practice}
      />

      {/* Shown once per device: what the score, the buttons and the dots mean.
          Not against the clock: the sprint and daily pages explain those first. */}
      {!isTimed && !practice && <GameHints isGuest={isGuest} />}
    </div>
  );
}

export default GameScreen;

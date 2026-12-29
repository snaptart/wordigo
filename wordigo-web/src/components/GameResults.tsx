import type { CompleteGameResponse } from '../types';
import './GameResults.css';

interface GameResultsProps {
  results: CompleteGameResponse;
  /** Start another run in the same mode */
  onPlayAgain: () => void;
  /** The player is about to ask for another run: a chance to start fetching it */
  onPlayAgainIntent?: () => void;
  /** Go back to the start screen */
  onDone: () => void;
  timerEnabled?: boolean;
}

const TITLES: Record<CompleteGameResponse['reason'], string> = {
  strikes: 'Game Over',
  timeout: "Time's Up",
  quit: 'Run Saved',
  completed: 'Game Complete!',
};

function GameResults({ results, onPlayAgain, onPlayAgainIntent, onDone, timerEnabled = true }: GameResultsProps) {
  // Accuracy is out of the words the player actually answered, not the words
  // that happened to be loaded for the game
  const answered = results.wordsCompleted;
  const accuracy = answered > 0
    ? Math.round((results.correctWords / answered) * 100)
    : 0;
  const missedWords = results.missedWords ?? [];

  return (
    <div className="game-results">
      <div className="results-container">
        <h1 className="results-title">{TITLES[results.reason] ?? TITLES.completed}</h1>

        {!timerEnabled && (
          <div className="game-mode-badge">
            <span className="badge-text">Untimed Mode</span>
          </div>
        )}

        <div className="final-score">
          <div className="score-label">Final Score</div>
          <div className="score-value">{results.finalScore}</div>
        </div>

        <div className="results-breakdown">
          <div className="breakdown-item">
            <div className="breakdown-label">Words Correct</div>
            <div className="breakdown-value">
              {results.correctWords} / {answered}
            </div>
          </div>

          <div className="breakdown-divider"></div>

          <div className="breakdown-item">
            <div className="breakdown-label">Accuracy</div>
            <div className="breakdown-value">{accuracy}%</div>
          </div>

          {results.bestStreak !== undefined && results.bestStreak > 1 && (
            <>
              <div className="breakdown-divider"></div>

              <div className="breakdown-item">
                <div className="breakdown-label">Best Streak</div>
                <div className="breakdown-value">{results.bestStreak} in a row</div>
              </div>
            </>
          )}

          {results.totalPointsAllTime !== undefined && (
            <>
              <div className="breakdown-divider"></div>

              <div className="breakdown-item">
                <div className="breakdown-label">All-Time Score</div>
                <div className="breakdown-value">{results.totalPointsAllTime}</div>
              </div>
            </>
          )}
        </div>

        {missedWords.length > 0 && (
          <section className="missed-words" aria-labelledby="missed-words-title">
            <h2 className="missed-words-title" id="missed-words-title">
              {missedWords.length === 1 ? 'the word you missed' : 'the words you missed'}
            </h2>

            <ul className="missed-words-list">
              {missedWords.map((missed, index) => (
                <li className="missed-word" key={`${missed.word}-${index}`}>
                  <span className="missed-headword">{missed.word}</span>
                  {missed.posName && <span className="missed-pos">{missed.posName}</span>}
                  <span className="missed-definition">: {missed.definition}</span>
                  {missed.chosenDefinition && (
                    <span className="missed-chosen">
                      you chose “{missed.chosenDefinition}”
                      {missed.chosenWord && <>, which is <strong>{missed.chosenWord}</strong></>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <button
          className="play-again-button"
          onClick={onPlayAgain}
          onPointerEnter={onPlayAgainIntent}
          onPointerDown={onPlayAgainIntent}
          onFocus={onPlayAgainIntent}
        >
          Play Again
        </button>

        <button className="text-button results-done" onClick={onDone}>
          back to the start
        </button>
      </div>
    </div>
  );
}

export default GameResults;

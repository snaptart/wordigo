import type { CompleteGameResponse } from '../types';
import './GameResults.css';

interface GameResultsProps {
  results: CompleteGameResponse;
  onPlayAgain: () => void;
  timerEnabled?: boolean;
}

const TITLES: Record<CompleteGameResponse['reason'], string> = {
  strikes: 'Game Over',
  timeout: "Time's Up",
  quit: 'Run Saved',
  completed: 'Game Complete!',
};

function GameResults({ results, onPlayAgain, timerEnabled = true }: GameResultsProps) {
  // Accuracy is out of the words the player actually answered, not the words
  // that happened to be loaded for the game
  const answered = results.wordsCompleted;
  const accuracy = answered > 0
    ? Math.round((results.correctWords / answered) * 100)
    : 0;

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

        <button className="play-again-button" onClick={onPlayAgain}>
          Play Again
        </button>
      </div>
    </div>
  );
}

export default GameResults;

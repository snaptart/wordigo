import type { CompleteGameResponse } from '../types';
import ShareResult from './ShareResult';
import { QUESTION_TYPE_WORD, QUESTION_TYPE_NOT_MEANING, QUESTION_TYPE_ANTONYM } from '../game/questionTypes';
import './GameResults.css';

interface GameResultsProps {
  results: CompleteGameResponse;
  /** Which kind of game it was */
  mode?: string;
  /** Start another run in the same mode. Not given for the daily challenge: one go a day. */
  onPlayAgain?: () => void;
  /** The player is about to ask for another run: a chance to start fetching it */
  onPlayAgainIntent?: () => void;
  /** For the daily challenge: go to the day's leaderboard */
  onLeaderboard?: () => void;
  /** Go back to the start screen */
  onDone: () => void;
}

const TITLES: Record<CompleteGameResponse['reason'], string> = {
  strikes: 'Game Over',
  timeout: "Time's Up",
  quit: 'Run Saved',
  completed: 'Game Complete!',
};

/** What the page is called, by how the game ended. The daily challenge ends on time or on its last word. */
function titleOf(results: CompleteGameResponse, mode?: string): string {
  if (mode === 'daily' && results.reason !== 'strikes') return "Today's Challenge";
  return TITLES[results.reason] ?? TITLES.completed;
}

function GameResults({ results, mode, onPlayAgain, onPlayAgainIntent, onLeaderboard, onDone }: GameResultsProps) {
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
        <h1 className="results-title">{titleOf(results, mode)}</h1>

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

          {results.daily?.rank !== undefined && (
            <>
              <div className="breakdown-divider"></div>

              <div className="breakdown-item">
                <div className="breakdown-label">Place Today</div>
                <div className="breakdown-value">{results.daily.rank}</div>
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

        {results.daily && (
          <section className="results-share" aria-label="Share your result">
            <ShareResult text={results.daily.shareText} />
          </section>
        )}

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
                  {missed.questionType === QUESTION_TYPE_ANTONYM ? (
                    <span className="missed-chosen">
                      its opposite is <strong>{missed.answerWord}</strong>
                      {missed.chosenWord && <>; you chose <strong>{missed.chosenWord}</strong></>}
                    </span>
                  ) : missed.questionType === QUESTION_TYPE_NOT_MEANING ? (
                    <span className="missed-chosen">
                      not one of its meanings: “{missed.answerDefinition}”, which is <strong>{missed.answerWord}</strong>
                      {missed.chosenDefinition && <>; you chose “{missed.chosenDefinition}”, which it does mean</>}
                    </span>
                  ) : missed.questionType === QUESTION_TYPE_WORD ? (
                    missed.chosenWord && (
                      <span className="missed-chosen">
                        you chose <strong>{missed.chosenWord}</strong>
                        {missed.chosenDefinition && <>, which is “{missed.chosenDefinition}”</>}
                      </span>
                    )
                  ) : missed.chosenDefinition && (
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

        {onPlayAgain && (
          <button
            className="play-again-button"
            onClick={onPlayAgain}
            onPointerEnter={onPlayAgainIntent}
            onPointerDown={onPlayAgainIntent}
            onFocus={onPlayAgainIntent}
          >
            Play Again
          </button>
        )}

        {onLeaderboard && (
          <button className="play-again-button" onClick={onLeaderboard}>
            Today's Leaderboard
          </button>
        )}

        <button className="text-button results-done" onClick={onDone}>
          back to the start
        </button>
      </div>
    </div>
  );
}

export default GameResults;

import { useState, useEffect, useCallback } from 'react';
import { getGameHistory } from '../services/api';
import type { GameHistoryEntry, WordHistoryEntry } from '../types/index';
import './GameHistory.css';
import PageHeader from './PageHeader';
import { useAuth } from '../hooks/useAuth';
import { QUESTION_TYPE_WORD, QUESTION_TYPE_NOT_MEANING, QUESTION_TYPE_ANTONYM, questionTypeName } from '../game/questionTypes';

const GAMES_PER_PAGE = 10;

const DIFFICULTY_NAMES: Record<string, string> = {
  easy: 'easy',
  less_easy: 'less easy',
  medium: 'medium',
  hard: 'hard',
  hardest: 'hardest',
  adaptive: 'adaptive',
};

const STRATEGY_NAMES: Record<string, string> = {
  difficulty_matched: 'difficulty matched',
  random: 'random',
  unknown: 'unknown',
};

function formatDay(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(date: Date | string): string {
  return new Date(date).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}

function formatDuration(timeLimit: number, timeRemaining: number): string {
  const timeUsed = Math.max(0, timeLimit - timeRemaining);
  const minutes = Math.floor(timeUsed / 60);
  const seconds = timeUsed % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** What kind of game it was: "medium" for an endless run, "sprint, medium", "daily challenge". */
function describeGame(game: GameHistoryEntry): string {
  if (game.mode === 'daily') return 'daily challenge';
  if (game.mode === 'placement') return 'placement';
  if (game.mode === 'pack') return 'themed run';
  const difficulty = DIFFICULTY_NAMES[game.difficulty] ?? game.difficulty.replace('_', ' ');
  return game.mode === 'sprint' ? `sprint, ${difficulty}` : difficulty;
}

/** What to call it in a sentence. */
function nounFor(game: GameHistoryEntry): string {
  if (game.mode === 'daily') return 'daily challenge';
  if (game.mode === 'placement') return 'placement';
  if (game.mode === 'pack') return 'themed run';
  return game.mode === 'sprint' ? 'sprint' : 'run';
}

/** How the game ended, in words. */
function describeEnding(game: GameHistoryEntry): string {
  if (game.failReason === 'strikes') return 'three strikes';
  if (game.failReason === 'timeout') return 'out of time';
  if (game.failReason === 'quit') return 'ended by the player';
  if (game.gameStatus === 'completed') return 'completed';
  return game.gameStatus;
}

function GameHistory() {
  const userId = useAuth().user?.id;
  const [games, setGames] = useState<GameHistoryEntry[]>([]);
  const [expandedGameId, setExpandedGameId] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchHistory = useCallback(async (page: number) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await getGameHistory(page, GAMES_PER_PAGE);
      setGames(response.games);
      setCurrentPage(response.pagination.page);
      setTotalPages(response.pagination.totalPages);
      setExpandedGameId(null);
    } catch (err) {
      console.error('Failed to fetch game history:', err);
      setError("Couldn't load your game history. Check your connection and try again.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Fetch game history when component mounts
  useEffect(() => {
    if (userId) {
      void fetchHistory(1);
    }
  }, [userId, fetchHistory]);

  const renderWord = (word: WordHistoryEntry, index: number) => (
    <li key={word.historyId} className="history-word">
      <span className="history-word-number" aria-hidden="true">{index + 1}</span>
      <div className="history-word-body">
        <span className={word.isCorrect ? 'mark-right' : 'mark-wrong'}>
          <span aria-hidden="true">{word.isCorrect ? '✓' : '✗'}</span>
          <span className="visually-hidden">{word.isCorrect ? 'Right: ' : 'Wrong: '}</span>
        </span>
        {/* The word the question was about: the right answer itself, except for "opposite" and "not a meaning" */}
        <span className="entry-word entry-word-sub">{(word.subject ?? word.correctWord).word}</span>
        <span className="entry-meta history-word-meta">
          [{[
            questionTypeName(word.questionType)?.toUpperCase(),
            word.correctWord.difficultyBand ? `BAND ${word.correctWord.difficultyBand}` : null,
            (STRATEGY_NAMES[word.selectionStrategy] ?? word.selectionStrategy).toUpperCase(),
          ].filter(Boolean).join(' · ')}]
        </span>
        <span className="entry-def">: {(word.subject ?? word.correctWord).definition}</span>

        {word.questionType === QUESTION_TYPE_ANTONYM ? (
          <span className="entry-note">
            its opposite is <strong>{word.correctWord.word}</strong>
            {word.userSelection && !word.isCorrect && <>; you chose <strong>{word.userSelection.word}</strong></>}
          </span>
        ) : word.questionType === QUESTION_TYPE_NOT_MEANING ? (
          <span className="entry-note">
            not one of its meanings: “{word.correctWord.definition}”, which is <strong>{word.correctWord.word}</strong>
            {word.userSelection && !word.isCorrect && <>; you chose “{word.userSelection.definition}”, which it does mean</>}
          </span>
        ) : word.questionType === QUESTION_TYPE_WORD ? (
          word.userSelection && !word.isCorrect && (
            <span className="entry-note">
              you chose <strong>{word.userSelection.word}</strong>, which is “{word.userSelection.definition}”
            </span>
          )
        ) : word.userSelection && !word.isCorrect && (
          <span className="entry-note">
            you chose “{word.userSelection.definition}”, which is <strong>{word.userSelection.word}</strong>
          </span>
        )}

        {word.wrongDefinitions.length > 0 && word.questionType !== QUESTION_TYPE_NOT_MEANING && (
          <span className="entry-note history-also-offered">
            also offered:{' '}
            {word.wrongDefinitions.map((wrong, wrongIndex) => (
              <span key={wrongIndex}>
                {wrongIndex > 0 && '; '}
                <strong>{wrong.word}</strong> ({wrong.definition})
              </span>
            ))}
          </span>
        )}
      </div>
    </li>
  );

  return (
    <div className="page">
      <PageHeader title="game his·to·ry" />

      <main className="page-main">
        {isLoading && <p className="page-empty">loading your games…</p>}

        {error && (
          <div role="alert">
            <p className="page-status is-error">{error}</p>
            <div className="button-row">
              <button className="text-button is-primary" onClick={() => fetchHistory(currentPage)}>try again</button>
            </div>
          </div>
        )}

        {!isLoading && !error && games.length === 0 && (
          <p className="page-empty">No games yet. Play a run and it will be entered here.</p>
        )}

        {!isLoading && !error && games.map((game) => {
          const isExpanded = expandedGameId === game.gameId;
          const detailsId = `game-${game.gameId}-words`;

          return (
            <article key={game.gameId} className="entry">
              <button
                className="history-game"
                onClick={() => setExpandedGameId(isExpanded ? null : game.gameId)}
                aria-expanded={isExpanded}
                aria-controls={detailsId}
              >
                <span className="entry-head">
                  <span className="entry-word">{formatDay(game.createdAt)}</span>
                  <span className="entry-ipa">{formatTime(game.createdAt)}</span>
                  <span className="entry-pos">{describeGame(game)}</span>
                </span>
                <span className="entry-meta">
                  [{[
                    `ENDED - ${describeEnding(game)}`,
                    `WORDS - ${game.correctWords} of ${game.wordsCompleted} right`,
                    `ACCURACY - ${game.accuracy.toFixed(1)}%`,
                    // Only games played against a clock recorded how much of it was left
                    game.mode === 'sprint' || game.mode === 'daily'
                      ? `TIME - ${formatDuration(game.timeLimit, game.timeRemaining)} of ${formatDuration(game.timeLimit, 0)}`
                      : game.timerEnabled && game.timeRemaining > 0 ? `TIME - ${formatDuration(game.timeLimit, game.timeRemaining)}` : null,
                  ].filter(Boolean).join('; ')}]
                </span>
                <span className="entry-def">
                  : a {nounFor(game)} that scored <strong>{game.finalScore}</strong> {game.finalScore === 1 ? 'point' : 'points'}
                </span>
                <span className="history-toggle">{isExpanded ? 'hide the words ▴' : 'show the words ▾'}</span>
              </button>

              {isExpanded && (
                <ol className="history-words" id={detailsId}>
                  {game.words.map(renderWord)}
                </ol>
              )}
            </article>
          );
        })}

        {!isLoading && !error && totalPages > 1 && (
          <nav className="pager" aria-label="Pages of games">
            <button
              className="text-button"
              onClick={() => fetchHistory(currentPage - 1)}
              disabled={currentPage === 1}
            >
              ← previous
            </button>
            <span>page {currentPage} of {totalPages}</span>
            <button
              className="text-button"
              onClick={() => fetchHistory(currentPage + 1)}
              disabled={currentPage === totalPages}
            >
              next →
            </button>
          </nav>
        )}
      </main>
    </div>
  );
}

export default GameHistory;

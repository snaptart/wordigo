import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from './PageHeader';
import { useAuth } from '../hooks/useAuth';
import { getBoard, getRanks } from '../services/api';
import { standingOn } from '../hooks/useRanks';
import { track } from '../services/analytics';
import type { BoardPage, Rank } from '../types/index';
import './Daily.css';
import './Lexicon.css';

type Board = 'weekly' | 'all-time';

const BOARDS: Array<{ value: Board; label: string }> = [
  { value: 'weekly', label: 'this week' },
  { value: 'all-time', label: 'all time' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function longDay(day: string): string {
  const [, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[month - 1]}`;
}

const format = (value: number) => value.toLocaleString('en-US');

/**
 * /leaderboards - this week's points and points in all. Only players with an
 * account are on them; anyone can look. (The daily challenge has its own.)
 */
const Leaderboards: React.FC = () => {
  const { isGuest } = useAuth();

  const [board, setBoard] = useState<Board>('weekly');
  const [page, setPage] = useState<BoardPage | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [ranks, setRanks] = useState<Rank[]>([]);

  useEffect(() => {
    track('page', 'leaderboards');
    void getRanks().then(setRanks);
  }, []);

  useEffect(() => {
    let cancelled = false;

    getBoard(board)
      .then(loaded => {
        if (cancelled) return;
        setPage(loaded);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [board]);

  const current = page?.board === board ? page : null;

  return (
    <div className="page">
      <PageHeader title="lead·er·boards" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">lead·er·board</span>
            <span className="entry-ipa">/ˈlidɚˌbɔɹd/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: who has the most points, this week and in all</span>
          <span className="entry-note">
            Every game with an account counts, except placement and review, which are practice.
            The week runs Monday to Sunday by UTC. The daily challenge has{' '}
            <Link to="/daily">a board of its own</Link>.
          </span>
          {isGuest && (
            <span className="entry-note">
              Guest scores are not on the boards. <Link to="/signup">Sign up</Link> or{' '}
              <Link to="/login" state={{ from: '/leaderboards' }}>log in</Link> to take a place.
            </span>
          )}

          <div className="lexicon-filters" role="group" aria-label="Which leaderboard">
            {BOARDS.map(option => (
              <button
                key={option.value}
                className={`text-button ${board === option.value ? 'is-primary' : ''}`}
                aria-pressed={board === option.value}
                onClick={() => setBoard(option.value)}
              >
                {board === option.value ? '✓ ' : ''}{option.label}
              </button>
            ))}
          </div>
        </section>

        <section className="entry" aria-live="polite">
          {loadFailed ? (
            <p className="page-status is-error" role="alert">Couldn't load the leaderboard. Check your connection and try again.</p>
          ) : !current ? (
            <p className="page-status" role="status">loading…</p>
          ) : current.entries.length === 0 ? (
            <p className="page-empty">
              {board === 'weekly' ? 'Nobody has scored yet this week.' : 'Nobody has any points yet.'}
            </p>
          ) : (
            <>
              {current.weekStart && <span className="entry-meta">[WEEK OF {longDay(current.weekStart).toUpperCase()}]</span>}
              <table className="leaderboard">
                <thead>
                  <tr>
                    <th scope="col" className="leaderboard-rank">place</th>
                    <th scope="col">player</th>
                    <th scope="col" className="leaderboard-number">points</th>
                  </tr>
                </thead>
                <tbody>
                  {current.entries.map(entry => (
                    <tr key={entry.rank} className={entry.isYou ? 'is-you' : undefined}>
                      <td className="leaderboard-rank">{entry.rank}</td>
                      <td className="leaderboard-player">
                        {entry.username}
                        {entry.isYou && <span className="leaderboard-you"> (you)</span>}
                        {/* The rank goes by all-time points, so it is only shown where those are what is listed */}
                        {board === 'all-time' && standingOn(ranks, entry.points) && (
                          <span className="leaderboard-you">, {standingOn(ranks, entry.points)!.rank.name}</span>
                        )}
                      </td>
                      <td className="leaderboard-number">{format(entry.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {current.you && !current.entries.some(entry => entry.isYou) && (
                <span className="entry-note">You are in place {current.you.rank} with {format(current.you.points)} points.</span>
              )}
              {current.players > current.entries.length && (
                <span className="entry-note">The top {current.entries.length} of {format(current.players)} players.</span>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
};

export default Leaderboards;

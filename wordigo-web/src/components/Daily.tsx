import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PageHeader from './PageHeader';
import ShareResult from './ShareResult';
import { useAuth } from '../hooks/useAuth';
import { useCountdown, formatWait } from '../hooks/useCountdown';
import { getDailyStatus, getDailyLeaderboard, errorMessage } from '../services/api';
import type { DailyStatus, Leaderboard } from '../types/index';
import './Daily.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Today and the six days before it, newest first, as day keys. */
function earlierDays(today: string): string[] {
  const start = new Date(`${today}T00:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, back) => new Date(start - back * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
}

/** "29 December 2026" for "2026-12-29". */
function formatDay(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/**
 * /daily - the daily challenge: today's game (one attempt), the player's
 * result once they have played, and the day's leaderboard.
 */
const Daily: React.FC = () => {
  const navigate = useNavigate();
  const { isGuest } = useAuth();

  const [status, setStatus] = useState<DailyStatus | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // When the next challenge starts, on this device's clock
  const [nextAt, setNextAt] = useState<number | null>(null);
  // Bumped to load again: by "try again", and when the day turns over
  const [loadCount, setLoadCount] = useState(0);
  // Which day's leaderboard is on show: today's, or an earlier day's (null is today)
  const [boardDay, setBoardDay] = useState<string | null>(null);
  const [boardNote, setBoardNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    getDailyStatus()
      .then(loaded => {
        if (cancelled) return;
        setStatus(loaded);
        setLoadFailed(false);
        setNextAt(Date.now() + loaded.secondsUntilNext * 1000);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [loadCount]);

  // The leaderboard is extra: the page works without it
  useEffect(() => {
    let cancelled = false;

    getDailyLeaderboard(boardDay ?? undefined)
      .then(loaded => {
        if (cancelled) return;
        setBoard(loaded);
        setBoardNote(null);
      })
      .catch(err => {
        // An earlier day's board can be part of the subscription
        if (!cancelled) setBoardNote(errorMessage(err, "That day's leaderboard couldn't be loaded just now."));
      });

    return () => {
      cancelled = true;
    };
  }, [loadCount, boardDay]);

  // At midnight UTC there is a new challenge: load it
  const secondsUntilNext = useCountdown(nextAt, () => setLoadCount(count => count + 1), 1000);

  const result = status?.result;

  return (
    <div className="page">
      <PageHeader title="dai·ly chal·lenge" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">dai·ly chal·lenge</span>
            <span className="entry-ipa">/ˈdeɪli ˈtʃælɪndʒ/</span>
            <span className="entry-pos">noun phrase</span>
          </h2>
          {status && <span className="entry-meta">[{formatDay(status.date)}]</span>}
          <span className="entry-def">
            : one two-minute game a day, with the same words in the same order for everyone
          </span>
          <span className="entry-note">
            The words start easy and get harder. Three strikes end it early, there are no hints,
            and you get one go. Your Word Categories and difficulty are set aside for it, so
            everybody plays the same game.
          </span>

          {loadFailed && !status ? (
            <>
              <p className="page-status is-error" role="alert">
                Couldn't load today's challenge. Check your connection and try again.
              </p>
              <div className="button-row">
                <button className="text-button is-primary" onClick={() => setLoadCount(count => count + 1)}>
                  try again
                </button>
              </div>
            </>
          ) : !status ? (
            <p className="page-status" role="status">loading today's challenge…</p>
          ) : status.state === 'none' ? (
            <>
              <div className="button-row">
                <button className="text-button is-primary" onClick={() => navigate('/play/daily')}>
                  play today's challenge →
                </button>
              </div>
              <span className="entry-note">The clock starts as soon as you press it.</span>
            </>
          ) : status.state === 'playing' ? (
            <div className="button-row">
              <button className="text-button is-primary" onClick={() => navigate('/play/daily')}>
                your game is running: carry on →
              </button>
            </div>
          ) : null}

          {status && isGuest && status.state !== 'done' && (
            <span className="entry-note">
              You can play as a guest. To put your score on the leaderboard,{' '}
              <Link to="/login" state={{ from: '/daily' }}>log in</Link> or{' '}
              <Link to="/signup" state={{ from: '/daily' }}>sign up</Link> first.
            </span>
          )}
        </section>

        {status?.state === 'done' && result && (
          <section className="entry" aria-labelledby="daily-result">
            <h2 className="entry-head" id="daily-result">
              <span className="entry-word entry-word-sub">your result</span>
            </h2>
            <span className="entry-def">
              : {result.score} points, {result.correctWords} of {result.wordsCompleted} right
              {result.bestStreak > 1 && <>, best streak {result.bestStreak}</>}
              {result.rank !== undefined && <>; place {result.rank} of {Math.max(status.players, result.rank)}</>}
            </span>

            <ShareResult text={result.shareText} />

            {isGuest && (
              <span className="entry-note">
                Guest scores are not on the leaderboard. <Link to="/signup">Sign up</Link> to be on tomorrow's.
              </span>
            )}
          </section>
        )}

        <section className="entry" aria-labelledby="daily-board">
          <h2 className="entry-head" id="daily-board">
            <span className="entry-word entry-word-sub">lead·er·board</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: {boardDay ? `the scores of ${formatDay(boardDay)}` : "today's scores"}, best first</span>

          {status && (
            <div className="daily-days" role="group" aria-label="Which day's leaderboard">
              {earlierDays(status.date).map((day, index) => {
                const selected = (boardDay ?? status.date) === day;
                return (
                  <button
                    key={day}
                    className={`text-button ${selected ? 'is-primary' : ''}`}
                    aria-pressed={selected}
                    onClick={() => setBoardDay(index === 0 ? null : day)}
                  >
                    {index === 0 ? 'today' : formatDay(day).replace(/ \d{4}$/, '')}
                  </button>
                );
              })}
            </div>
          )}
          {boardNote && <p className="page-status is-error" role="alert">{boardNote}</p>}

          {!board ? (
            <span className="entry-note">{loadFailed ? "The leaderboard couldn't be loaded just now." : 'loading…'}</span>
          ) : board.entries.length === 0 ? (
            <span className="entry-note">{boardDay ? 'Nobody with an account played that day.' : "Nobody has finished today's challenge yet."}</span>
          ) : (
            <>
              <table className="leaderboard">
                <thead>
                  <tr>
                    <th scope="col" className="leaderboard-rank">place</th>
                    <th scope="col">player</th>
                    <th scope="col" className="leaderboard-number">right</th>
                    <th scope="col" className="leaderboard-number">points</th>
                  </tr>
                </thead>
                <tbody>
                  {board.entries.map(entry => (
                    <tr key={entry.rank} className={entry.isYou ? 'is-you' : undefined}>
                      <td className="leaderboard-rank">{entry.rank}</td>
                      <td className="leaderboard-player">
                        {entry.username}
                        {entry.isYou && <span className="leaderboard-you"> (you)</span>}
                      </td>
                      <td className="leaderboard-number">{entry.correctWords}/{entry.wordsCompleted}</td>
                      <td className="leaderboard-number">{entry.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {board.you && !board.entries.some(entry => entry.isYou) && (
                <span className="entry-note">You are in place {board.you.rank} with {board.you.score} points.</span>
              )}
              {board.players > board.entries.length && (
                <span className="entry-note">The top {board.entries.length} of {board.players} players.</span>
              )}
            </>
          )}
        </section>

        {secondsUntilNext !== null && (
          <section className="entry">
            <span className="entry-note" role="status">
              The next challenge starts in {formatWait(secondsUntilNext)}, at midnight UTC.
            </span>
          </section>
        )}
      </main>
    </div>
  );
};

export default Daily;

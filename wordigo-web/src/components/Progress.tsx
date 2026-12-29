import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from './PageHeader';
import { useAuth } from '../hooks/useAuth';
import { getProgress } from '../services/api';
import { deviceProgress } from '../services/progress';
import { track } from '../services/analytics';
import type { Progress as ProgressData } from '../types/index';
import './Progress.css';

const MODE_NAMES: Record<string, string> = {
  endless: 'endless run',
  sprint: 'sprint',
  daily: 'daily challenge',
  pack: 'themed run',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "29 Dec" for "2026-12-29". */
function shortDay(day: string): string {
  const [, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[month - 1]}`;
}

const format = (value: number) => value.toLocaleString('en-US');
const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

/**
 * /progress - personal bests and the streak calendar. An account's come from
 * the server's record of its games; a guest's are kept on this device.
 */
const Progress: React.FC = () => {
  const { user, isGuest } = useAuth();
  const userId = user?.id;

  const [progress, setProgress] = useState<ProgressData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    track('page', 'progress');
  }, []);

  useEffect(() => {
    let cancelled = false;

    (userId ? getProgress() : Promise.resolve(deviceProgress()))
      .then(loaded => {
        if (!cancelled) setProgress(loaded);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <div className="page">
      <PageHeader title="prog·ress" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">prog·ress</span>
            <span className="entry-ipa">/ˈprɑɡrɛs/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: your best scores, and the days you played</span>
          {isGuest && (
            <span className="entry-note">
              As a guest your progress is kept on this device.{' '}
              <Link to="/signup">Sign up</Link> to keep it with an account and take a place on the leaderboards.
            </span>
          )}
        </section>

        {loadFailed ? (
          <p className="page-status is-error" role="alert">Couldn't load your progress. Check your connection and try again.</p>
        ) : !progress ? (
          <p className="page-status" role="status">loading your progress…</p>
        ) : (
          <>
            <section className="entry" aria-labelledby="progress-bests">
              <h2 className="entry-head" id="progress-bests">
                <span className="entry-word entry-word-sub">per·son·al bests</span>
                <span className="entry-pos">plural noun</span>
              </h2>
              {progress.bests.length === 0 ? (
                <span className="entry-note">None yet. Finish a game with points and it is entered here.</span>
              ) : (
                <ul className="progress-bests">
                  {progress.bests.map(best => (
                    <li key={best.mode}>
                      <span className="progress-best-mode">{MODE_NAMES[best.mode] ?? best.mode}</span>
                      <span className="entry-def">: <strong>{format(best.score)}</strong> points, on {shortDay(best.on)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <span className="entry-meta">
                [GAMES - {format(progress.gamesPlayed)}; LONGEST STREAK OF RIGHT ANSWERS - {progress.bestStreak}]
              </span>
            </section>

            <section className="entry" aria-labelledby="progress-calendar">
              <h2 className="entry-head" id="progress-calendar">
                <span className="entry-word entry-word-sub">days played</span>
                <span className="entry-pos">plural noun</span>
              </h2>
              <span className="entry-def">
                : {progress.days.current > 0
                  ? <><strong>{days(progress.days.current)}</strong> in a row</>
                  : 'no run of days at the moment'}
                {progress.days.longest > progress.days.current && <>; the longest was {days(progress.days.longest)}</>}
              </span>
              <span className="entry-note">
                The last twelve weeks, a column a week, Monday at the top. A filled square is a day with a
                game. Days turn over at midnight UTC, like the daily challenge.
              </span>

              <ol className="progress-calendar" aria-label="Days played in the last twelve weeks">
                {progress.calendar.map(cell => (
                  <li
                    key={cell.day}
                    className={`progress-day ${cell.played ? 'is-played' : ''} ${cell.day === progress.today ? 'is-today' : ''}`}
                    title={`${shortDay(cell.day)}: ${cell.played ? 'played' : 'no game'}`}
                  >
                    <span className="visually-hidden">{shortDay(cell.day)}: {cell.played ? 'played' : 'no game'}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section className="entry">
              <div className="button-row">
                <Link className="text-button" to="/leaderboards">leaderboards →</Link>
                <Link className="text-button" to="/lexicon">your lexicon →</Link>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};

export default Progress;

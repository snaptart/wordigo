/**
 * A guest's progress, kept on their device: best scores, the longest streak
 * of right answers, and the days they played. (An account's is worked out by
 * the server from its own record of the games.)
 *
 * It has the same shape as the server's, so the progress page shows either.
 */

import type { CompleteGameResponse, Progress } from '../types/index';

const PROGRESS_KEY = 'wordigo_progress';

/** The kinds of game that count. Placement and review are practice. */
const COUNTED_MODES = ['endless', 'sprint', 'daily', 'pack'];

/** Weeks shown on the streak calendar. */
const CALENDAR_WEEKS = 12;

const DAY_MS = 24 * 60 * 60 * 1000;

interface StoredProgress {
  bests: Record<string, { score: number; on: string }>;
  bestStreak: number;
  games: number;
  /** Days with a game, as UTC dates */
  days: string[];
}

const EMPTY: StoredProgress = { bests: {}, bestStreak: 0, games: 0, days: [] };

function read(): StoredProgress {
  try {
    const stored = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return { ...EMPTY };
    return {
      bests: stored.bests && typeof stored.bests === 'object' ? stored.bests : {},
      bestStreak: Number(stored.bestStreak) || 0,
      games: Number(stored.games) || 0,
      days: Array.isArray(stored.days) ? stored.days.filter((day: unknown) => typeof day === 'string') : [],
    };
  } catch {
    return { ...EMPTY };
  }
}

/** Today, by UTC (the day the daily challenge and the leaderboards go by). */
const todayKey = (): string => new Date().toISOString().slice(0, 10);

const dayNumber = (key: string): number => Math.round(new Date(`${key}T00:00:00Z`).getTime() / DAY_MS);

/** The guest's best score in a kind of game so far (0 if none). */
export function deviceBest(mode: string): number {
  return read().bests[mode]?.score ?? 0;
}

/**
 * Note a finished game. Returns whether it was the guest's best yet in that
 * kind of game (their first counts only if it scored).
 */
export function recordGame(mode: string, results: CompleteGameResponse): { isBest: boolean } {
  const progress = read();
  const today = todayKey();

  if (results.wordsCompleted > 0 && !progress.days.includes(today)) {
    progress.days = [...progress.days, today].slice(-400);
  }

  let isBest = false;
  if (COUNTED_MODES.includes(mode)) {
    progress.games += 1;
    progress.bestStreak = Math.max(progress.bestStreak, results.bestStreak ?? 0);

    const best = progress.bests[mode]?.score ?? 0;
    if (results.finalScore > best) {
      progress.bests[mode] = { score: results.finalScore, on: today };
      isBest = true;
    }
  }

  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Storage is full or blocked: the progress simply is not kept
  }

  return { isBest };
}

/** The guest's progress, in the shape the server sends for an account. */
export function deviceProgress(): Progress {
  const stored = read();
  const today = todayKey();
  const played = new Set(stored.days);

  // Days in a row: the longest run there has been, and the one still standing
  const numbers = Array.from(played).map(dayNumber).sort((a, b) => a - b);
  let longest = numbers.length > 0 ? 1 : 0;
  let run = 1;
  for (let i = 1; i < numbers.length; i++) {
    run = numbers[i] === numbers[i - 1] + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }

  let current = 0;
  const last = numbers[numbers.length - 1];
  if (last !== undefined && (last === dayNumber(today) || last === dayNumber(today) - 1)) {
    current = 1;
    for (let i = numbers.length - 1; i > 0 && numbers[i] === numbers[i - 1] + 1; i--) current++;
  }

  // Twelve weeks, Monday first, up to today
  const todayDate = new Date(`${today}T00:00:00Z`);
  const sinceMonday = (todayDate.getUTCDay() + 6) % 7;
  const first = todayDate.getTime() - sinceMonday * DAY_MS - (CALENDAR_WEEKS - 1) * 7 * DAY_MS;
  const calendar: Progress['calendar'] = [];
  for (let time = first; time <= todayDate.getTime(); time += DAY_MS) {
    const day = new Date(time).toISOString().slice(0, 10);
    calendar.push({ day, played: played.has(day) });
  }

  return {
    bests: Object.entries(stored.bests).map(([mode, best]) => ({ mode, score: best.score, on: best.on })),
    bestStreak: stored.bestStreak,
    gamesPlayed: stored.games,
    days: { current, longest },
    calendar,
    today,
  };
}

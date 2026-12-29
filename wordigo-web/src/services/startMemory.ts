/**
 * What the start screen last knew, kept on this device.
 *
 * The start screen asks the server four things: whether a run is open, how
 * today's challenge stands, whether a sprint is running, and which themed
 * runs there are. The answers arrive one by one, and each used to push the
 * page about as it landed. With the last answers kept here the screen is
 * drawn in its final shape at once; the fresh answers then replace them in
 * place, and almost always say the same thing.
 *
 * The game keeps this up to date as it is played (a word answered, a run
 * ended), so coming back to the start screen does not show old news either.
 *
 * Nothing here decides anything: the server is asked every time, and what it
 * says is what counts. Kept per player, so two people sharing a browser do
 * not see each other's.
 */

import type { DailyStatus, PackSummary } from '../types/index';

/** An endless run with at least one word answered. */
export interface OpenRunNote {
  wordsCompleted: number;
  sessionScore: number;
}

/** Where the player stands with one day's challenge. */
export interface DailyNote {
  /** The UTC day it is about: "2026-12-28" */
  date: string;
  state: DailyStatus['state'];
  score: number;
}

interface Stored {
  openRun?: OpenRunNote | null;
  daily?: DailyNote | null;
  /** When the open sprint's clock runs out, on this device's clock (milliseconds) */
  sprintEndsAt?: number | null;
  packs?: PackSummary[];
}

/** What the start screen can show before the server has answered. */
export interface StartMemory {
  openRun: OpenRunNote | null;
  /** Today's challenge, if this device knows how it stands; null if not */
  daily: DailyNote | null;
  sprintRunning: boolean;
  packs: PackSummary[];
}

const KEY = 'wordigo_start_';

function keyFor(userId?: number): string {
  return KEY + (userId ?? 'guest');
}

function read(userId?: number): Stored {
  try {
    const stored = JSON.parse(localStorage.getItem(keyFor(userId)) ?? 'null');
    return stored && typeof stored === 'object' ? (stored as Stored) : {};
  } catch {
    return {};
  }
}

function update(userId: number | undefined, changes: Stored): void {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify({ ...read(userId), ...changes }));
  } catch {
    // Not being able to remember this is harmless: the screen fills in as the server answers
  }
}

/** Today, by UTC, as the daily challenge counts days. */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

/** What is known without asking the server. Only what can still be true: today's challenge, a sprint with time left. */
export function recallStart(userId?: number): StartMemory {
  const stored = read(userId);

  const run = stored.openRun;
  const openRun = run && Number.isFinite(run.wordsCompleted) && Number.isFinite(run.sessionScore) && run.wordsCompleted > 0
    ? { wordsCompleted: run.wordsCompleted, sessionScore: run.sessionScore }
    : null;

  // A challenge in progress lasts two minutes: too brief to trust later
  const day = stored.daily;
  const daily = day && day.date === utcToday() && (day.state === 'none' || day.state === 'done')
    ? { date: day.date, state: day.state, score: Number(day.score) || 0 }
    : null;

  return {
    openRun,
    daily,
    sprintRunning: typeof stored.sprintEndsAt === 'number' && stored.sprintEndsAt > Date.now(),
    packs: Array.isArray(stored.packs) ? stored.packs : [],
  };
}

/** The endless run that can be carried on, or null when there is none. */
export function rememberOpenRun(userId: number | undefined, run: OpenRunNote | null): void {
  update(userId, { openRun: run });
}

/** How a day's challenge stands. */
export function rememberDaily(userId: number | undefined, daily: DailyNote): void {
  update(userId, { daily });
}

/** When the open sprint's clock runs out (this device's clock), or null when no sprint is open. */
export function rememberSprint(userId: number | undefined, endsAt: number | null): void {
  update(userId, { sprintEndsAt: endsAt });
}

export function rememberPacks(userId: number | undefined, packs: PackSummary[]): void {
  update(userId, { packs });
}

/**
 * How many of a themed run's words an account now knows, as the results of a
 * run of it have just said: so its card is right the moment the start screen
 * is next drawn. (A guest's card is counted from the lexicon on the device.)
 */
export function rememberPackKnown(userId: number | undefined, key: string, known: number): void {
  const packs = read(userId).packs;
  if (!Array.isArray(packs)) return;
  update(userId, { packs: packs.map(pack => (pack.key === key ? { ...pack, known } : pack)) });
}

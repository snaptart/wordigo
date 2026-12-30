/**
 * Analytics Service
 *
 * First-party usage counts: how often each thing happens, per day. There is
 * no third-party script and nothing about a person is kept. An event is a
 * name from a fixed list plus, for some, one detail from a fixed list ("a
 * game was started", detail "sprint"). Each arrives as a count to add to
 * that day's row; no account, session, address or device is recorded, so a
 * count cannot be traced back to anyone.
 *
 * Anything not on the list is dropped, so the table cannot be made to hold
 * free text.
 */

import prisma from '../utils/prisma';

const GAME_MODES = ['endless', 'sprint', 'daily', 'placement', 'pack', 'review'];

/** Every event that is counted, with the details it may carry (null: none). */
export const EVENTS: Record<string, string[] | null> = {
  // The app was opened
  app_open: ['guest', 'account'],
  // A game was started, and how one ended
  game_start: GAME_MODES,
  game_end: GAME_MODES,
  game_end_reason: ['strikes', 'timeout', 'quit', 'completed'],
  // The offer of placement, and what came of it
  placement: ['offered', 'done', 'skipped'],
  // A risk word: taken or passed
  risk: ['taken', 'passed'],
  // The sign-up prompt after a good run as a guest
  signup_prompt: ['shown', 'followed'],
  // Something was copied or shared
  share: ['daily', 'vocabulary'],
  // The app was installed, or the reminder switched on or off
  install: ['offered', 'accepted'],
  reminder: ['on', 'off'],
  // Pages worth knowing the use of
  page: ['lexicon', 'progress', 'leaderboards', 'daily', 'sprint', 'themes', 'help', 'about', 'settings', 'lookup', 'history', 'profile'],
};

/** An event as it will be stored, or null if it is not one that is counted. */
export function cleanEvent(event: unknown, detail: unknown): { event: string; detail: string } | null {
  if (typeof event !== 'string' || !Object.prototype.hasOwnProperty.call(EVENTS, event)) return null;

  const allowed = EVENTS[event];
  if (allowed === null) return { event, detail: '' };
  if (typeof detail !== 'string' || !allowed.includes(detail)) return null;
  return { event, detail };
}

/** Add one to today's count for an event. Returns false if the event is not one that is counted. */
export async function recordEvent(event: unknown, detail: unknown, now: Date = new Date()): Promise<boolean> {
  const clean = cleanEvent(event, detail);
  if (!clean) return false;

  await prisma.$executeRawUnsafe(
    `INSERT INTO analytics_events (day, event, detail, count)
     VALUES ($1::date, $2, $3, 1)
     ON CONFLICT (day, event, detail) DO UPDATE SET count = analytics_events.count + 1`,
    now.toISOString().slice(0, 10), clean.event, clean.detail
  );
  return true;
}

export interface EventCount {
  day: string;
  event: string;
  detail: string;
  count: number;
}

/** The counts for the last `days` days, newest first. For the owner's summary script. */
export async function getEventCounts(days: number = 14): Promise<EventCount[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{ day: Date; event: string; detail: string; count: number }>>(
    `SELECT day, event, detail, count
       FROM analytics_events
      WHERE day >= (now() AT TIME ZONE 'UTC')::date - $1::int
      ORDER BY day DESC, event, detail`,
    days
  );

  return rows.map(row => ({ day: row.day.toISOString().slice(0, 10), event: row.event, detail: row.detail, count: row.count }));
}

/**
 * What each event is called on the admin's usage page, in the order shown.
 * Every event in EVENTS is here (a unit test says so).
 */
export const EVENT_TITLES: Array<{ event: string; title: string }> = [
  { event: 'app_open', title: 'opens' },
  { event: 'game_start', title: 'games started, by mode' },
  { event: 'game_end', title: 'games ended, by mode' },
  { event: 'game_end_reason', title: 'how games ended' },
  { event: 'placement', title: 'placement' },
  { event: 'risk', title: 'risk words' },
  { event: 'signup_prompt', title: 'the sign-up prompt' },
  { event: 'share', title: 'shares' },
  { event: 'install', title: 'installs' },
  { event: 'reminder', title: 'reminders' },
  { event: 'page', title: 'pages' },
];

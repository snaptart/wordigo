/**
 * Admin Usage Service
 *
 * What players did, day by day, for the admin's usage page. Two sources:
 *
 *   the usage counts   analytics_events: how often each thing happened, per
 *                      day, with nothing about who (services/analyticsService).
 *                      The same figures `npm run events:summary` prints.
 *   the game tables    games started, finished and left; new accounts;
 *                      players in the daily challenge.
 *
 * Everything here is a count per day. Nothing about any one player.
 *
 * Days are UTC, as the usage counts and the daily challenge keep them. (The
 * game tables' times are stored in UTC, so their date is the UTC day.)
 */

import prisma from '../utils/prisma';
import { EVENTS, EVENT_TITLES, getEventCounts } from './analyticsService';
import { DayCount, DayTable, Rate, columnTotal, lastDays, tableByDay, utcDay } from '../admin/byDay';

/** The periods the page offers, in days. */
export const USAGE_PERIODS = [14, 30, 90];

export function cleanPeriod(value: unknown): number {
  const days = Number(value);
  return USAGE_PERIODS.includes(days) ? days : USAGE_PERIODS[0];
}

async function part<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await work();
  } catch (error) {
    console.warn('[Admin usage] a part could not be worked out:', error instanceof Error ? error.message.split('\n').pop() : error);
    return otherwise;
  }
}

interface CountRow {
  day: Date;
  key: string;
  count: number;
}

const asCounts = (rows: CountRow[]): DayCount[] => rows.map(row => ({ day: utcDay(row.day), key: row.key, count: row.count }));

/** Counts from the game tables for the period: `sql` must give day, key and count, and take the first day as $1. */
async function counted(sql: string, firstDay: string): Promise<DayCount[]> {
  return asCounts(await prisma.$queryRawUnsafe<CountRow[]>(sql, firstDay));
}

const MODES = EVENTS.game_start as string[];

export interface Usage {
  /** How many days the figures cover, ending today (UTC) */
  days: number;
  from: string;
  to: string;
  periods: number[];
  /** From the usage counts: one table for each kind of event */
  events: DayTable[];
  /** From the game tables */
  games: DayTable[];
  rates: Rate[];
}

export async function getUsage(period: unknown, now: Date = new Date()): Promise<Usage> {
  const days = cleanPeriod(period);
  const dayList = lastDays(days, now);
  const firstDay = dayList[dayList.length - 1];

  // ---- the usage counts
  const eventCounts = await part(() => getEventCounts(days), []);
  const events = EVENT_TITLES.map(({ event, title }) => {
    const details = EVENTS[event];
    const counts = eventCounts
      .filter(row => row.event === event)
      .map(row => ({ day: row.day, key: details === null ? 'count' : row.detail, count: row.count }));
    return tableByDay(title, dayList, details ?? ['count'], counts);
  });

  // ---- the game tables
  const [byMode, byWho, byOutcome, accounts, daily] = await Promise.all([
    part(() => counted(
      `SELECT created_at::date AS day, mode AS key, count(*)::int AS count
         FROM wordigo_games WHERE created_at >= $1::date GROUP BY 1, 2`, firstDay), []),
    part(() => counted(
      `SELECT created_at::date AS day, CASE WHEN "user_ID" IS NULL THEN 'guests' ELSE 'accounts' END AS key, count(*)::int AS count
         FROM wordigo_games WHERE created_at >= $1::date GROUP BY 1, 2`, firstDay), []),
    part(() => counted(
      `SELECT created_at::date AS day, CASE WHEN "gameStatus" = 'in_progress' THEN 'not finished' ELSE 'finished' END AS key, count(*)::int AS count
         FROM wordigo_games WHERE created_at >= $1::date GROUP BY 1, 2`, firstDay), []),
    part(() => counted(
      `SELECT created_at::date AS day, 'new accounts' AS key, count(*)::int AS count
         FROM users WHERE created_at >= $1::date GROUP BY 1`, firstDay), []),
    // A player is an account, or for a guest the browser the game was played in. Counted, never listed.
    part(() => counted(
      `SELECT challenge_date AS day, CASE WHEN "user_ID" IS NULL THEN 'guests' ELSE 'accounts' END AS key,
              count(DISTINCT COALESCE("user_ID"::text, "php_session_ID"))::int AS count
         FROM wordigo_games WHERE mode = 'daily' AND challenge_date >= $1::date GROUP BY 1, 2`, firstDay), []),
  ]);

  const games = [
    tableByDay('games started, by mode', dayList, MODES, byMode),
    tableByDay('games started, by who', dayList, ['guests', 'accounts'], byWho),
    tableByDay('games finished and not', dayList, ['finished', 'not finished'], byOutcome),
    tableByDay('new accounts', dayList, ['new accounts'], accounts),
    tableByDay('players in the daily challenge', dayList, ['guests', 'accounts'], daily),
  ];

  // ---- two rates worth a line each
  const table = (event: string) => events[EVENT_TITLES.findIndex(entry => entry.event === event)];
  const rates: Rate[] = [
    {
      label: 'the sign-up prompt', of: 'shown', did: 'followed',
      whole: columnTotal(table('signup_prompt'), 'shown'), part: columnTotal(table('signup_prompt'), 'followed'),
    },
    {
      label: 'placement', of: 'offered', did: 'done',
      whole: columnTotal(table('placement'), 'offered'), part: columnTotal(table('placement'), 'done'),
    },
  ];

  return { days, from: firstDay, to: dayList[0], periods: USAGE_PERIODS, events, games, rates };
}

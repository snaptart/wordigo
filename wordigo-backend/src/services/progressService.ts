/**
 * Progress Service
 *
 * What an account has built up over time (personal bests, the days it played)
 * and the leaderboards beyond the daily one: this week's points, and points
 * in all. Only signed-in players are on a leaderboard.
 *
 * Placement and review are practice: they are left out of bests and of the
 * weekly board, as they are out of the all-time total.
 */

import prisma from '../utils/prisma';
import { dayKey, dayStreaks, weekStartKey, calendarDays, DayStreaks } from '../game/progress';

/** The kinds of game that count. */
const COUNTED_MODES = ['endless', 'sprint', 'daily', 'pack'];

/** Weeks shown on the streak calendar. */
export const CALENDAR_WEEKS = 12;

export interface Progress {
  /** The best score in each kind of game played */
  bests: Array<{ mode: string; score: number; on: string }>;
  /** The longest run of right answers in any game */
  bestStreak: number;
  gamesPlayed: number;
  /** Days in a row with at least one game */
  days: DayStreaks;
  /** The last twelve weeks, Monday first: which days had a game */
  calendar: Array<{ day: string; played: boolean }>;
  today: string;
}

/** An account's personal bests and the days it played. */
export async function getProgress(userId: number, now: Date = new Date()): Promise<Progress> {
  const [bests, totals, days] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ mode: string; score: number; on: Date }>>(
      `SELECT DISTINCT ON (mode) mode, "final_score" AS score, COALESCE("completed_at", "created_at") AS "on"
         FROM wordigo_games
        WHERE "user_ID" = $1 AND "gameStatus" IN ('completed', 'failed') AND mode = ANY($2::text[]) AND "final_score" > 0
        ORDER BY mode, "final_score" DESC, "completed_at" ASC`,
      userId, COUNTED_MODES
    ),
    prisma.$queryRawUnsafe<Array<{ games: bigint; best_streak: number | null }>>(
      `SELECT count(*) AS games, max(best_streak) AS best_streak
         FROM wordigo_games
        WHERE "user_ID" = $1 AND "gameStatus" IN ('completed', 'failed') AND mode = ANY($2::text[])`,
      userId, COUNTED_MODES
    ),
    // A day counts if a word was answered on it, in any kind of game. (The
    // times are stored as UTC, so the date part is already the UTC day.)
    prisma.$queryRawUnsafe<Array<{ day: Date }>>(
      `SELECT DISTINCT COALESCE("completed_at", "created_at")::date AS day
         FROM wordigo_games
        WHERE "user_ID" = $1 AND words_completed > 0`,
      userId
    ),
  ]);

  const today = dayKey(now);
  const played = new Set(days.map(row => dayKey(row.day)));

  return {
    bests: bests.map(row => ({ mode: row.mode, score: row.score, on: dayKey(row.on) })),
    bestStreak: totals[0]?.best_streak ?? 0,
    gamesPlayed: Number(totals[0]?.games ?? 0),
    days: dayStreaks(Array.from(played), today),
    calendar: calendarDays(today, CALENDAR_WEEKS).map(day => ({ day, played: played.has(day) })),
    today,
  };
}

export type Board = 'weekly' | 'all-time';

export function isBoard(value: unknown): value is Board {
  return value === 'weekly' || value === 'all-time';
}

export interface BoardEntry {
  rank: number;
  username: string;
  points: number;
  isYou: boolean;
}

export interface BoardPage {
  board: Board;
  /** For the weekly board: the Monday (UTC) the week began */
  weekStart?: string;
  players: number;
  entries: BoardEntry[];
  /** The caller's own place, when they are signed in and on the board */
  you?: { rank: number; points: number };
}

const BOARD_SIZE = 50;

/**
 * The players and their points for a board, as a subquery: everyone with
 * points in all, or everyone who scored in a counted game this week.
 */
function scoresSql(board: Board): string {
  return board === 'all-time'
    ? `SELECT id AS user_id, total_points_all_time AS points FROM users WHERE total_points_all_time > 0`
    : `SELECT "user_ID" AS user_id, sum("final_score")::int AS points
         FROM wordigo_games
        WHERE "user_ID" IS NOT NULL AND "gameStatus" IN ('completed', 'failed')
          AND mode = ANY($1::text[]) AND "completed_at" >= $2::timestamp
        GROUP BY "user_ID"
       HAVING sum("final_score") > 0`;
}

/** A leaderboard: the top players, how many are on it, and where the caller stands. */
export async function getBoard(board: Board, userId?: number, now: Date = new Date()): Promise<BoardPage> {
  const weekStart = weekStartKey(now);
  const params = board === 'all-time' ? [] : [COUNTED_MODES, `${weekStart}T00:00:00Z`];
  const scores = scoresSql(board);

  const [rows, counts] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ user_id: number; username: string; points: number }>>(
      `SELECT s.user_id, u.username, s.points
         FROM (${scores}) s
         JOIN users u ON u.id = s.user_id
        ORDER BY s.points DESC, u.id ASC
        LIMIT ${BOARD_SIZE}`,
      ...params
    ),
    prisma.$queryRawUnsafe<Array<{ players: bigint }>>(`SELECT count(*) AS players FROM (${scores}) s`, ...params),
  ]);

  const entries = rows.map((row, index) => ({
    rank: index + 1,
    username: row.username,
    points: row.points,
    isYou: row.user_id === userId,
  }));

  let you: BoardPage['you'];
  if (userId) {
    const mine = entries.find(entry => entry.isYou);
    if (mine) {
      you = { rank: mine.rank, points: mine.points };
    } else {
      // Below the fold: count who is ahead
      const position = await prisma.$queryRawUnsafe<Array<{ points: number; ahead: bigint }>>(
        `SELECT mine.points, (SELECT count(*) FROM (${scores}) other WHERE other.points > mine.points) AS ahead
           FROM (${scores}) mine
          WHERE mine.user_id = $${params.length + 1}`,
        ...params, userId
      );
      if (position.length > 0) you = { rank: Number(position[0].ahead) + 1, points: position[0].points };
    }
  }

  return {
    board,
    weekStart: board === 'weekly' ? weekStart : undefined,
    players: Number(counts[0]?.players ?? 0),
    entries,
    you,
  };
}

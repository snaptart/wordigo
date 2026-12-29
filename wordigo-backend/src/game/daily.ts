/**
 * The daily challenge: one two-minute game a day, with the same words in the
 * same order for everyone.
 *
 * The day runs on UTC, so it changes at the same instant everywhere. The
 * day's words are chosen on the server from the date and a secret, the first
 * time anyone asks for them that day, and then stored: nobody can work them
 * out early, and everybody who plays gets exactly the same questions.
 *
 * Pure: dates, the plan for the day, the seed, and the result a player can
 * share. Choosing and storing the words is the daily service's job.
 */

import crypto from 'crypto';

/**
 * The difficulty band of each question, in order. It climbs, so everyone
 * scores something early and the leaders are separated at the hard end. Forty
 * questions is more than two minutes allows at three seconds a word.
 */
export const DAILY_BAND_PLAN: number[] = [
  1, 1, 1, 1, 1, 1,
  2, 2, 2, 2, 2, 2, 2, 2,
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
  4, 4, 4, 4, 4, 4, 4, 4,
  5, 5, 5, 5, 5, 5, 5, 5,
];

/** Words used in the last this-many days are not used again. */
export const DAILY_NO_REPEAT_DAYS = 60;

/** The day a moment falls in, by UTC: "2026-12-28". */
export function utcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Is this a well-formed day key for a real date? */
export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && utcDateKey(date) === value;
}

/** Midnight UTC at the start of a day. */
export function dateFromKey(key: string): Date {
  return new Date(`${key}T00:00:00Z`);
}

/** Seconds until the next day starts (UTC midnight). */
export function secondsUntilNextDay(now: Date): number {
  const tomorrow = dateFromKey(utcDateKey(now)).getTime() + 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((tomorrow - now.getTime()) / 1000));
}

/**
 * The seed for a day's choices. Without the secret it cannot be worked out
 * from the date, so tomorrow's words cannot be predicted.
 */
export function dailySeed(dateKey: string, secret: string): string {
  return crypto.createHash('sha256').update(`daily:${dateKey}:${secret}`).digest('hex');
}

/** A seed as a number, for the seeded random generator. */
export function seedNumber(seed: string): number {
  return parseInt(seed.slice(0, 8), 16) >>> 0;
}

export interface DailyShare {
  dateKey: string;
  score: number;
  /** Each answer in order: true for right, false for wrong */
  sequence: boolean[];
  bestStreak: number;
  /** Where the challenge can be played */
  url: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "28 Dec 2026" for "2026-12-28". */
export function formatDateKey(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

const SQUARES_PER_ROW = 10;

/**
 * A result to paste somewhere: the score and a row of squares, green for a
 * right answer and red for a wrong one. It shows how the game went without
 * naming a single word, so it spoils nothing for someone yet to play.
 */
export function buildShareText(share: DailyShare): string {
  const right = share.sequence.filter(Boolean).length;
  const squares = share.sequence.map(correct => (correct ? '\u{1F7E9}' : '\u{1F7E5}'));

  const rows: string[] = [];
  for (let i = 0; i < squares.length; i += SQUARES_PER_ROW) {
    rows.push(squares.slice(i, i + SQUARES_PER_ROW).join(''));
  }

  const lines = [
    `de\u00B7find\u00B7able daily, ${formatDateKey(share.dateKey)}`,
    `${share.score} points \u00B7 ${right} of ${share.sequence.length} right`
      + (share.bestStreak > 1 ? ` \u00B7 best streak ${share.bestStreak}` : ''),
    ...rows,
    share.url,
  ];

  return lines.join('\n');
}

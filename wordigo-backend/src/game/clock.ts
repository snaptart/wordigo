/**
 * The game clock for timed modes (sprint and the daily challenge).
 *
 * The server keeps the time. It records when a game starts and when it must
 * end, and it refuses answers that arrive after the end. The browser shows a
 * countdown, but only for display: nothing the browser says about time is
 * believed.
 *
 * Pure. The game service reads the stored deadline and asks these functions.
 */

/** The sprint lengths a player can pick, in seconds: 1, 2 and 5 minutes. */
export const SPRINT_DURATIONS = [60, 120, 300];

/** A sprint started without a length gets this one. */
export const DEFAULT_SPRINT_DURATION = 120;

/** The daily challenge is always two minutes. */
export const DAILY_DURATION = 120;

/**
 * How long after the deadline an answer is still accepted. It covers the
 * time an answer spends on the network, so one given with a second on the
 * clock is not lost. It is the same for everyone.
 */
export const ANSWER_GRACE_MS = 1500;

/** Is this one of the sprint lengths on offer? */
export function isSprintDuration(value: unknown): value is number {
  return typeof value === 'number' && SPRINT_DURATIONS.includes(value);
}

/** When a game that starts at `startedAt` and lasts `durationSeconds` must end. */
export function deadlineFor(startedAt: Date, durationSeconds: number): Date {
  return new Date(startedAt.getTime() + durationSeconds * 1000);
}

/**
 * Has the clock run out? A game with no deadline (endless) never runs out.
 * `graceMs` is added for answers already on their way.
 */
export function isTimeUp(endsAt: Date | null | undefined, now: Date, graceMs: number = 0): boolean {
  if (!endsAt) return false;
  return now.getTime() > endsAt.getTime() + graceMs;
}

/** Whole seconds left on the clock, never negative; 0 for a game with no deadline. */
export function secondsLeft(endsAt: Date | null | undefined, now: Date): number {
  if (!endsAt) return 0;
  return Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / 1000));
}

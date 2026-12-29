/**
 * A player's progress over time: the days they played, their runs of days in
 * a row, and the week a leaderboard covers.
 *
 * Days and weeks are UTC, like the daily challenge, so they turn over at the
 * same moment for everyone. Pure.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day a moment falls in, by UTC: "2026-12-28". */
export function dayKey(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

function dayNumber(key: string): number {
  return Math.round(new Date(`${key}T00:00:00Z`).getTime() / DAY_MS);
}

export interface DayStreaks {
  /** Days in a row up to today (or up to yesterday, if today has not been played yet) */
  current: number;
  /** The longest run of days in a row there has been */
  longest: number;
}

/**
 * Runs of days played in a row, from the days played (any order, repeats
 * allowed) and today's date.
 *
 * The current streak still stands on a day not yet played: it is only lost
 * once a whole day goes by without a game.
 */
export function dayStreaks(daysPlayed: string[], today: string): DayStreaks {
  const days = Array.from(new Set(daysPlayed.map(dayNumber))).sort((a, b) => a - b);
  if (days.length === 0) return { current: 0, longest: 0 };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    run = days[i] === days[i - 1] + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }

  // The run that ends at the last day played counts as current if that day
  // is today or yesterday
  const last = days[days.length - 1];
  const todayNumber = dayNumber(today);
  let current = 0;
  if (last === todayNumber || last === todayNumber - 1) {
    current = 1;
    for (let i = days.length - 1; i > 0 && days[i] === days[i - 1] + 1; i--) current++;
  }

  return { current, longest };
}

/** The Monday (UTC) that starts the week a moment falls in: "2026-12-28". */
export function weekStartKey(moment: Date): string {
  const start = new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()));
  // getUTCDay: 0 is Sunday. Monday is the first day of the week.
  const sinceMonday = (start.getUTCDay() + 6) % 7;
  return dayKey(new Date(start.getTime() - sinceMonday * DAY_MS));
}

/**
 * The days of a calendar ending today: `weeks` whole weeks, Monday first, the
 * last of them being the current week (days after today are left out).
 */
export function calendarDays(today: string, weeks: number): string[] {
  const todayDate = new Date(`${today}T00:00:00Z`);
  const firstDay = new Date(`${weekStartKey(todayDate)}T00:00:00Z`).getTime() - (weeks - 1) * 7 * DAY_MS;

  const days: string[] = [];
  for (let time = firstDay; time <= todayDate.getTime(); time += DAY_MS) {
    days.push(dayKey(new Date(time)));
  }
  return days;
}

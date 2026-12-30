/**
 * Counts laid out day by day, for the admin's usage page.
 *
 * Every figure on that page starts as rows of (day, what, how many) and ends
 * as a table with a row for each day and a column for each "what". This file
 * is that step, with nothing in it but arithmetic.
 *
 * Days are UTC, written "2026-12-30", as the usage counts and the daily
 * challenge already keep them.
 */

/** One count as it comes from the database. */
export interface DayCount {
  day: string;
  key: string;
  count: number;
}

export interface DayRow {
  day: string;
  /** One number for each column, in the columns' order */
  counts: number[];
  total: number;
}

export interface DayTable {
  title: string;
  columns: string[];
  /** Newest day first. Every day of the period is here, with noughts where nothing happened. */
  rows: DayRow[];
  /** Each column added up over the period, and all of it */
  totals: number[];
  total: number;
}

/** A date as its UTC day: "2026-12-30". */
export const utcDay = (date: Date): string => date.toISOString().slice(0, 10);

/** The last `days` days ending today (UTC), newest first. */
export function lastDays(days: number, now: Date = new Date()): string[] {
  const list: string[] = [];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let back = 0; back < days; back++) {
    list.push(utcDay(new Date(today - back * 24 * 60 * 60 * 1000)));
  }
  return list;
}

/**
 * Lay counts out as a table: a row for each day, a column for each key.
 *
 * A count for a day outside the period, or for a key that is not a column,
 * is left out. The same day and key given twice are added together.
 */
export function tableByDay(title: string, days: string[], columns: string[], counts: DayCount[]): DayTable {
  const column = new Map(columns.map((key, index) => [key, index]));
  const byDay = new Map(days.map(day => [day, columns.map(() => 0)]));

  for (const { day, key, count } of counts) {
    const row = byDay.get(day);
    const index = column.get(key);
    if (row === undefined || index === undefined) continue;
    row[index] += count;
  }

  const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);
  const rows = days.map(day => ({ day, counts: byDay.get(day)!, total: sum(byDay.get(day)!) }));
  const totals = columns.map((_, index) => sum(rows.map(row => row.counts[index])));

  return { title, columns, rows, totals, total: sum(totals) };
}

/** How often one thing led to another, over a period: "of 40 shown, 6 followed". */
export interface Rate {
  label: string;
  /** What the whole and the part are called */
  of: string;
  did: string;
  whole: number;
  part: number;
}

/** The total of one column of a table (0 if there is no such column). */
export function columnTotal(table: DayTable, key: string): number {
  const index = table.columns.indexOf(key);
  return index < 0 ? 0 : table.totals[index];
}

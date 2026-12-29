/**
 * Prints the first-party usage counts (the analytics_events table).
 *
 *   npm run events:summary          the last 14 days
 *   npm run events:summary -- 30    the last 30 days
 *
 * One line per event and detail, with a column per day. The table holds
 * counts only: nothing here can be traced to a player.
 */

import dotenv from 'dotenv';
dotenv.config();

import prisma from '../src/utils/prisma';
import { getEventCounts } from '../src/services/analyticsService';

async function main() {
  const days = Math.max(1, Math.min(90, Number(process.argv[2]) || 14));
  const counts = await getEventCounts(days);

  if (counts.length === 0) {
    console.log(`Nothing counted in the last ${days} days.`);
    return;
  }

  const dayKeys = Array.from(new Set(counts.map(row => row.day))).sort();
  const labels = Array.from(new Set(counts.map(row => `${row.event}${row.detail ? `: ${row.detail}` : ''}`))).sort();
  const width = Math.max(...labels.map(label => label.length));

  console.log(`${''.padEnd(width)}  ${dayKeys.map(day => day.slice(5)).join('  ')}   total`);
  for (const label of labels) {
    const cells = dayKeys.map(day => {
      const row = counts.find(entry => entry.day === day && `${entry.event}${entry.detail ? `: ${entry.detail}` : ''}` === label);
      return String(row?.count ?? '').padStart(5);
    });
    const total = counts
      .filter(entry => `${entry.event}${entry.detail ? `: ${entry.detail}` : ''}` === label)
      .reduce((sum, entry) => sum + entry.count, 0);
    console.log(`${label.padEnd(width)}  ${cells.join('  ')}   ${String(total).padStart(5)}`);
  }
}

main()
  .catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

import test from 'node:test';
import assert from 'node:assert/strict';
import { columnTotal, lastDays, tableByDay, utcDay } from './byDay';

test('a day is the UTC day, whatever the hour', () => {
  assert.equal(utcDay(new Date('2026-12-30T00:00:00Z')), '2026-12-30');
  assert.equal(utcDay(new Date('2026-12-30T23:59:59Z')), '2026-12-30');
  // Late evening on the 29th in New York is already the 30th in UTC
  assert.equal(utcDay(new Date('2026-12-29T22:30:00-05:00')), '2026-12-30');
});

test('the last days end today and run backwards, newest first', () => {
  assert.deepEqual(lastDays(3, new Date('2026-12-30T15:00:00Z')), ['2026-12-30', '2026-12-29', '2026-12-28']);
});

test('the last days cross a month and a year', () => {
  assert.deepEqual(lastDays(3, new Date('2027-01-01T00:30:00Z')), ['2027-01-01', '2026-12-31', '2026-12-30']);
  assert.deepEqual(lastDays(2, new Date('2028-03-01T12:00:00Z')), ['2028-03-01', '2028-02-29']);
});

test('the number of days asked for is the number given', () => {
  for (const days of [1, 14, 30, 90]) {
    const list = lastDays(days, new Date('2026-12-30T12:00:00Z'));
    assert.equal(list.length, days);
    assert.equal(new Set(list).size, days);
  }
});

const DAYS = ['2026-12-30', '2026-12-29', '2026-12-28'];

test('counts are laid out a row a day and a column a key, with noughts where nothing happened', () => {
  const table = tableByDay('games started', DAYS, ['endless', 'sprint'], [
    { day: '2026-12-30', key: 'endless', count: 5 },
    { day: '2026-12-30', key: 'sprint', count: 2 },
    { day: '2026-12-28', key: 'endless', count: 1 },
  ]);

  assert.equal(table.title, 'games started');
  assert.deepEqual(table.columns, ['endless', 'sprint']);
  assert.deepEqual(table.rows, [
    { day: '2026-12-30', counts: [5, 2], total: 7 },
    { day: '2026-12-29', counts: [0, 0], total: 0 },
    { day: '2026-12-28', counts: [1, 0], total: 1 },
  ]);
  assert.deepEqual(table.totals, [6, 2]);
  assert.equal(table.total, 8);
});

test('a count outside the period, or for something that is not a column, is left out', () => {
  const table = tableByDay('t', DAYS, ['endless'], [
    { day: '2026-12-27', key: 'endless', count: 9 },
    { day: '2026-12-30', key: 'mystery', count: 9 },
    { day: '2026-12-30', key: 'endless', count: 1 },
  ]);
  assert.equal(table.total, 1);
});

test('the same day and key given twice are added together', () => {
  const table = tableByDay('t', DAYS, ['a'], [
    { day: '2026-12-29', key: 'a', count: 2 },
    { day: '2026-12-29', key: 'a', count: 3 },
  ]);
  assert.deepEqual(table.rows[1], { day: '2026-12-29', counts: [5], total: 5 });
});

test('no counts at all is a table of noughts', () => {
  const table = tableByDay('t', DAYS, ['a', 'b'], []);
  assert.equal(table.total, 0);
  assert.deepEqual(table.totals, [0, 0]);
  assert.equal(table.rows.length, 3);
});

test('every row adds up to its total, and every column to its', () => {
  const counts = [];
  for (const day of DAYS) for (const key of ['a', 'b', 'c']) counts.push({ day, key, count: day.length + key.charCodeAt(0) });
  const table = tableByDay('t', DAYS, ['a', 'b', 'c'], counts);

  for (const row of table.rows) assert.equal(row.total, row.counts.reduce((sum, n) => sum + n, 0));
  table.columns.forEach((_, index) => assert.equal(table.totals[index], table.rows.reduce((sum, row) => sum + row.counts[index], 0)));
  assert.equal(table.total, table.rows.reduce((sum, row) => sum + row.total, 0));
});

test('a column\'s total is found by its name', () => {
  const table = tableByDay('t', DAYS, ['shown', 'followed'], [
    { day: '2026-12-30', key: 'shown', count: 10 },
    { day: '2026-12-29', key: 'shown', count: 5 },
    { day: '2026-12-29', key: 'followed', count: 3 },
  ]);
  assert.equal(columnTotal(table, 'shown'), 15);
  assert.equal(columnTotal(table, 'followed'), 3);
  assert.equal(columnTotal(table, 'nothing'), 0);
});

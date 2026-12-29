/**
 * Tests for the game clock and the daily challenge's pure rules. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SPRINT_DURATIONS,
  DAILY_DURATION,
  ANSWER_GRACE_MS,
  isSprintDuration,
  deadlineFor,
  isTimeUp,
  secondsLeft,
} from './clock';
import {
  DAILY_BAND_PLAN,
  utcDateKey,
  isDateKey,
  dateFromKey,
  secondsUntilNextDay,
  dailySeed,
  seedNumber,
  formatDateKey,
  buildShareText,
} from './daily';

const START = new Date('2026-12-28T12:00:00.000Z');
const at = (ms: number) => new Date(START.getTime() + ms);

// --- The clock ---

test('sprint offers one, two and five minutes, and nothing else', () => {
  assert.deepEqual(SPRINT_DURATIONS, [60, 120, 300]);
  for (const ok of [60, 120, 300]) assert.equal(isSprintDuration(ok), true);
  for (const bad of [0, 30, 61, 600, 86400, -60, '120', null, undefined, Number.NaN]) {
    assert.equal(isSprintDuration(bad), false, String(bad));
  }
  assert.equal(DAILY_DURATION, 120);
});

test('the deadline is the start plus the length', () => {
  assert.equal(deadlineFor(START, 120).toISOString(), '2026-12-28T12:02:00.000Z');
});

test('time is up only after the deadline', () => {
  const endsAt = deadlineFor(START, 60);
  assert.equal(isTimeUp(endsAt, at(0)), false);
  assert.equal(isTimeUp(endsAt, at(59_999)), false);
  assert.equal(isTimeUp(endsAt, at(60_000)), false); // on the dot still counts
  assert.equal(isTimeUp(endsAt, at(60_001)), true);
});

test('an answer already on its way gets a short grace, and no more', () => {
  const endsAt = deadlineFor(START, 60);
  assert.equal(isTimeUp(endsAt, at(60_000 + ANSWER_GRACE_MS), ANSWER_GRACE_MS), false);
  assert.equal(isTimeUp(endsAt, at(60_001 + ANSWER_GRACE_MS), ANSWER_GRACE_MS), true);
});

test('a game with no deadline never runs out', () => {
  assert.equal(isTimeUp(null, at(10 ** 9)), false);
  assert.equal(isTimeUp(undefined, at(10 ** 9)), false);
  assert.equal(secondsLeft(null, START), 0);
});

test('seconds left counts down to zero and stops', () => {
  const endsAt = deadlineFor(START, 60);
  assert.equal(secondsLeft(endsAt, at(0)), 60);
  assert.equal(secondsLeft(endsAt, at(500)), 60);    // a part second still shows
  assert.equal(secondsLeft(endsAt, at(59_001)), 1);
  assert.equal(secondsLeft(endsAt, at(60_000)), 0);
  assert.equal(secondsLeft(endsAt, at(999_999)), 0);
});

// --- The day ---

test('the day is the UTC day, wherever the player is', () => {
  assert.equal(utcDateKey(new Date('2026-12-28T00:00:00.000Z')), '2026-12-28');
  assert.equal(utcDateKey(new Date('2026-12-28T23:59:59.999Z')), '2026-12-28');
  assert.equal(utcDateKey(new Date('2026-12-29T00:00:00.000Z')), '2026-12-29');
  // 8pm on the 28th in New York is already the 29th in UTC
  assert.equal(utcDateKey(new Date('2026-12-28T20:00:00-05:00')), '2026-12-29');
});

test('day keys are checked before they are used', () => {
  assert.equal(isDateKey('2026-12-28'), true);
  for (const bad of ['2026-13-01', '2026-02-30', '28-12-2026', '2026-12-28T00:00', '', null, 20261228]) {
    assert.equal(isDateKey(bad), false, String(bad));
  }
  assert.equal(dateFromKey('2026-12-28').toISOString(), '2026-12-28T00:00:00.000Z');
});

test('the next day starts at UTC midnight', () => {
  assert.equal(secondsUntilNextDay(new Date('2026-12-28T23:59:00.000Z')), 60);
  assert.equal(secondsUntilNextDay(new Date('2026-12-28T00:00:00.000Z')), 86400);
});

test("the day's seed depends on the date and the secret, and cannot be guessed without it", () => {
  const seed = dailySeed('2026-12-28', 'secret-a');
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.equal(dailySeed('2026-12-28', 'secret-a'), seed);
  assert.notEqual(dailySeed('2026-12-29', 'secret-a'), seed);
  assert.notEqual(dailySeed('2026-12-28', 'secret-b'), seed);

  const number = seedNumber(seed);
  assert.ok(Number.isInteger(number) && number >= 0 && number <= 0xffffffff);
});

test('the plan climbs from the easiest band to the hardest', () => {
  assert.equal(DAILY_BAND_PLAN.length, 40);
  assert.equal(DAILY_BAND_PLAN[0], 1);
  assert.equal(DAILY_BAND_PLAN[DAILY_BAND_PLAN.length - 1], 5);
  for (let i = 1; i < DAILY_BAND_PLAN.length; i++) {
    assert.ok(DAILY_BAND_PLAN[i] >= DAILY_BAND_PLAN[i - 1]);
  }
  assert.deepEqual(Array.from(new Set(DAILY_BAND_PLAN)), [1, 2, 3, 4, 5]);
});

// --- The result to share ---

test('the shared result shows how it went without naming a word', () => {
  const text = buildShareText({
    dateKey: '2026-12-28',
    score: 540,
    sequence: [true, true, true, false, true, true, true, true, true, true, true, false],
    bestStreak: 7,
    url: 'https://defindable.vercel.app/daily',
  });

  const lines = text.split('\n');
  assert.equal(lines[0], 'de\u00B7find\u00B7able daily, 28 Dec 2026');
  assert.equal(lines[1], '540 points \u00B7 10 of 12 right \u00B7 best streak 7');
  // Ten squares to a row: one square per answer, in order
  assert.equal(Array.from(lines[2]).length, 10);
  assert.equal(Array.from(lines[3]).length, 2);
  assert.equal(lines[2], '\u{1F7E9}\u{1F7E9}\u{1F7E9}\u{1F7E5}\u{1F7E9}\u{1F7E9}\u{1F7E9}\u{1F7E9}\u{1F7E9}\u{1F7E9}');
  assert.equal(lines[4], 'https://defindable.vercel.app/daily');
  // Only the fixed wording, numbers and squares: nothing from the questions
  assert.ok(!/[a-z]{3,}/i.test(lines.slice(2, 4).join('')));
});

test('a game with nothing answered still shares cleanly', () => {
  const text = buildShareText({ dateKey: '2026-01-05', score: 0, sequence: [], bestStreak: 0, url: 'https://example.test/daily' });
  assert.deepEqual(text.split('\n'), [
    'de\u00B7find\u00B7able daily, 5 Jan 2026',
    '0 points \u00B7 0 of 0 right',
    'https://example.test/daily',
  ]);
  assert.equal(formatDateKey('2026-01-05'), '5 Jan 2026');
});

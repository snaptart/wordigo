/**
 * Tests for the scoring formula and the streak rule. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { scoreWord, nextStreak, streakBonus, clampBand, MAX_STREAK_BONUS } from './scoring';

const plain = { streak: 1, hintsUsed: 0, divulged: false };

test('an unaided first answer is worth ten points per band', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map(band => scoreWord({ ...plain, band })),
    [10, 20, 30, 40, 50]
  );
});

test('each right answer in a row adds one point per band, up to ten', () => {
  assert.equal(scoreWord({ ...plain, band: 3, streak: 2 }), 33);
  assert.equal(scoreWord({ ...plain, band: 3, streak: 5 }), 42);
  assert.equal(scoreWord({ ...plain, band: 3, streak: 11 }), 60);
  // The bonus stops growing
  assert.equal(scoreWord({ ...plain, band: 3, streak: 50 }), 60);
  assert.equal(streakBonus(50), MAX_STREAK_BONUS);
});

test('a harder word always outscores an easier one at the same streak and hints', () => {
  for (let streak = 1; streak <= 12; streak++) {
    for (let hintsUsed = 0; hintsUsed <= 3; hintsUsed++) {
      for (let band = 1; band < 5; band++) {
        const easier = scoreWord({ band, streak, hintsUsed, divulged: false });
        const harder = scoreWord({ band: band + 1, streak, hintsUsed, divulged: false });
        assert.ok(harder > easier, `band ${band + 1} vs ${band} at streak ${streak}, ${hintsUsed} hints`);
      }
    }
  }
});

test('each winnow hint takes a quarter off', () => {
  assert.equal(scoreWord({ ...plain, band: 4, hintsUsed: 1 }), 30);
  assert.equal(scoreWord({ ...plain, band: 4, hintsUsed: 2 }), 20);
  assert.equal(scoreWord({ ...plain, band: 4, hintsUsed: 3 }), 10);
  // Never negative, however many hints are claimed
  assert.equal(scoreWord({ ...plain, band: 4, hintsUsed: 9 }), 0);
});

test('a word with three hints still scores something, even at band 1', () => {
  assert.ok(scoreWord({ ...plain, band: 1, hintsUsed: 3 }) > 0);
});

test('a divulged word scores nothing, whatever the band or streak', () => {
  assert.equal(scoreWord({ band: 5, streak: 11, hintsUsed: 0, divulged: true }), 0);
});

test('points are whole numbers', () => {
  for (let band = 1; band <= 5; band++) {
    for (let streak = 1; streak <= 12; streak++) {
      for (let hintsUsed = 0; hintsUsed <= 3; hintsUsed++) {
        assert.ok(Number.isInteger(scoreWord({ band, streak, hintsUsed, divulged: false })));
      }
    }
  }
});

test('a multiplier scales the whole word (risk words are worth triple)', () => {
  assert.equal(scoreWord({ ...plain, band: 4, multiplier: 3 }), 120);
  assert.equal(scoreWord({ ...plain, band: 4, streak: 3, hintsUsed: 1, multiplier: 3 }), 108);
  // A nonsense multiplier is ignored
  assert.equal(scoreWord({ ...plain, band: 4, multiplier: 0 }), 40);
});

test('a missing or out-of-range band falls back to something sensible', () => {
  assert.equal(clampBand(null), 3);
  assert.equal(clampBand(undefined), 3);
  assert.equal(clampBand(Number.NaN), 3);
  assert.equal(clampBand(0), 1);
  assert.equal(clampBand(9), 5);
  assert.equal(scoreWord({ ...plain, band: null }), 30);
});

test('the streak grows on a right answer and ends on a wrong one', () => {
  assert.equal(nextStreak(0, true, false), 1);
  assert.equal(nextStreak(4, true, false), 5);
  assert.equal(nextStreak(4, false, false), 0);
});

test('a divulged word ends the streak even though it is "right"', () => {
  assert.equal(nextStreak(4, true, true), 0);
});

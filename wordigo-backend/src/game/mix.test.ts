/**
 * Tests for mixing question types into a run. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planQuestionMix, interleave, extraTypesForBand, EXTRA_TYPE_SHARE } from './mix';
import { createRng } from '../questionBank/distractors';

const total = (plan: Map<string, number>) => Array.from(plan.values()).reduce((sum, n) => sum + n, 0);

test('the classic question stays the majority', () => {
  assert.ok(EXTRA_TYPE_SHARE < 0.5);

  for (const count of [1, 2, 3, 5, 10, 20]) {
    for (const seed of [1, 2, 3]) {
      const extras = total(planQuestionMix(count, 3, createRng(seed)));
      assert.ok(extras < count / 2, `${extras} of ${count}`);
    }
  }
});

test('a batch of ten gets three questions of the other types', () => {
  assert.equal(total(planQuestionMix(10, 2, createRng(1))), 3);
  assert.equal(total(planQuestionMix(10, 5, createRng(1))), 3);
});

test('a batch too small to mix gets none', () => {
  assert.equal(total(planQuestionMix(3, 3, createRng(1))), 0);
  assert.equal(total(planQuestionMix(0, 3, createRng(1))), 0);
});

test('"not a meaning" is only planned at band 4 and above', () => {
  assert.equal(extraTypesForBand(3).includes('not_meaning'), false);
  assert.equal(extraTypesForBand(4).includes('not_meaning'), true);

  for (let seed = 1; seed <= 50; seed++) {
    assert.equal(planQuestionMix(20, 3, createRng(seed)).has('not_meaning'), false);
  }

  let seenAtFour = false;
  for (let seed = 1; seed <= 50 && !seenAtFour; seed++) {
    seenAtFour = planQuestionMix(20, 4, createRng(seed)).has('not_meaning');
  }
  assert.equal(seenAtFour, true);
});

test('every type that can be asked does come up', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 50; seed++) {
    for (const type of planQuestionMix(10, 5, createRng(seed)).keys()) seen.add(type);
  }
  assert.deepEqual(Array.from(seen).sort(), ['antonym', 'not_meaning', 'word']);
});

test('mixing in keeps every question, starts with a classic one and keeps their order', () => {
  const classic = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
  const extras = ['x1', 'x2', 'x3'];

  for (let seed = 1; seed <= 20; seed++) {
    const mixed = interleave(classic, extras, createRng(seed));
    assert.equal(mixed.length, 10);
    assert.equal(mixed[0], 'c1', 'the first question is classic');
    assert.deepEqual(mixed.filter(item => item.startsWith('c')), classic);
    assert.deepEqual(mixed.filter(item => item.startsWith('x')).sort(), extras);

    // Spread out: no two of the other types side by side while there is room
    for (let i = 1; i < mixed.length; i++) {
      assert.equal(mixed[i].startsWith('x') && mixed[i - 1].startsWith('x'), false, mixed.join(' '));
    }
  }
});

test('mixing copes with nothing to mix', () => {
  assert.deepEqual(interleave(['c1', 'c2'], []), ['c1', 'c2']);
  assert.deepEqual(interleave([], ['x1']), ['x1']);
});

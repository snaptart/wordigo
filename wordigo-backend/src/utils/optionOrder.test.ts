/**
 * Tests for the order a question's definitions are shown in. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { displayOrder, winnowOrder } from './optionOrder';

const CORRECT = 100;
const WRONG = [201, 202, 203];

test('the right answer is inserted at defOrder, wrong answers keep their order', () => {
  assert.deepEqual(displayOrder(CORRECT, WRONG, 0), [100, 201, 202, 203]);
  assert.deepEqual(displayOrder(CORRECT, WRONG, 1), [201, 100, 202, 203]);
  assert.deepEqual(displayOrder(CORRECT, WRONG, 2), [201, 202, 100, 203]);
  assert.deepEqual(displayOrder(CORRECT, WRONG, 3), [201, 202, 203, 100]);
});

test('an out-of-range defOrder still gives every option exactly once', () => {
  for (const defOrder of [-1, 4, 99, Number.NaN]) {
    const order = displayOrder(CORRECT, WRONG, defOrder);
    assert.deepEqual([...order].sort(), [CORRECT, ...WRONG].sort());
  }
});

test('display order does not change the stored list', () => {
  const wrong = [...WRONG];
  displayOrder(CORRECT, wrong, 1);
  assert.deepEqual(wrong, WRONG);
});

test('a question with a single wrong answer (old history rows) has two positions', () => {
  assert.deepEqual(displayOrder(CORRECT, [201], 1), [201, 100]);
});

test('hints remove every wrong answer once, and never the right one', () => {
  for (let historyId = 1; historyId <= 12; historyId++) {
    const order = winnowOrder(historyId, WRONG);
    assert.deepEqual([...order].sort(), [...WRONG].sort());
    assert.ok(!order.includes(CORRECT));
  }
});

test('the hint order is fixed for a question', () => {
  assert.deepEqual(winnowOrder(41, WRONG), winnowOrder(41, WRONG));
});

test('the first wrong answer to go varies from question to question', () => {
  const first = new Set([1, 2, 3].map(historyId => winnowOrder(historyId, WRONG)[0]));
  assert.equal(first.size, 3);
});

test('no wrong answers, nothing to remove', () => {
  assert.deepEqual(winnowOrder(7, []), []);
});

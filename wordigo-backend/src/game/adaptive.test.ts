/**
 * Tests for adaptive difficulty. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { stepAdaptive, AdaptiveState, ADAPTIVE_WINDOW } from './adaptive';

/** Feed a run of answers ('1' right, '0' wrong) and return every step. */
function play(start: AdaptiveState, answers: string) {
  let state = start;
  const steps = [];
  for (const answer of answers) {
    const step = stepAdaptive(state, answer === '1');
    steps.push(step);
    state = step.state;
  }
  return { state, steps };
}

const fresh = (band: number): AdaptiveState => ({ band, answers: 0, correct: 0 });

test('nothing moves before a full window of answers', () => {
  const { steps } = play(fresh(3), '1111');
  assert.ok(steps.every(step => !step.changed && step.state.band === 3));
  assert.equal(steps[3].state.answers, 4);
});

test('four or five right in a window steps up one band and empties the window', () => {
  for (const answers of ['11111', '11110', '01111']) {
    const { state, steps } = play(fresh(3), answers);
    assert.deepEqual(state, { band: 4, answers: 0, correct: 0 }, answers);
    assert.equal(steps[ADAPTIVE_WINDOW - 1].changed, true);
  }
});

test('two or fewer right steps down one band', () => {
  for (const answers of ['00000', '10001', '01100']) {
    assert.deepEqual(play(fresh(3), answers).state, { band: 2, answers: 0, correct: 0 }, answers);
  }
});

test('three right of five stays put, and the window still resets', () => {
  const { state, steps } = play(fresh(3), '11100');
  assert.deepEqual(state, { band: 3, answers: 0, correct: 0 });
  assert.equal(steps[4].changed, false);
});

test('the band moves at most once per window, not on every answer', () => {
  // Ten right answers in a row: two steps, at answers 5 and 10
  const { state, steps } = play(fresh(1), '1111111111');
  assert.equal(state.band, 3);
  assert.deepEqual(steps.map(step => step.changed), [false, false, false, false, true, false, false, false, false, true]);
});

test('answers counted for one move are not counted again for the next', () => {
  // A perfect window, then a poor one: up, then back down - the first five
  // right answers do not shield the player from the second window
  const { state } = play(fresh(3), '1111100000');
  assert.equal(state.band, 3);
});

test('the band stays within 1 to 5', () => {
  assert.equal(play(fresh(5), '11111').state.band, 5);
  assert.equal(play(fresh(5), '11111').steps[4].changed, false);
  assert.equal(play(fresh(1), '00000').state.band, 1);
  assert.equal(play(fresh(1), '00000').steps[4].changed, false);
});

test('a state with a nonsense band is repaired, not propagated', () => {
  assert.equal(stepAdaptive({ band: 0, answers: 0, correct: 0 }, true).state.band, 1);
  assert.equal(stepAdaptive({ band: 99, answers: 0, correct: 0 }, true).state.band, 5);
});

test('a window left part-way through carries on where it stopped', () => {
  const { state, steps } = play({ band: 2, answers: 3, correct: 3 }, '11');
  assert.equal(steps[0].state.answers, 4);
  assert.deepEqual(state, { band: 3, answers: 0, correct: 0 });
});

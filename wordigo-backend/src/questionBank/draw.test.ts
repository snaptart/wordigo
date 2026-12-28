/**
 * Tests for drawing wrong answers from a question's pool. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { drawFromPool, drawCap, poolCap, countPossibleDraws, DISTRACTORS_PER_QUESTION, POOL_SIZE } from './draw';
import { createRng } from './distractors';

interface Entry {
  id: number;
  strategy: string;
}

const pool = (...tiers: Array<[string, number]>): Entry[] => {
  let id = 1;
  return tiers.flatMap(([strategy, size]) => Array.from({ length: size }, () => ({ id: id++, strategy })));
};

const draw = (entries: Entry[], seed: number) => drawFromPool(entries, entry => entry.strategy, createRng(seed));

test('a draw is three distinct entries from the pool', () => {
  const entries = pool(['level3_sibling', 8]);

  for (let seed = 1; seed <= 50; seed++) {
    const drawn = draw(entries, seed);
    assert.equal(drawn.length, DISTRACTORS_PER_QUESTION);
    assert.equal(new Set(drawn.map(entry => entry.id)).size, DISTRACTORS_PER_QUESTION);
  }
});

test('the same word comes back with different wrong answers', () => {
  const entries = pool(['level3_sibling', 8]);
  const sets = new Set<string>();

  for (let seed = 1; seed <= 200; seed++) {
    sets.add(draw(entries, seed).map(entry => entry.id).sort().join(','));
  }

  // 8 choose 3 = 56 possible sets; 200 draws should find most of them
  assert.ok(sets.size > 40, `only ${sets.size} different sets`);
});

test('looser candidates are only used when the closer ones run out', () => {
  // Plenty of siblings: the same-domain padding is never drawn
  const rich = pool(['level3_sibling', 5], ['level3_same_domain', 3]);
  // One sibling: it is always drawn, and the rest comes from the padding
  const poor = pool(['level3_sibling', 1], ['level3_same_domain', 7]);

  for (let seed = 1; seed <= 50; seed++) {
    assert.ok(draw(rich, seed).every(entry => entry.strategy === 'level3_sibling'));

    const drawn = draw(poor, seed);
    assert.equal(drawn.filter(entry => entry.strategy === 'level3_sibling').length, 1);
    assert.equal(drawn.filter(entry => entry.strategy === 'level3_same_domain').length, 2);
  }
});

test('capped tiers supply only part of a question', () => {
  // Level 4 mixes at most two parts and one more-general term with siblings
  const entries = pool(['level4_part', 6], ['level4_hypernym', 2], ['level4_sibling', 4]);

  for (let seed = 1; seed <= 50; seed++) {
    const drawn = draw(entries, seed);
    assert.equal(drawn.filter(entry => entry.strategy === 'level4_part').length, 2);
    assert.equal(drawn.filter(entry => entry.strategy === 'level4_hypernym').length, 1);
  }

  // With no parts, one general term and then siblings
  const noParts = draw(pool(['level4_hypernym', 2], ['level4_sibling', 6]), 3);
  assert.equal(noParts.filter(entry => entry.strategy === 'level4_hypernym').length, 1);
  assert.equal(noParts.filter(entry => entry.strategy === 'level4_sibling').length, 2);
});

test('a pool with only three entries always gives those three', () => {
  const entries = pool(['level5_tight_sibling', 2], ['level5_same_domain', 1]);
  assert.deepEqual(draw(entries, 1).map(entry => entry.id).sort(), [1, 2, 3]);
  assert.deepEqual(draw(entries, 99).map(entry => entry.id).sort(), [1, 2, 3]);
});

test('a capped tier stores enough candidates for several different draws', () => {
  assert.equal(drawCap('level3_sibling'), 3);
  assert.equal(poolCap('level3_sibling'), POOL_SIZE);
  assert.equal(drawCap('level4_hypernym'), 1);
  assert.equal(poolCap('level4_hypernym'), 3);
  assert.equal(drawCap('level4_part'), 2);
  assert.equal(poolCap('level4_part'), 6);
});

test('the number of possible sets is counted by the same rules as a draw', () => {
  const strategies = (entries: Entry[]) => entries.map(entry => entry.strategy);

  assert.equal(countPossibleDraws(strategies(pool(['level3_sibling', 8]))), 56);
  assert.equal(countPossibleDraws(strategies(pool(['level3_sibling', 3]))), 1);
  // 1 sibling (always), then 2 of 7
  assert.equal(countPossibleDraws(strategies(pool(['level3_sibling', 1], ['level3_same_domain', 7]))), 21);
  // 2 of 6 parts, 1 of 2 general terms; siblings never reached
  assert.equal(countPossibleDraws(strategies(pool(['level4_part', 6], ['level4_hypernym', 2], ['level4_sibling', 4]))), 30);
});

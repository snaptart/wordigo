import test from 'node:test';
import assert from 'node:assert/strict';
import { MOST_AT_ONCE, changeOf, cleanDecision } from './wordReviewService';
import type { Decided, ReviewRow } from './wordReviewService';
import { DECISIONS } from './retirementService';

test('there are three decisions, and not decided', () => {
  assert.deepEqual([...DECISIONS], ['keep', 'retire_meaning', 'retire_word']);
});

test('a decision is one of the three, spelt exactly; nothing, or "undecided", is not decided', () => {
  assert.equal(cleanDecision('keep'), 'keep');
  assert.equal(cleanDecision('retire_meaning'), 'retire_meaning');
  assert.equal(cleanDecision('retire_word'), 'retire_word');
  assert.equal(cleanDecision(null), null);
  assert.equal(cleanDecision(''), null);
  assert.equal(cleanDecision('undecided'), null);
});

test('anything else is not a decision at all', () => {
  for (const value of [undefined, 'retire', 'Keep', 'delete', 'retire_word; DROP TABLE users', 1, true, {}, ['keep']]) {
    assert.equal(cleanDecision(value), undefined, `${JSON.stringify(value)} was taken for a decision`);
  }
});

test('a request decides a modest number of rows, so that it finishes well inside the server\'s time limit', () => {
  assert.ok(MOST_AT_ONCE >= 10 && MOST_AT_ONCE <= 50);
});

const row: ReviewRow = {
  id: 4,
  senseId: 24973,
  word: 'bumpkin',
  pos: 'n',
  posName: 'noun',
  definition: 'a person who is not very intelligent or interested in culture',
  group: 'borderline: disparaging name for a group of people',
  why: 'a country person as a simpleton',
  source: 'review file',
  inBank: 'asked',
  decision: 'retire_word',
  decidedBy: 'mike',
  decidedAt: '2026-12-30T10:00:00.000Z',
  retired: true,
  retiredBy: null,
  questions: 2,
  questionsOn: 0,
};

const decided = (over: Partial<Decided> = {}): Decided =>
  ({ row, changed: true, before: null, after: 'retire_word', questionsOff: 2, questionsOn: 0, sensesCovered: 1, ...over });

test('the record of a decision says what was decided about which word, before and after, and what it did to the bank', () => {
  assert.deepEqual(changeOf(decided()), {
    action: 'word.decide',
    target: 'bumpkin (noun): a person who is not very intelligent or interested in culture',
    before: { decision: 'undecided' },
    after: { decision: 'retire_word', sensesCovered: 1, questionsSwitchedOff: 2, questionsSwitchedOn: 0 },
  });
});

test('undoing a decision is recorded as going back to undecided', () => {
  const change = changeOf(decided({ before: 'retire_word', after: null, questionsOff: 0, questionsOn: 2, sensesCovered: 0 }));
  assert.deepEqual(change.before, { decision: 'retire_word' });
  assert.deepEqual(change.after, { decision: 'undecided', sensesCovered: 0, questionsSwitchedOff: 0, questionsSwitchedOn: 2 });
});

test('a long definition does not overflow the record', () => {
  const long = changeOf(decided({ row: { ...row, definition: 'x'.repeat(500) } }));
  assert.ok(long.target.length <= 200);
  assert.ok(long.target.startsWith('bumpkin (noun): xxx'));
});

test('nothing personal goes into the record: the word, the decision and the counts, and no more', () => {
  const text = JSON.stringify(changeOf(decided()));
  assert.equal(text.includes('mike'), false, 'the admin is recorded by the router, from who is signed in, not from the row');
  assert.equal(text.includes('@'), false);
});

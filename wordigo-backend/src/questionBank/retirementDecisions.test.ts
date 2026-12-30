/**
 * "Is this retired?" answered from both sources: the built-in list in
 * retiredWords.ts and the decisions made in the admin.
 */

import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  RETIRED_MEANINGS,
  RETIRED_WORDS,
  isRetired,
  isRetiredSense,
  retiredMeaning,
  retiredWordIn,
  retirement,
  retirementStamp,
  sameMeaning,
  useRetirementDecisions,
  wordCovers,
} from './retiredWords';
import { decisionsFromRows, RetiringRow } from '../services/retirementService';
import { mostDrawable, poolInPlay } from './draw';

// Each test starts from the built-in list alone
afterEach(() => useRetirementDecisions());

const row = (over: Partial<RetiringRow>): RetiringRow => ({
  id: 1,
  word: 'bumpkin',
  pos: 'n',
  definition: 'a person who is not very intelligent or interested in culture',
  decision: 'retire_word',
  group_name: 'borderline: disparaging name for a group of people',
  why: 'a country person as a simpleton',
  retired_sense_ids: [101],
  ...over,
});

// ---------------------------------------------------------------- rows to decisions

test('a row that retires a word becomes a retired word, with its group, its reason and its row', () => {
  const decisions = decisionsFromRows([row({ id: 7, word: 'Bumpkin' })]);
  assert.deepEqual(decisions.words, [{
    word: 'bumpkin',
    group: 'borderline: disparaging name for a group of people',
    reason: 'a country person as a simpleton',
    decision: 7,
  }]);
  assert.deepEqual(decisions.meanings, []);
  assert.deepEqual(decisions.senseIds, [101]);
});

test('a row that retires a meaning becomes a retired meaning; the two kinds of adjective are one', () => {
  const decisions = decisionsFromRows([row({ id: 8, decision: 'retire_meaning', pos: 's', word: 'daft', definition: 'informal terms for mentally irregular', retired_sense_ids: [5, 6] })]);
  assert.equal(decisions.words.length, 0);
  assert.equal(decisions.meanings.length, 1);
  assert.equal(decisions.meanings[0].pos, 'a');
  assert.equal(decisions.meanings[0].definition, 'informal terms for mentally irregular');
  assert.deepEqual(decisions.meanings[0].words, ['daft']);
  assert.equal(decisions.meanings[0].decision, 8);
  assert.deepEqual(decisions.senseIds, [5, 6]);
});

test('a row that is kept, or not decided, retires nothing', () => {
  const decisions = decisionsFromRows([row({ decision: 'keep' }), row({ id: 2, decision: null as unknown as string })]);
  assert.deepEqual(decisions, { words: [], meanings: [], senseIds: [], stamp: '' });
});

test('the senses of every retiring row are gathered, each once', () => {
  const decisions = decisionsFromRows([
    row({ id: 1, retired_sense_ids: [1, 2, 3] }),
    row({ id: 2, word: 'yokel', decision: 'retire_meaning', retired_sense_ids: [3, 4] }),
    row({ id: 3, word: 'kept', decision: 'keep', retired_sense_ids: [99] }),
  ]);
  assert.deepEqual([...decisions.senseIds].sort((a, b) => a - b), [1, 2, 3, 4]);
});

test('the stamp changes when a decision is made, changed or undone, and not with the order of the rows', () => {
  const one = decisionsFromRows([row({ id: 1 })]).stamp;
  const two = decisionsFromRows([row({ id: 1 }), row({ id: 2, word: 'yokel' })]).stamp;
  const twoReversed = decisionsFromRows([row({ id: 2, word: 'yokel' }), row({ id: 1 })]).stamp;
  const changed = decisionsFromRows([row({ id: 1, decision: 'retire_meaning' })]).stamp;
  const undone = decisionsFromRows([row({ id: 1, decision: 'keep' })]).stamp;

  assert.notEqual(one, two);
  assert.equal(two, twoReversed);
  assert.notEqual(one, changed);
  assert.equal(undone, '');
});

// ---------------------------------------------------------------- one question, two sources

test('with no decisions, only the built-in list is retired', () => {
  assert.equal(isRetired({ lemma: 'bumpkin' }), false);
  assert.equal(isRetired({ lemma: RETIRED_WORDS[0].word }), true);
  assert.equal(isRetiredSense(101), false);
  assert.equal(retirementStamp(), '');
});

test('a word retired by a decision is retired, in every sense, by the same question as before', () => {
  useRetirementDecisions(decisionsFromRows([row({ id: 7 })]));

  assert.equal(isRetired({ lemma: 'bumpkin' }), true);
  assert.equal(isRetired({ lemma: 'bumpkin', pos: 'v', definition: 'some other meaning' }), true);
  assert.equal(retiredWordIn('bumpkin')?.decision, 7);
  assert.equal(retirement({ lemma: 'bumpkin' })?.group, 'borderline: disparaging name for a group of people');
  assert.notEqual(retirementStamp(), '');
});

test('a phrase with the word in it goes too, and a proper name does not, as for a built-in word', () => {
  useRetirementDecisions(decisionsFromRows([row({})]));

  assert.equal(isRetired({ lemma: 'country bumpkin' }), true);
  assert.equal(isRetired({ lemma: 'bumpkin-like' }), true);
  assert.equal(isRetired({ lemma: 'bumpkins' }), false, 'another word that only begins the same');
  assert.equal(isRetired({ lemma: 'bumpkin hill', cased: 'Bumpkin Hill' }), false, 'a place is a name, not a use of the word');
});

test('a meaning retired by a decision is retired for every word that carries it, and for no other meaning', () => {
  const definition = 'a person who is not very intelligent or interested in culture';
  useRetirementDecisions(decisionsFromRows([row({ id: 9, decision: 'retire_meaning' })]));

  assert.equal(isRetired({ lemma: 'bumpkin', pos: 'n', definition }), true);
  assert.equal(isRetired({ lemma: 'yokel', pos: 'n', definition }), true, 'another word with the meaning');
  assert.equal(isRetired({ lemma: 'yokel', pos: 'n', definition: `  ${definition.toUpperCase()} ` }), true, 'capitals and spaces aside');
  assert.equal(isRetired({ lemma: 'bumpkin', pos: 'n', definition: 'a different meaning' }), false);
  assert.equal(isRetired({ lemma: 'bumpkin', pos: 'v', definition }), false, 'another part of speech');
  assert.equal(isRetired({ lemma: 'bumpkin' }), false, 'the word itself is not retired');
  assert.equal(retiredMeaning('n', definition)?.decision, 9);
});

test('the built-in list is still there beside the decisions', () => {
  useRetirementDecisions(decisionsFromRows([row({})]));

  for (const entry of RETIRED_WORDS) assert.equal(isRetired({ lemma: entry.word }), true, entry.word);
  for (const entry of RETIRED_MEANINGS) assert.equal(isRetired({ lemma: 'anything', pos: entry.pos, definition: entry.definition }), true, entry.definition);
});

test('where a decision and the built-in list are about the same word, the built-in entry answers', () => {
  const builtIn = RETIRED_WORDS[0];
  useRetirementDecisions(decisionsFromRows([row({ id: 3, word: builtIn.word, group_name: 'something else' })]));

  const entry = retiredWordIn(builtIn.word);
  assert.equal(entry?.decision, undefined);
  assert.equal(entry?.group, builtIn.group);
});

test('undoing the decisions leaves the built-in list alone', () => {
  useRetirementDecisions(decisionsFromRows([row({})]));
  useRetirementDecisions();

  assert.equal(isRetired({ lemma: 'bumpkin' }), false);
  assert.equal(isRetiredSense(101), false);
  assert.equal(isRetired({ lemma: RETIRED_WORDS[0].word }), true);
});

test('a sense a decision covers is known by its id, for the stored pools', () => {
  useRetirementDecisions(decisionsFromRows([row({ retired_sense_ids: [101, 202] })]));
  assert.equal(isRetiredSense(101), true);
  assert.equal(isRetiredSense(202), true);
  assert.equal(isRetiredSense(303), false);
});

// ---------------------------------------------------------------- what a decision would cover

test('what retiring a word would cover: the word, and a phrase that has it', () => {
  assert.equal(wordCovers('bumpkin', 'bumpkin'), true);
  assert.equal(wordCovers('Bumpkin', 'bumpkin'), true);
  assert.equal(wordCovers('bumpkin', 'country bumpkin'), true);
  assert.equal(wordCovers('bumpkin', 'bumpkins'), false);
  assert.equal(wordCovers('bumpkin', 'pumpkin'), false);
  assert.equal(wordCovers('bumpkin', 'bumpkin hill', 'Bumpkin Hill'), false);
  // It asks about that word only, whatever else is retired
  assert.equal(wordCovers('bumpkin', RETIRED_WORDS[0].word), false);
});

test('two meanings are the same by part of speech and definition', () => {
  assert.equal(sameMeaning('n', 'a thing', 'n', ' A Thing '), true);
  assert.equal(sameMeaning('a', 'odd', 's', 'odd'), true);
  assert.equal(sameMeaning('n', 'a thing', 'v', 'a thing'), false);
  assert.equal(sameMeaning('n', 'a thing', 'n', 'another thing'), false);
});

// ---------------------------------------------------------------- the filter on a drawn pool

const pool = [
  { senseId: 1, strategy: 'level3_sibling' },
  { senseId: 2, strategy: 'level3_sibling' },
  { senseId: 3, strategy: 'level3_sibling' },
  { senseId: 4, strategy: 'level3_cousin' },
  { senseId: 5, strategy: 'level3_cousin' },
];

test('a pool in play is the stored pool without what has been retired since, in the same order', () => {
  const retired = new Set([2, 4]);
  assert.deepEqual(
    poolInPlay(pool, entry => entry.senseId, senseId => retired.has(senseId)).map(entry => entry.senseId),
    [1, 3, 5]
  );
});

test('with nothing retired the pool is as it was stored', () => {
  assert.deepEqual(poolInPlay(pool, entry => entry.senseId, () => false), pool);
});

test('the filter uses the decisions in force', () => {
  useRetirementDecisions(decisionsFromRows([row({ retired_sense_ids: [1, 5] })]));
  assert.deepEqual(poolInPlay(pool, entry => entry.senseId, isRetiredSense).map(entry => entry.senseId), [2, 3, 4]);
  assert.deepEqual(poolInPlay([7, 1, 8, 5], senseId => senseId, isRetiredSense), [7, 8]);
});

test('a pool can supply as many wrong answers as its tiers allow, up to three', () => {
  assert.equal(mostDrawable(['a', 'a', 'a', 'a']), 3);
  assert.equal(mostDrawable(['a', 'a']), 2);
  assert.equal(mostDrawable([]), 0);
  assert.equal(mostDrawable(['a', 'b', 'c']), 3);
});

test('a tier that may supply only one does not make up the three on its own', () => {
  // A look-alike tier supplies at most one of a question's wrong answers
  assert.equal(mostDrawable(['level4_lookalike', 'level4_lookalike', 'level4_lookalike']), 1);
  assert.equal(mostDrawable(['level4_lookalike', 'level4_lookalike', 'x', 'x']), 3);
  assert.equal(mostDrawable(['level4_lookalike', 'level4_lookalike', 'x']), 2);
});

test('a pool left short by a retirement can no longer supply three', () => {
  const short = [{ senseId: 1, strategy: 'a' }, { senseId: 2, strategy: 'a' }, { senseId: 3, strategy: 'a' }];
  assert.equal(mostDrawable(short.map(entry => entry.strategy)), 3);
  const after = poolInPlay(short, entry => entry.senseId, senseId => senseId === 2);
  assert.equal(mostDrawable(after.map(entry => entry.strategy)), 2);
});

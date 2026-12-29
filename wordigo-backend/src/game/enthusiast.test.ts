/**
 * Tests for placement, the vocabulary estimate and ranks. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PLACEMENT_BANDS, placementBand } from './placement';
import {
  estimateVocabulary,
  knownShare,
  vocabularyShareText,
  MIN_ANSWERS_FOR_ESTIMATE,
} from './vocabulary';
import { RANKS, standingFor } from './ranks';

// --- Placement ---

test('placement asks one word from each band, easiest first', () => {
  assert.deepEqual(PLACEMENT_BANDS, [1, 2, 3, 4, 5]);
});

test('placement starts a player one level up for each word they knew', () => {
  assert.equal(placementBand([true, true, true, false, false]), 3);
  assert.equal(placementBand([true, true, true, true, true]), 5);
  assert.equal(placementBand([true, false, false, false, false]), 1);
  // A slip on an easy word does not put a strong player at the bottom
  assert.equal(placementBand([false, true, true, true, true]), 4);
});

test('placement never starts below the first level, whatever happened', () => {
  assert.equal(placementBand([false, false, false, false, false]), 1);
  assert.equal(placementBand([]), 1);
});

// --- The vocabulary estimate ---

const WORDS_BY_BAND = [6000, 6000, 13000, 4000, 15000]; // 44,000 in all

test('lucky guesses are taken out of the share known', () => {
  assert.equal(knownShare(10, 10), 1);
  assert.equal(knownShare(25, 100), 0, 'one in four right is what guessing gets');
  assert.equal(knownShare(10, 100), 0, 'worse than guessing is still nothing known, not less than nothing');
  assert.ok(Math.abs(knownShare(70, 100) - 0.6) < 1e-9);
  assert.equal(knownShare(0, 0), 0);
});

test('there is no figure until enough words have been answered', () => {
  const early = estimateVocabulary([{ band: 1, answered: 10, right: 10 }], WORDS_BY_BAND);
  assert.equal(early.ready, false);
  assert.equal(early.estimate, 0);
  assert.equal(early.answersNeeded, MIN_ANSWERS_FOR_ESTIMATE - 10);
  assert.equal(early.outOf, 44000);
});

test('someone who gets everything right at every band knows about all the words', () => {
  const records = [1, 2, 3, 4, 5].map(band => ({ band, answered: 20, right: 20 }));
  const estimate = estimateVocabulary(records, WORDS_BY_BAND);
  assert.equal(estimate.ready, true);
  assert.equal(estimate.estimate, 44000);
  assert.ok(estimate.knownShareByBand.every(entry => entry.share === 1 && entry.fromOwnAnswers));
});

test('someone guessing throughout knows about none', () => {
  const records = [1, 2, 3, 4, 5].map(band => ({ band, answered: 40, right: 10 }));
  assert.equal(estimateVocabulary(records, WORDS_BY_BAND).estimate, 0);
});

test('each band counts for as many words as it holds', () => {
  // Everything right at bands 1 to 3, pure guessing at 4 and 5
  const records = [
    { band: 1, answered: 20, right: 20 },
    { band: 2, answered: 20, right: 20 },
    { band: 3, answered: 20, right: 20 },
    { band: 4, answered: 20, right: 5 },
    { band: 5, answered: 20, right: 5 },
  ];
  assert.equal(estimateVocabulary(records, WORDS_BY_BAND).estimate, 25000);
});

test('a band not yet tried is taken to be less well known than the one below it', () => {
  const records = [
    { band: 1, answered: 20, right: 20 },
    { band: 2, answered: 20, right: 20 },
  ];
  const estimate = estimateVocabulary(records, WORDS_BY_BAND);
  const shares = estimate.knownShareByBand.map(entry => entry.share);

  assert.deepEqual(estimate.knownShareByBand.map(entry => entry.fromOwnAnswers), [true, true, false, false, false]);
  assert.ok(shares[2] < shares[1] && shares[3] < shares[2] && shares[4] < shares[3], shares.join(' '));
  // ...so the figure is well short of "all of them"
  assert.ok(estimate.estimate > 12000 && estimate.estimate < 30000, String(estimate.estimate));
});

test('a band with only a couple of answers borrows from its neighbours', () => {
  const records = [
    { band: 3, answered: 30, right: 30 },
    { band: 1, answered: 2, right: 0 }, // two unlucky answers must not read as "knows no easy words"
  ];
  const estimate = estimateVocabulary(records, WORDS_BY_BAND);
  assert.equal(estimate.knownShareByBand[0].fromOwnAnswers, false);
  assert.equal(estimate.knownShareByBand[0].share, 1, 'easier words are known at least as often as harder ones');
});

test('the figure is rounded, so it does not pretend to precision', () => {
  const records = [1, 2, 3, 4, 5].map(band => ({ band, answered: 23, right: 17 }));
  assert.equal(estimateVocabulary(records, WORDS_BY_BAND).estimate % 500, 0);
});

test('the text to share says it is rough and names no figure it does not have', () => {
  const records = [1, 2, 3, 4, 5].map(band => ({ band, answered: 20, right: 20 }));
  const text = vocabularyShareText(estimateVocabulary(records, WORDS_BY_BAND), 'https://example.test');
  assert.match(text, /about 44,000 of the 44,000 words/);
  assert.match(text, /rough estimate, from 100 answers/);
  assert.match(text, /https:\/\/example\.test$/);
});

// --- Ranks ---

test('the ladder starts at nothing and only climbs', () => {
  assert.equal(RANKS[0].from, 0);
  for (let i = 1; i < RANKS.length; i++) {
    assert.ok(RANKS[i].from > RANKS[i - 1].from, RANKS[i].name);
  }
  assert.equal(new Set(RANKS.map(rank => rank.name)).size, RANKS.length);
});

test('points earn the highest rank reached, and say what is next', () => {
  assert.equal(standingFor(0).rank.name, 'neophyte');
  assert.equal(standingFor(249).rank.name, 'neophyte');
  assert.equal(standingFor(250).rank.name, 'abecedarian');
  assert.equal(standingFor(5000).rank.name, 'logophile');

  const standing = standingFor(1200);
  assert.equal(standing.rank.name, 'wordmonger');
  assert.deepEqual(standing.next && { name: standing.next.rank.name, pointsToGo: standing.next.pointsToGo }, { name: 'verbalist', pointsToGo: 1300 });
});

test('the top rank has nothing above it, and odd input is treated as no points', () => {
  assert.equal(standingFor(10_000_000).rank.name, RANKS[RANKS.length - 1].name);
  assert.equal(standingFor(10_000_000).next, null);
  assert.equal(standingFor(-5).rank.name, 'neophyte');
  assert.equal(standingFor(NaN).rank.name, 'neophyte');
});

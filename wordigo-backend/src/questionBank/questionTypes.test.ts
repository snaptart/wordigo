/**
 * Tests for the question types beyond the classic one: what each is made of,
 * and the rules that keep each fair. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Lexicon, LexSense, LexiconData } from './lexicon';
import { createRng, DistractorPick } from './distractors';
import {
  buildWordQuestion,
  buildAntonymQuestion,
  buildNotMeaningQuestion,
  sameWordFamily,
  definitionsNearlyTheSame,
  isRomanNumeral,
  isQuestionType,
  STRATEGY_TRUE_SENSE,
} from './questionTypes';

// --- A small dictionary to build questions from ---

let nextSenseId = 1;

function sense(wordId: number, synsetId: number, lemma: string, cased: string | null = null): LexSense {
  return {
    senseId: nextSenseId++,
    wordId,
    synsetId,
    lemma,
    cased,
    senseNumber: 1,
    tagCount: 0,
    band: 3,
    difficultyScore: 50,
    wordInDefinition: false,
  };
}

const NOUN_ARTIFACT = 6;
const NOUN_ACT = 4;
const ADJ = 0;

function buildLexicon(): { lexicon: Lexicon; find: (lemma: string, synsetId: number) => LexSense } {
  const data: LexiconData = {
    synsets: [
      // Vehicles: 100 is "car", whose other word "machine" also means 101
      { synsetId: 100, pos: 'n', definition: 'a motor vehicle with four wheels for carrying passengers', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 101, pos: 'n', definition: 'any mechanical or electrical device that transmits energy', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 102, pos: 'n', definition: 'a large vehicle for carrying heavy loads by road', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 103, pos: 'n', definition: 'a vehicle carrying many passengers along a fixed route', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 104, pos: 'n', definition: 'a covered vehicle for moving goods or small groups of people', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 105, pos: 'n', definition: 'a conveyance that transports people or objects', lexdomainId: NOUN_ARTIFACT },

      // Temperature adjectives: hot (200) against cold (201)
      { synsetId: 200, pos: 'a', definition: 'having a high temperature or giving off great heat', lexdomainId: ADJ },
      { synsetId: 201, pos: 'a', definition: 'having a low or inadequate temperature', lexdomainId: ADJ },
      { synsetId: 202, pos: 's', definition: 'extremely cold in a way that numbs the body', lexdomainId: ADJ },
      { synsetId: 203, pos: 's', definition: 'pleasantly and moderately warm to the touch', lexdomainId: ADJ },
      { synsetId: 204, pos: 's', definition: 'seasoned strongly with pungent spices', lexdomainId: ADJ },
      { synsetId: 205, pos: 'a', definition: 'occupying a great deal of physical space', lexdomainId: ADJ },
      { synsetId: 206, pos: 'a', definition: 'moving or able to move at great speed', lexdomainId: ADJ },
      { synsetId: 207, pos: 'a', definition: 'being eight more than fifty', lexdomainId: ADJ },

      // "clew" has three meanings (300, 301, 302); 303 is a sibling of the first
      { synsetId: 300, pos: 'n', definition: 'a ball of yarn or cord or thread', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 301, pos: 'n', definition: 'evidence that helps to solve a problem', lexdomainId: NOUN_ACT },
      { synsetId: 302, pos: 'n', definition: 'a lower corner of a square sail', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 303, pos: 'n', definition: 'a length of yarn wound loosely into a coil', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 304, pos: 'n', definition: 'something wound or rolled into a round shape', lexdomainId: NOUN_ARTIFACT },
      // Unrelated nouns in another domain, to be odd ones out
      { synsetId: 310, pos: 'n', definition: 'the act of travelling from one place to another', lexdomainId: NOUN_ACT },
      { synsetId: 311, pos: 'n', definition: 'the act of dividing something into equal parts', lexdomainId: NOUN_ACT },
      { synsetId: 312, pos: 'n', definition: 'the act of rising upward into the air', lexdomainId: NOUN_ACT },
      // A word with only two meanings
      { synsetId: 320, pos: 'n', definition: 'a small boat propelled by oars or paddles', lexdomainId: NOUN_ARTIFACT },
      { synsetId: 321, pos: 'n', definition: 'a contest of speed between rowing crews', lexdomainId: NOUN_ACT },
    ],
    senses: [
      sense(1, 100, 'car'), sense(2, 100, 'machine'), sense(2, 101, 'machine'),
      sense(3, 102, 'truck'), sense(4, 103, 'bus'), sense(5, 104, 'van'), sense(6, 105, 'vehicle'),

      sense(10, 200, 'hot'), sense(12, 200, 'sizzling'),
      sense(11, 201, 'cold'), sense(13, 202, 'frigid'),
      sense(14, 203, 'warm'), sense(15, 204, 'spicy'), sense(16, 205, 'large'), sense(17, 206, 'fast'),
      sense(18, 207, 'lviii'),

      sense(20, 300, 'clew'), sense(20, 301, 'clew'), sense(20, 302, 'clew'),
      sense(21, 303, 'skein'), sense(22, 304, 'ball'),
      sense(23, 310, 'travel'), sense(24, 311, 'division'), sense(25, 312, 'ascent'),
      sense(30, 320, 'skiff'), sense(30, 321, 'skiff'),
    ],
    links: [
      // The vehicles all have "vehicle" above them
      ...[100, 102, 103, 104].flatMap(id => [
        { from: id, to: 105, link: 'hypernym' },
        { from: 105, to: id, link: 'hyponym' },
      ]),
      // frigid is a kind of cold; warm is a kind of hot
      { from: 201, to: 202, link: 'similar' }, { from: 202, to: 201, link: 'similar' },
      { from: 200, to: 203, link: 'similar' }, { from: 203, to: 200, link: 'similar' },
      // clew (300) and skein (303) are both kinds of ball (304)
      { from: 300, to: 304, link: 'hypernym' }, { from: 304, to: 300, link: 'hyponym' },
      { from: 303, to: 304, link: 'hypernym' }, { from: 304, to: 303, link: 'hyponym' },
    ],
    wordLinks: [
      { fromWord: 10, fromSynset: 200, toWord: 11, toSynset: 201, link: 'antonym' },
      { fromWord: 11, fromSynset: 201, toWord: 10, toSynset: 200, link: 'antonym' },
    ],
  };

  const lexicon = new Lexicon(data);
  const find = (lemma: string, synsetId: number) =>
    lexicon.synsets.get(synsetId)!.members.find(member => member.lemma === lemma)!;

  return { lexicon, find };
}

const pickOf = (lexicon: Lexicon, target: LexSense, strategy = 'level3_sibling'): DistractorPick => ({
  synset: lexicon.synsets.get(target.synsetId)!,
  sense: target,
  strategy,
});

// --- Which word is this? ---

test('a word for the same meaning is never offered as a wrong word', () => {
  const { lexicon, find } = buildLexicon();
  const car = find('car', 100);

  // "machine" is another word for a car, so "any mechanical device", shown as "machine", cannot be a wrong answer
  const classicPool = [
    pickOf(lexicon, find('machine', 101)),
    pickOf(lexicon, find('truck', 102)),
    pickOf(lexicon, find('bus', 103)),
    pickOf(lexicon, find('van', 104)),
  ];

  const question = buildWordQuestion(lexicon, car, classicPool)!;
  assert.deepEqual(question.pool.map(pick => pick.sense.lemma), ['truck', 'bus', 'van']);
  assert.deepEqual(question.answers, [], 'the word itself is the answer');
});

test('a word that appears in the definition is not offered: it would read as a hint', () => {
  const { lexicon, find } = buildLexicon();
  const car = find('car', 100);

  // The definition of "car" says "vehicle"
  const classicPool = [
    pickOf(lexicon, find('vehicle', 105), 'level4_hypernym'),
    pickOf(lexicon, find('truck', 102)),
    pickOf(lexicon, find('bus', 103)),
    pickOf(lexicon, find('van', 104)),
  ];

  const question = buildWordQuestion(lexicon, car, classicPool)!;
  assert.equal(question.pool.some(pick => pick.sense.lemma === 'vehicle'), false);
});

test('a word whose own definition says the same thing is not offered', () => {
  assert.equal(definitionsNearlyTheSame('a strong sexual desire', 'a feeling of strong sexual desire'), true);
  assert.equal(definitionsNearlyTheSame('roll into a ball', 'form into a ball by winding or rolling'), false);
  assert.equal(definitionsNearlyTheSame('a large vehicle for carrying heavy loads by road', 'a vehicle carrying many passengers along a fixed route'), false);
  assert.equal(definitionsNearlyTheSame('a young dog', 'a young cat'), false);
  assert.equal(definitionsNearlyTheSame('the act of travelling', 'travelling'), false, 'one word in common is not enough to judge by');
});

test('with too few fair words left there is no question', () => {
  const { lexicon, find } = buildLexicon();
  const classicPool = [
    pickOf(lexicon, find('machine', 101)),
    pickOf(lexicon, find('truck', 102)),
    pickOf(lexicon, find('bus', 103)),
  ];
  assert.equal(buildWordQuestion(lexicon, find('car', 100), classicPool), null);
});

// --- Pick the opposite ---

test('the answer is the antonym, and nothing on its side is a wrong answer', () => {
  const { lexicon, find } = buildLexicon();
  const question = buildAntonymQuestion(lexicon, find('hot', 200), 1, createRng(3))!;

  assert.deepEqual(question.answers.map(answer => answer.lemma), ['cold']);

  const offered = question.pool.map(pick => pick.sense.lemma);
  assert.equal(offered.includes('cold'), false, 'the answer is not also a wrong option');
  assert.equal(offered.includes('frigid'), false, 'a kind of cold is an opposite too');
  assert.equal(offered.includes('hot'), false);
  assert.ok(offered.length >= 3, `needs three wrong options, got ${offered.join(', ')}`);
});

test('a number in Roman numerals is not offered as a word', () => {
  const { lexicon, find } = buildLexicon();
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const question = buildAntonymQuestion(lexicon, find('hot', 200), 1, createRng(seed))!;
    assert.equal(question.pool.some(pick => pick.sense.lemma === 'lviii'), false);
  }
  assert.equal(isRomanNumeral('lviii', 'being eight more than fifty'), true);
  assert.equal(isRomanNumeral('mild', 'moderate in type or degree or effect'), false);
  assert.equal(isRomanNumeral('mix', 'a commercially prepared mixture of dry ingredients'), false);
});

test('at the hard end one wrong option is a synonym, and only there', () => {
  const { lexicon, find } = buildLexicon();
  const hot = find('hot', 200);

  const hard = buildAntonymQuestion(lexicon, hot, 5, createRng(3))!;
  const synonyms = hard.pool.filter(pick => pick.strategy === 'level5_synonym');
  assert.deepEqual(synonyms.map(pick => pick.sense.lemma), ['sizzling']);
  assert.equal(hard.pool[0].strategy, 'level5_synonym', 'the synonym tier comes first, so a draw takes from it');

  const easy = buildAntonymQuestion(lexicon, hot, 1, createRng(3))!;
  assert.equal(easy.pool.some(pick => pick.strategy.endsWith('_synonym')), false);
});

test('a word with no antonym in this meaning gets no question', () => {
  const { lexicon, find } = buildLexicon();
  assert.equal(buildAntonymQuestion(lexicon, find('large', 205), 2, createRng(1)), null);
});

test('pairs that answer themselves are recognised', () => {
  assert.equal(sameWordFamily('happy', 'unhappy'), true);
  assert.equal(sameWordFamily('legal', 'illegal'), true);
  assert.equal(sameWordFamily('scented', 'scentless'), true);
  assert.equal(sameWordFamily('spirited', 'spiritless'), true);
  assert.equal(sameWordFamily('hot', 'cold'), false);
  assert.equal(sameWordFamily('concentricity', 'eccentricity'), false);
  assert.equal(sameWordFamily('perihelion', 'aphelion'), false);
});

// --- Which is not a meaning? ---

test('three real meanings and an odd one out that is clearly not one', () => {
  const { lexicon, find } = buildLexicon();
  const clew = find('clew', 300);

  const question = buildNotMeaningQuestion(lexicon, clew, 4, createRng(5))!;

  // The other real meanings, labelled as such
  assert.deepEqual(question.pool.map(pick => pick.synset.synsetId).sort(), [301, 302]);
  assert.ok(question.pool.every(pick => pick.strategy === STRATEGY_TRUE_SENSE && pick.sense.lemma === 'clew'));

  // The odd ones out are not meanings of the word, nor close to one
  assert.ok(question.answers.length > 0);
  const oddSynsets = question.answers.map(answer => answer.synsetId);
  for (const own of [300, 301, 302]) assert.equal(oddSynsets.includes(own), false);
  assert.equal(oddSynsets.includes(303), false, 'a sibling of a real meaning is too close to call');
  assert.equal(oddSynsets.includes(304), false, 'the more general term is too close to call');
});

test('it is only asked at band 4 and above, and only of words with three meanings', () => {
  const { lexicon, find } = buildLexicon();
  assert.equal(buildNotMeaningQuestion(lexicon, find('clew', 300), 3, createRng(5)), null);
  assert.equal(buildNotMeaningQuestion(lexicon, find('skiff', 320), 4, createRng(5)), null);
  assert.ok(buildNotMeaningQuestion(lexicon, find('clew', 300), 5, createRng(5)));
});

// --- The type names ---

test('only known question types are accepted', () => {
  for (const type of ['definition', 'word', 'not_meaning', 'antonym']) assert.equal(isQuestionType(type), true, type);
  for (const type of ['blank', '', null, 3]) assert.equal(isQuestionType(type), false, String(type));
});

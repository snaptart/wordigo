/**
 * Tests for the optional question collections: named people and places.
 * Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  properNounCollection,
  nameGivenAwayBy,
  isUsableProperName,
  sanitizeExtraCollections,
} from './curation';
import { Lexicon, LexSense } from './lexicon';
import { createRng } from './distractors';
import { buildProperIndex, pickProperDistractors } from './properNouns';
import { generateQuestionBank } from './generator';

test('only dated people and earthly places join the optional collections', () => {
  const person = { lexdomainName: 'noun.person', classNames: ['composer'], band: 3 };

  assert.equal(properNounCollection({ ...person, definition: 'French composer and exponent of Impressionism (1875-1937)' }), 'people');
  assert.equal(properNounCollection({ ...person, definition: 'Greek mathematician and astronomer (276-194 BC)' }), 'people');
  // No dates: a deity or a fictional character, not a historical person
  assert.equal(
    properNounCollection({ ...person, classNames: ['hindu deity'], definition: 'the sustainer; a Hindu divinity worshipped as the preserver of worlds' }),
    null
  );

  const place = { lexdomainName: 'noun.location', classNames: ['city'], band: 2, definition: 'the chief port and second largest city of Chile' };
  assert.equal(properNounCollection(place), 'places');
  assert.equal(properNounCollection({ ...place, lexdomainName: 'noun.object', classNames: ['river'] }), 'places');
  assert.equal(properNounCollection({ ...place, lexdomainName: 'noun.object', classNames: ['constellation'] }), null);
  assert.equal(properNounCollection({ ...place, lexdomainName: 'noun.group', classNames: ['organization'] }), null);
});

test('a name is given away by its distinctive part, not by words like "river"', () => {
  assert.equal(nameGivenAwayBy('Blue Nile', 'a headstream of the Nile'), true);
  assert.equal(nameGivenAwayBy('South Korea', 'a republic in the southern half of the Korean Peninsula'), true);
  assert.equal(nameGivenAwayBy('Susquehanna River', 'a river in the northeastern United States'), false);
  assert.equal(nameGivenAwayBy('Maurice Ravel', 'French composer and exponent of Impressionism (1875-1937)'), false);
});

test('initialisms and long descriptive aliases are not shown as names', () => {
  assert.equal(isUsableProperName('Maurice Ravel'), true);
  assert.equal(isUsableProperName('E. T. A. Hoffmann'), true);
  assert.equal(isUsableProperName('CIRA'), false);
  assert.equal(isUsableProperName('President of the United States of America'), false);
  assert.equal(isUsableProperName('tropics'), false);
});

test('only known optional collections are accepted from the client', () => {
  assert.deepEqual(sanitizeExtraCollections(['people', 'places']), ['people', 'places']);
  assert.deepEqual(sanitizeExtraCollections(['people', 'people', 'general', 'dragons', 7]), ['people']);
  assert.deepEqual(sanitizeExtraCollections('people'), []);
  assert.deepEqual(sanitizeExtraCollections(undefined), []);
});

// --- A small hand-built dictionary of names ---

let nextSenseId = 1;
function sense(wordId: number, synsetId: number, lemma: string, extra: Partial<LexSense> = {}): LexSense {
  return {
    senseId: nextSenseId++,
    wordId,
    synsetId,
    lemma,
    cased: null,
    senseNumber: 1,
    tagCount: null,
    band: 3,
    difficultyScore: 50,
    wordInDefinition: false,
    ...extra,
  };
}

/**
 * Composers (class 300): Ravel, Mahler, Satie, Grieg. A pianist (class 301).
 * Both classes are kinds of musician (310). Tokyo, Lagos, Massawa and
 * Hachioji are cities (320); the Volga and the Blue Nile are rivers (321).
 * Hachioji's definition mentions "Tokyo".
 */
function namesLexicon(): Lexicon {
  nextSenseId = 1;
  const PERSON = 1;
  const LOCATION = 2;
  const OBJECT = 3;
  const named = (wordId: number, synsetId: number, name: string) =>
    sense(wordId, synsetId, name.toLowerCase(), { cased: name });

  return new Lexicon({
    lexdomainNames: new Map([[PERSON, 'noun.person'], [LOCATION, 'noun.location'], [OBJECT, 'noun.object']]),
    synsets: [
      { synsetId: 300, pos: 'n', definition: 'someone who composes music as a profession', lexdomainId: PERSON },
      { synsetId: 301, pos: 'n', definition: 'a person who plays the piano', lexdomainId: PERSON },
      { synsetId: 310, pos: 'n', definition: 'an artist who performs or writes music', lexdomainId: PERSON },
      { synsetId: 320, pos: 'n', definition: 'a large and densely populated urban area', lexdomainId: LOCATION },
      { synsetId: 321, pos: 'n', definition: 'a large natural stream of water', lexdomainId: OBJECT },
      { synsetId: 330, pos: 'n', definition: 'French composer and exponent of Impressionism (1875-1937)', lexdomainId: PERSON },
      { synsetId: 331, pos: 'n', definition: 'Austrian composer and conductor (1860-1911)', lexdomainId: PERSON },
      { synsetId: 332, pos: 'n', definition: 'French composer noted for his experimentalism (1866-1925)', lexdomainId: PERSON },
      { synsetId: 333, pos: 'n', definition: 'Norwegian composer whose work was often inspired by folk music (1843-1907)', lexdomainId: PERSON },
      { synsetId: 334, pos: 'n', definition: 'German pianist noted for her interpretations of Chopin (1819-1896)', lexdomainId: PERSON },
      { synsetId: 335, pos: 'n', definition: 'the capital and largest city of Japan', lexdomainId: LOCATION },
      { synsetId: 336, pos: 'n', definition: 'chief port and economic center of Nigeria', lexdomainId: LOCATION },
      { synsetId: 337, pos: 'n', definition: 'a Russian waterway; the longest in Europe', lexdomainId: OBJECT },
      { synsetId: 338, pos: 'n', definition: 'a headstream of the Nile', lexdomainId: OBJECT },
      { synsetId: 339, pos: 'n', definition: 'an Ethiopian city on the shore of the Red Sea', lexdomainId: LOCATION },
      { synsetId: 340, pos: 'n', definition: 'an industrial suburb to the west of Tokyo', lexdomainId: LOCATION },
    ],
    senses: [
      sense(400, 300, 'composer'),
      sense(401, 301, 'pianist'),
      sense(402, 310, 'musician'),
      sense(403, 320, 'city'),
      sense(404, 321, 'river'),
      named(410, 330, 'Ravel'), named(411, 330, 'Maurice Ravel'),
      named(412, 331, 'Gustav Mahler'),
      named(413, 332, 'Erik Satie'),
      named(414, 333, 'Edvard Grieg'),
      named(415, 334, 'Clara Schumann'),
      named(416, 335, 'Edo'), named(417, 335, 'Tokyo'),
      named(418, 336, 'Lagos'),
      named(419, 337, 'Volga'),
      named(420, 338, 'Blue Nile'),
      named(421, 339, 'Massawa'),
      named(422, 340, 'Hachioji'),
    ],
    links: [
      { from: 300, to: 310, link: 'hypernym' }, { from: 310, to: 300, link: 'hyponym' },
      { from: 301, to: 310, link: 'hypernym' }, { from: 310, to: 301, link: 'hyponym' },
      ...[330, 331, 332, 333].map(id => ({ from: id, to: 300, link: 'instance hypernym' })),
      { from: 334, to: 301, link: 'instance hypernym' },
      ...[335, 336, 339, 340].map(id => ({ from: id, to: 320, link: 'instance hypernym' })),
      ...[337, 338].map(id => ({ from: id, to: 321, link: 'instance hypernym' })),
    ],
  });
}

test('an entity is shown by its best-known name', () => {
  const index = buildProperIndex(namesLexicon());

  // A person's full name, not the bare surname
  assert.equal(index.bySynset.get(330)!.name, 'Maurice Ravel');
  // The name other definitions use, not the alias that sorts first
  assert.equal(index.bySynset.get(335)!.name, 'Tokyo');
  // Dropped rather than shown under a name its own definition contains
  assert.equal(index.bySynset.has(338), false);
  assert.equal(index.rejectedByReason['definition gives the name away'], 1);

  assert.equal(index.bySynset.get(330)!.collection, 'people');
  assert.equal(index.bySynset.get(337)!.collection, 'places');
});

test('a pool of names keeps to the same collection and puts the same kind first', () => {
  const lexicon = namesLexicon();
  const index = buildProperIndex(lexicon);
  const ravel = index.bySynset.get(330)!;

  const pool = pickProperDistractors(lexicon, index, ravel, 4, createRng(1), 8);

  // The three other composers, then the pianist as a related kind
  assert.deepEqual(pool.slice(0, 3).map(p => p.synset.synsetId).sort(), [331, 332, 333]);
  assert.deepEqual(pool.slice(3).map(p => p.synset.synsetId), [334]);
  assert.equal(pool[3].strategy, 'level4_related_kind');
});

test('hard questions about a person offer others of the same kind', () => {
  const lexicon = namesLexicon();
  const index = buildProperIndex(lexicon);
  const ravel = index.bySynset.get(330)!;

  const picks = pickProperDistractors(lexicon, index, ravel, 4, createRng(1));
  assert.deepEqual(picks.map(p => p.synset.synsetId).sort(), [331, 332, 333]);
  assert.ok(picks.every(p => p.strategy === 'level4_same_kind'));
});

test('wrong answers for a name never leave its collection or name the answer', () => {
  const lexicon = namesLexicon();
  const index = buildProperIndex(lexicon);
  const tokyo = index.bySynset.get(335)!;

  for (let level = 1; level <= 5; level++) {
    for (let seed = 1; seed <= 20; seed++) {
      const picks = pickProperDistractors(lexicon, index, tokyo, level, createRng(seed));
      const where = `level ${level}, seed ${seed}`;

      assert.equal(picks.length, 3, where);
      for (const pick of picks) {
        assert.equal(index.bySynset.get(pick.synset.synsetId)?.collection, 'places', where);
        // "an industrial suburb to the west of Tokyo" would be a hint
        assert.notEqual(pick.synset.synsetId, 340, where);
      }
    }
  }
});

test('names are built only for the collections asked for, never as general questions', () => {
  const lexicon = namesLexicon();

  const { questions: everything, options } = generateQuestionBank(lexicon, { seed: 1 });
  const general = everything.filter(q => q.collection === 'general');
  assert.ok(general.every(q => /^[a-z]+$/.test(options.get(q.senseId)!.word)));
  assert.ok(everything.some(q => q.collection === 'people'));
  assert.ok(everything.some(q => q.collection === 'places'));

  const peopleOnly = generateQuestionBank(lexicon, { seed: 1, collections: ['people'] }).questions;
  assert.ok(peopleOnly.length > 0);
  assert.ok(peopleOnly.every(q => q.collection === 'people'));
});

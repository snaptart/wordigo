/**
 * Tests for difficulty bands from how common a word is, and for look-alike
 * wrong answers. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  corpusPoints,
  commonnessScore,
  bandForCommonness,
  wordEvidence,
  nameEvidence,
  BandCalculator,
  CommonnessEvidence,
  MAX_COMMONNESS,
} from './rarity';
import { lookalikeScore, sameWordFamily, editDistance, LookalikeIndex } from './lookalikes';
import { Lexicon, LexSense } from './lexicon';
import { pickDistractors, createRng, LookalikeFinder } from './distractors';
import { drawFromPool, drawCap, poolCap } from './draw';
import { generateQuestionBank } from './generator';
import { CURATION_RULES_VERSION } from './curation';

// --- Commonness score and bands ---

const none: CommonnessEvidence = { corpusCount: 0, inDictionary: false, broad: false, hasKnownRelative: false };

test('corpus count earns 0 to 4 points', () => {
  assert.deepEqual([0, 1, 2, 4, 5, 19, 20, 5000].map(corpusPoints), [0, 1, 2, 2, 3, 3, 4, 4]);
});

test('each kind of evidence adds to the score', () => {
  assert.equal(commonnessScore(none), 0);
  assert.equal(commonnessScore({ ...none, inDictionary: true }), 2);
  assert.equal(commonnessScore({ ...none, broad: true }), 1);
  assert.equal(commonnessScore({ ...none, hasKnownRelative: true }), 1);
  assert.equal(commonnessScore({ corpusCount: 100, inDictionary: true, broad: true, hasKnownRelative: true }), MAX_COMMONNESS);
});

test('the commoner the word, the lower the band', () => {
  assert.deepEqual([8, 7, 6, 5, 4, 3, 2, 1, 0].map(bandForCommonness), [1, 1, 1, 2, 2, 3, 3, 4, 5]);

  // More evidence never makes a word harder
  for (let score = 0; score < MAX_COMMONNESS; score++) {
    assert.ok(bandForCommonness(score + 1) <= bandForCommonness(score));
  }
});

test('the three words the review named land where they should', () => {
  // "book": frequent, in the dictionary, many senses
  assert.equal(bandForCommonness(commonnessScore({ corpusCount: 64, inDictionary: true, broad: true, hasKnownRelative: true })), 1);
  // "measles": not in the small corpus, but a word in general use
  assert.equal(bandForCommonness(commonnessScore({ ...none, inDictionary: true })), 3);
  // "aeronaut": no sign of use at all
  assert.equal(bandForCommonness(commonnessScore(none)), 5);
});

// --- Reading the evidence from the dictionary ---

let nextSenseId = 1;
function sense(wordId: number, synsetId: number, lemma: string, extra: Partial<LexSense> = {}): LexSense {
  return {
    senseId: nextSenseId++, wordId, synsetId, lemma,
    cased: null, senseNumber: 1, tagCount: null, band: 3, difficultyScore: 50, wordInDefinition: false,
    ...extra,
  };
}

function evidenceLexicon(): Lexicon {
  nextSenseId = 1;
  return new Lexicon({
    synsets: [
      { synsetId: 1, pos: 'n', definition: 'a written work published in printed form', lexdomainId: 1 },
      { synsetId: 2, pos: 'v', definition: 'arrange for and reserve in advance', lexdomainId: 1 },
      { synsetId: 3, pos: 'n', definition: 'a record in which commercial accounts are kept', lexdomainId: 1 },
      { synsetId: 4, pos: 'n', definition: 'an acute and contagious viral disease', lexdomainId: 1 },
      { synsetId: 5, pos: 'n', definition: 'someone who operates an aircraft', lexdomainId: 1 },
      { synsetId: 6, pos: 'a', definition: 'relevant and appropriate', lexdomainId: 1 },
      { synsetId: 7, pos: 'n', definition: 'pertinence by virtue of a close relation', lexdomainId: 1 },
      { synsetId: 8, pos: 'n', definition: 'a republic in western Europe', lexdomainId: 1 },
      { synsetId: 9, pos: 'n', definition: 'a river in northern Siberia', lexdomainId: 1 },
      { synsetId: 10, pos: 'n', definition: 'a region of western Europe', lexdomainId: 1 },
    ],
    senses: [
      sense(100, 1, 'book', { tagCount: 46 }),
      sense(100, 2, 'book', { tagCount: 15 }),
      sense(100, 3, 'book', { tagCount: 3, senseNumber: 2 }),
      sense(101, 4, 'measles'),
      sense(102, 5, 'aeronaut'),
      sense(103, 6, 'germane', { tagCount: 1 }),
      sense(104, 7, 'germaneness'),
      sense(105, 8, 'france', { cased: 'France', tagCount: 30 }),
      sense(106, 9, 'ob', { cased: 'Ob' }),
    ],
    links: [10, 11, 12, 13, 14].map(to => ({ from: 8, to, link: 'part meronym' })),
    wordLinks: [
      { fromWord: 104, fromSynset: 7, toWord: 103, toSynset: 6, link: 'derivation' },
      { fromWord: 103, fromSynset: 6, toWord: 104, toSynset: 7, link: 'derivation' },
    ],
    ipaByWord: new Map([['book', '/bʊk/'], ['france', '/fɹæns/']]),
    syllableCountByWord: new Map([['measles', 2]]),
  });
}

const firstSenseOf = (lexicon: Lexicon, lemma: string): LexSense => {
  for (const candidate of lexicon.allSenses()) {
    if (candidate.lemma === lemma) return candidate;
  }
  throw new Error(`no sense for ${lemma}`);
};

test("a word's corpus count is the total over all its meanings", () => {
  const lexicon = evidenceLexicon();
  const evidence = wordEvidence(lexicon, firstSenseOf(lexicon, 'book'));
  assert.deepEqual(evidence, { corpusCount: 64, inDictionary: true, broad: true, hasKnownRelative: false });
});

test('being in either pronouncing dictionary counts', () => {
  const lexicon = evidenceLexicon();
  assert.equal(wordEvidence(lexicon, firstSenseOf(lexicon, 'measles')).inDictionary, true); // CMUdict only
  assert.equal(wordEvidence(lexicon, firstSenseOf(lexicon, 'aeronaut')).inDictionary, false);
});

test('a word derived from an attested word has a known relative; the reverse is not assumed', () => {
  const lexicon = evidenceLexicon();
  // germaneness <- germane (seen in the corpus)
  assert.equal(wordEvidence(lexicon, firstSenseOf(lexicon, 'germaneness')).hasKnownRelative, true);
  // germane's only relative is germaneness, which nothing attests
  assert.equal(wordEvidence(lexicon, firstSenseOf(lexicon, 'germane')).hasKnownRelative, false);
});

test('bands follow the evidence, and a word has one band however it is reached', () => {
  const lexicon = evidenceLexicon();
  const bands = new BandCalculator(lexicon);

  assert.equal(bands.ofWord(firstSenseOf(lexicon, 'book')), 1);
  assert.equal(bands.ofWord(firstSenseOf(lexicon, 'measles')), 3);
  assert.equal(bands.ofWord(firstSenseOf(lexicon, 'germaneness')), 4);
  assert.equal(bands.ofWord(firstSenseOf(lexicon, 'aeronaut')), 5);

  // Every meaning of "book" gets the word's band
  const bookSenses = Array.from(lexicon.allSenses()).filter(candidate => candidate.lemma === 'book');
  assert.deepEqual(bookSenses.map(candidate => bands.ofWord(candidate)), [1, 1, 1]);
});

test('a name is judged by how much the dictionary itself says about it', () => {
  const lexicon = evidenceLexicon();
  const france = lexicon.synsets.get(8)!;
  const ob = lexicon.synsets.get(9)!;

  assert.deepEqual(nameEvidence(lexicon, france, 200), { corpusCount: 230, inDictionary: true, broad: true, hasKnownRelative: false });
  assert.deepEqual(nameEvidence(lexicon, ob, 0), none);

  const bands = new BandCalculator(lexicon);
  assert.equal(bands.ofName(france, 200), 1);
  assert.equal(bands.ofName(ob, 0), 5);
});

// --- Look-alikes ---

test('classic confusable pairs look alike', () => {
  const pairs: Array<[string, string]> = [
    ['prodigy', 'progeny'],
    ['affect', 'effect'],
    ['accept', 'except'],
    ['human', 'humane'],
    ['stationary', 'stationery'],
    ['ingenious', 'ingenuous'],
    ['complement', 'compliment'],
    ['allusion', 'illusion'],
    ['wander', 'wonder'],
    ['aeronaut', 'astronaut'],
  ];

  for (const [a, b] of pairs) {
    assert.ok(lookalikeScore(a, b) > 0, `${a} / ${b}`);
    assert.equal(lookalikeScore(a, b), lookalikeScore(b, a), `${a} / ${b} is symmetric`);
  }
});

test('two forms of one word are not look-alikes', () => {
  const pairs: Array<[string, string]> = [
    ['baked', 'baker'],
    ['moral', 'morals'],
    ['amused', 'amuses'],
    ['insurrectionist', 'insurrectionism'],
    ['lycanthropy', 'lycanthrope'],
    ['somniloquism', 'somniloquist'],
  ];

  for (const [a, b] of pairs) {
    assert.equal(sameWordFamily(a, b), true, `${a} / ${b}`);
    assert.equal(lookalikeScore(a, b), 0, `${a} / ${b}`);
  }
});

test('words that merely contain each other are still different words', () => {
  assert.equal(sameWordFamily('human', 'humane'), false);
  assert.equal(sameWordFamily('consul', 'consult'), false);
  assert.equal(sameWordFamily('stationary', 'stationery'), false);
});

test('unrelated, short or differently sized words do not look alike', () => {
  assert.equal(lookalikeScore('prodigy', 'prodigy'), 0);
  assert.equal(lookalikeScore('cat', 'cot'), 0);              // too short: every short word has neighbours
  assert.equal(lookalikeScore('prodigy', 'marzipan'), 0);
  assert.equal(lookalikeScore('prodigy', 'prodigality'), 0);   // lengths too far apart
  assert.equal(lookalikeScore('discover', 'dispirit'), 0);     // same start, too different inside
});

test('edit distance counts single-letter changes, and stops early past its limit', () => {
  assert.equal(editDistance('affect', 'effect'), 1);
  assert.equal(editDistance('prodigy', 'progeny'), 3);
  assert.equal(editDistance('human', 'humane'), 1);
  assert.equal(editDistance('abcdefgh', 'zyxwvuts', 2), 3);
});

test('the index finds look-alikes of the same part of speech, closest first', () => {
  const index = new LookalikeIndex([
    { word: 'progeny', pos: 'n', value: 'progeny' },
    { word: 'probity', pos: 'n', value: 'probity' },
    { word: 'prosody', pos: 'n', value: 'prosody' },
    { word: 'prodigy', pos: 'n', value: 'prodigy' },
    { word: 'prodigal', pos: 'a', value: 'prodigal' },
    { word: 'marzipan', pos: 'n', value: 'marzipan' },
  ]);

  // probity is two letters away, the other two are three
  assert.deepEqual(index.find('prodigy', 'n').map(entry => entry.word), ['probity', 'progeny', 'prosody']);
  assert.deepEqual(index.find('prodigy', 'v'), []);
  assert.deepEqual(index.find('prodigy', 'n', 1).map(entry => entry.word), ['probity']);
});

// --- The look-alike tier in a question ---

/**
 * "prodigy" (11) is a kind of person (10), with three siblings (12-14).
 * "progeny" (20) and "probity" (21) look like it; "prodigal" would too but is
 * derived from it in this toy dictionary. Synsets 30-35 pad the domain.
 */
function prodigyLexicon(): Lexicon {
  nextSenseId = 1;
  const PEOPLE = 1;
  const OTHER = 2;

  return new Lexicon({
    synsets: [
      { synsetId: 10, pos: 'n', definition: 'a human being of any kind', lexdomainId: PEOPLE },
      { synsetId: 11, pos: 'n', definition: 'an unusually gifted or intelligent young person', lexdomainId: PEOPLE },
      { synsetId: 12, pos: 'n', definition: 'someone who is dazzlingly skilled in any field', lexdomainId: PEOPLE },
      { synsetId: 13, pos: 'n', definition: 'a person who learns something later than usual', lexdomainId: PEOPLE },
      { synsetId: 14, pos: 'n', definition: 'someone of great mental ability in one narrow area', lexdomainId: PEOPLE },
      { synsetId: 20, pos: 'n', definition: 'the immediate descendants of a person', lexdomainId: OTHER },
      { synsetId: 21, pos: 'n', definition: 'complete and confirmed integrity', lexdomainId: OTHER },
      { synsetId: 22, pos: 'n', definition: 'a recklessly extravagant consumer', lexdomainId: OTHER },
      { synsetId: 30, pos: 'n', definition: 'a craftsman who makes wooden barrels', lexdomainId: OTHER },
      { synsetId: 31, pos: 'n', definition: 'the hard outer covering of a seed', lexdomainId: OTHER },
      { synsetId: 32, pos: 'n', definition: 'a sweet paste of ground almonds', lexdomainId: OTHER },
      { synsetId: 33, pos: 'n', definition: 'a clerk who copies documents out by hand', lexdomainId: OTHER },
    ],
    senses: [
      sense(100, 10, 'person'),
      sense(101, 11, 'prodigy'),
      sense(102, 12, 'virtuoso'),
      sense(103, 13, 'latecomer'),
      sense(104, 14, 'savant'),
      // "offspring" is the commoner word for the meaning; the trap must still be shown as "progeny"
      sense(105, 20, 'offspring', { tagCount: 9 }),
      sense(106, 20, 'progeny'),
      sense(107, 21, 'probity'),
      sense(108, 22, 'prodigal'),
      sense(109, 30, 'cooper'),
      sense(110, 31, 'husk'),
      sense(111, 32, 'marzipan'),
      sense(112, 33, 'scrivener'),
    ],
    links: [11, 12, 13, 14].flatMap(kind => [
      { from: kind, to: 10, link: 'hypernym' },
      { from: 10, to: kind, link: 'hyponym' },
    ]),
    wordLinks: [
      { fromWord: 101, fromSynset: 11, toWord: 108, toSynset: 22, link: 'derivation' },
    ],
  });
}

function lookalikesIn(lexicon: Lexicon): LookalikeFinder {
  const index = new LookalikeIndex(
    Array.from(lexicon.allSenses()).map(entry => ({ word: entry.lemma, pos: 'n', value: entry }))
  );
  return target => index.find(target.lemma, 'n', 8).map(entry => entry.value);
}

const prodigy = (lexicon: Lexicon): LexSense => lexicon.synsets.get(11)!.members[0];

test('at levels 4 and 5 a look-alike is offered first, shown as itself', () => {
  const lexicon = prodigyLexicon();

  for (const level of [4, 5]) {
    const pool = pickDistractors(lexicon, prodigy(lexicon), level, createRng(1), 8, lookalikesIn(lexicon));
    const lookalikes = pool.filter(pick => pick.strategy === `level${level}_lookalike`);

    assert.deepEqual(lookalikes.map(pick => pick.sense.lemma).sort(), ['probity', 'progeny'], `level ${level}`);
    // First in the pool, so a draw always reaches it
    assert.ok(pool.slice(0, lookalikes.length).every(pick => pick.strategy.endsWith('_lookalike')));
    // "progeny" keeps its own name even though "offspring" is the commoner word for that meaning
    assert.ok(lookalikes.some(pick => pick.sense.lemma === 'progeny' && pick.synset.synsetId === 20));
  }
});

test('a word derived from the one being asked is not offered as its look-alike', () => {
  const lexicon = prodigyLexicon();
  const pool = pickDistractors(lexicon, prodigy(lexicon), 5, createRng(1), 8, lookalikesIn(lexicon));
  const prodigal = pool.find(pick => pick.sense.lemma === 'prodigal');
  assert.ok(!prodigal || !prodigal.strategy.endsWith('_lookalike'));
});

test('levels 1 to 3 never use look-alikes', () => {
  const lexicon = prodigyLexicon();
  for (const level of [1, 2, 3]) {
    const pool = pickDistractors(lexicon, prodigy(lexicon), level, createRng(1), 8, lookalikesIn(lexicon));
    assert.ok(pool.every(pick => !pick.strategy.includes('lookalike')), `level ${level}`);
  }
});

test('without a finder nothing changes', () => {
  const lexicon = prodigyLexicon();
  const pool = pickDistractors(lexicon, prodigy(lexicon), 5, createRng(1), 8);
  assert.ok(pool.every(pick => !pick.strategy.includes('lookalike')));
});

test('a question shows exactly one look-alike, and the pool keeps a few to vary it', () => {
  assert.equal(drawCap('level4_lookalike'), 1);
  assert.equal(drawCap('level5_lookalike'), 1);
  assert.equal(poolCap('level5_lookalike'), 3);

  const lexicon = prodigyLexicon();
  const pool = pickDistractors(lexicon, prodigy(lexicon), 5, createRng(1), 8, lookalikesIn(lexicon));

  for (let seed = 1; seed <= 20; seed++) {
    const shown = drawFromPool(pool, pick => pick.strategy, createRng(seed));
    assert.equal(shown.length, 3);
    assert.equal(shown.filter(pick => pick.strategy.endsWith('_lookalike')).length, 1, `seed ${seed}`);
  }
});

test('generated questions carry the band worked out from commonness, on the question and its options', () => {
  const { questions, options } = generateQuestionBank(prodigyLexicon(), { seed: 1, collections: ['general'] });
  assert.ok(questions.length > 0);

  for (const question of questions) {
    assert.ok(question.difficultyBand >= 1 && question.difficultyBand <= 5);
    assert.equal(options.get(question.senseId)!.difficulty_band, question.difficultyBand);
    assert.equal(question.rulesVersion, CURATION_RULES_VERSION);
  }

  // Nothing in this toy dictionary is attested except "offspring"
  const prodigyQuestion = questions.find(question => options.get(question.senseId)!.word === 'prodigy')!;
  assert.equal(prodigyQuestion.difficultyBand, 5);
  assert.ok(prodigyQuestion.distractorStrategies.includes('level5_lookalike'));
});

/**
 * Tests for the question bank's pure logic: the curation rules and the
 * wrong-answer picker. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  definitionGivesAwayWord,
  headwordRejection,
  distractorRejection,
  isUsableDistractorDefinition,
  isTaxonomicDefinition,
  HeadwordCandidate,
} from './curation';
import { Lexicon, LexSense } from './lexicon';
import { pickDistractors, createRng } from './distractors';
import { generateQuestionBank } from './generator';

// --- Curation: does the definition hand over the word? ---

test('a definition containing the word or a close relative gives it away', () => {
  const giveaways: Array<[string, string]> = [
    ['tansy', 'smelling of tansy'],
    ['uncontrollably', 'in an uncontrolled manner'],
    ['boyish', 'befitting or characteristic of a young boy'],
    ['reappearance', 'the event of something appearing again'],
    ['sufferer', 'a person suffering from an illness'],
    ['abnormal', 'not normal; not typical or usual'],
    ['unhurried', 'relaxed and leisurely; without hurry or haste'],
    ['curvy', 'having curves'],
  ];

  for (const [word, definition] of giveaways) {
    assert.equal(definitionGivesAwayWord(word, definition), true, `${word}: ${definition}`);
  }
});

test('an honest definition does not give the word away', () => {
  const fair: Array<[string, string]> = [
    ['expurgate', 'edit by omitting or modifying parts considered indelicate'],
    ['deltoid', 'triangular or suggesting a capital delta, with a point at the apex'],
    ['yawl', "a ship's small boat (usually rowed by 4 or 6 oars)"],
    ['traducer', 'one who attacks the reputation of another by slander or libel'],
    ['foal', 'a young horse'],
    // Function words inside a headword are not clues
    ['theme', 'the subject matter of a conversation or discussion'],
    ['another', 'any of various alternatives; some other'],
  ];

  for (const [word, definition] of fair) {
    assert.equal(definitionGivesAwayWord(word, definition), false, `${word}: ${definition}`);
  }
});

// --- Curation: which senses become questions? ---

const goodCandidate: HeadwordCandidate = {
  lemma: 'expurgate',
  isCased: false,
  senseNumber: 1,
  band: 3,
  definition: 'edit by omitting or modifying parts considered indelicate',
};

test('a plain word with a fair definition is accepted', () => {
  assert.equal(headwordRejection(goodCandidate), null);
});

test('each curation rule rejects what it is meant to', () => {
  const cases: Array<[Partial<HeadwordCandidate>, string]> = [
    [{ lemma: 'tansy-smelling' }, 'not a single lowercase word'],
    [{ lemma: 'medical evacuation' }, 'not a single lowercase word'],
    [{ lemma: 'lcm', isCased: true }, 'proper noun or abbreviation'],
    [{ lemma: 'ox' }, 'word too short or too long'],
    [{ lemma: 'granulocytopenia' }, 'word too short or too long'],
    [{ senseNumber: 2 }, 'not the main sense of the word'],
    [{ band: null }, 'no difficulty band'],
    [{ definition: 'a horse' }, 'definition too short or too long'],
    [{ definition: '(ethnic slur) offensive term for a person of some descent' }, 'offensive or vulgar'],
    [{ definition: 'any of various plants of the genus Zinnia' }, 'taxonomic entry'],
    [{ definition: 'type genus of the Nyssaceae' }, 'taxonomic entry'],
    [{ lemma: 'recco', definition: 'reconnaissance (by shortening)' }, 'abbreviation'],
    [{ lemma: 'arthralgic', definition: 'of or relating to arthralgia' }, 'circular definition'],
    [{ lemma: 'blessedly', definition: 'in a blessed manner' }, 'circular definition'],
    [{ lemma: 'perturbed', definition: "thrown into a state of agitated confusion; (`rattled' is an informal term)" }, 'usage note'],
    [{ lemma: 'curvy', definition: 'having curves and bends' }, 'definition gives the word away'],
  ];

  for (const [change, expected] of cases) {
    assert.equal(headwordRejection({ ...goodCandidate, ...change }), expected, JSON.stringify(change));
  }
});

test('a definition that only classifies is refused; one that also describes the thing is not', () => {
  // Nothing but where the thing is classified: answering takes the Latin, not the word
  const onlyClassified = [
    'any plant of the genus Silene',
    'any of various members of the genus Bos',
    'sometimes placed in genus Scilla',
    'any of numerous spiny-finned fishes of the order Perciformes',
    'any plant of the genus Pulsatilla; sometimes included in genus Anemone',
    'grasses of the genera Alopecurus and Setaria',
    // The entry for the genus itself
    'a genus of enteric bacteria',
    'type genus of the Megapodiidae',
  ];
  for (const definition of onlyClassified) {
    assert.equal(isTaxonomicDefinition(definition), true, definition);
    assert.equal(headwordRejection({ ...goodCandidate, definition }), 'taxonomic entry', definition);
    assert.equal(isUsableDistractorDefinition(definition), false, definition);
  }

  // The scientific name is there, and so is a description of the thing
  const described: Array<[string, string]> = [
    ['dog', 'a member of the genus Canis (probably descended from the common wolf) that has been domesticated by man since prehistoric times; occurs in many breeds'],
    ['platypus', 'small densely furred aquatic monotreme of Australia and Tasmania having a broad bill and tail and webbed feet; only species in the family Ornithorhynchidae'],
    ['rabbit', 'any of various burrowing animals of the family Leporidae having long ears and short tails; some domesticated and raised for pets or food'],
    ['jaguar', 'a large spotted feline of tropical America similar to the leopard; in some classifications considered a member of the genus Felis'],
    ['thistle', 'any of numerous plants of the family Compositae and especially of the genera Carduus and Cirsium and Onopordum having prickly-edged leaves'],
    // A bare classification, then a description after the semicolon
    ['conferva', 'any of various algae of the genus Tribonema; algae with branching filaments that form scum in still or stagnant fresh water'],
  ];
  for (const [lemma, definition] of described) {
    assert.equal(isTaxonomicDefinition(definition), false, lemma);
    assert.equal(headwordRejection({ ...goodCandidate, lemma, definition }), null, lemma);
    // Fit to be a wrong answer too, so that a scientific name among the options does not mark the right one
    assert.equal(isUsableDistractorDefinition(definition), true, lemma);
  }
});

test('"family of", "class of" and "division of" are refused only where the dictionary names a family or order', () => {
  // [the names the dictionary gives the meaning, its definition]
  const entries: Array<[string[], string]> = [
    [['family schizaeaceae', 'schizaeaceae'], 'small family of usually scandent ferns'],
    [['bromeliaceae', 'family bromeliaceae', 'pineapple family'], 'a family of tropical American plants of order Xyridales including several (as the pineapple) of economic importance'],
    [['amphibia', 'class amphibia'], 'the class of vertebrates that live on land but breed in water; frogs; toads; newts; salamanders; caecilians'],
    [['mantophasmatodea', 'order mantophasmatodea'], 'an order of insect identified in 2002 in a 45 million year old piece of amber'],
    // Named as a family or order in English only
    [['mammal family'], 'a family of mammals'],
    [['plant order'], 'the order of plants'],
  ];
  for (const [names, definition] of entries) {
    assert.equal(isTaxonomicDefinition(definition, names), true, definition);
    assert.equal(headwordRejection({ ...goodCandidate, lemma: 'amphibia', definition, names }), 'taxonomic entry', definition);
    assert.equal(isUsableDistractorDefinition(definition, names), false, definition);
  }

  const ordinary: Array<[string[], string]> = [
    [['schism', 'split'], 'division of a group into opposing factions'],
    [['sea'], 'a division of an ocean or a large body of salt water partially enclosed by land'],
    [['unit', 'unit of measurement'], 'any division of quantity accepted as a standard of measurement or exchange'],
    [['arm', 'branch', 'subdivision'], 'a division of some larger or more complex organization'],
    [['globulin'], 'a family of proteins found in blood and milk and muscle and in plant seed'],
    [['phyle'], 'a tribe of ancient Athenians'],
    [['atomic number'], "the order of an element in Mendeleyev's table of the elements"],
    // Animals the dictionary defines as their family or class
    [['moray', 'moray eel'], 'family of brightly colored voracious eels of warm coastal waters'],
    [['gastropod', 'univalve'], 'a class of mollusks typically having a one-piece coiled shell and flattened muscular foot with a head bearing stalked eyes'],
  ];
  for (const [names, definition] of ordinary) {
    assert.equal(isTaxonomicDefinition(definition, names), false, definition);
    assert.equal(headwordRejection({ ...goodCandidate, lemma: names[0].split(' ')[0], definition, names }), null, definition);
    assert.equal(isUsableDistractorDefinition(definition, names), true, definition);
  }
});

// --- Curation: which definitions can be wrong answers? ---

test('a wrong answer must share the part of speech and not name the word', () => {
  const base = {
    targetLemma: 'deltoid',
    targetPos: 's',
    targetDefinition: 'triangular or suggesting a capital delta',
    candidatePos: 'a',
    candidateDefinition: 'estimated by comparison; not absolute or complete',
  };

  // 'a' and 's' are both adjectives
  assert.equal(distractorRejection(base), null);
  assert.equal(distractorRejection({ ...base, candidatePos: 'n' }), 'different part of speech');
  assert.equal(
    distractorRejection({ ...base, candidateDefinition: 'shaped like the deltoid muscle of the shoulder' }),
    'mentions the word being asked'
  );
  assert.equal(
    distractorRejection({ ...base, candidateDefinition: 'Triangular or suggesting a capital delta' }),
    'same as the right answer'
  );
});

test('definitions that announce their own word are not offered as wrong answers', () => {
  assert.equal(isUsableDistractorDefinition('of or relating to econometrics'), false);
  assert.equal(isUsableDistractorDefinition('small family of usually scandent ferns', ['family schizaeaceae', 'schizaeaceae']), false);
  assert.equal(isUsableDistractorDefinition('type genus of the Nyssaceae'), false);
  assert.equal(isUsableDistractorDefinition('marred by discolored spots or blotches'), true);
});

// --- Wrong-answer picker, on a small hand-built dictionary ---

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
 * boat (10) has three kinds: yawl (11), skiff (12), punt (13), dinghy (14).
 * "yawl" also has a second, unrelated meaning (20).
 * Synset 30 is a proper noun; 40-45 are unrelated nouns in another domain;
 * 50 is a verb.
 */
function boatLexicon(): Lexicon {
  nextSenseId = 1;
  const BOATS = 1;
  const OTHER = 2;

  return new Lexicon({
    synsets: [
      { synsetId: 10, pos: 'n', definition: 'a small vessel for travel on water', lexdomainId: BOATS },
      { synsetId: 11, pos: 'n', definition: "a ship's small boat rowed by four or six oars", lexdomainId: BOATS },
      { synsetId: 12, pos: 'n', definition: 'a light rowing craft for one person', lexdomainId: BOATS },
      { synsetId: 13, pos: 'n', definition: 'a flat-bottomed craft moved along with a pole', lexdomainId: BOATS },
      { synsetId: 14, pos: 'n', definition: 'a little open craft carried aboard a ship', lexdomainId: BOATS },
      { synsetId: 20, pos: 'n', definition: 'a loud wailing cry of pain or distress', lexdomainId: OTHER },
      { synsetId: 30, pos: 'n', definition: 'a large port city on the coast of Nigeria', lexdomainId: OTHER },
      { synsetId: 40, pos: 'n', definition: 'a craftsman who makes wooden barrels', lexdomainId: OTHER },
      { synsetId: 41, pos: 'n', definition: 'the hard outer covering of a seed', lexdomainId: OTHER },
      { synsetId: 42, pos: 'n', definition: 'a sweet paste of ground almonds', lexdomainId: OTHER },
      { synsetId: 43, pos: 'n', definition: 'a clerk who copies documents out by hand', lexdomainId: OTHER },
      { synsetId: 44, pos: 'n', definition: 'the keel-less hull of a yawl under repair', lexdomainId: OTHER },
      { synsetId: 45, pos: 'n', definition: 'of or relating to almond paste', lexdomainId: OTHER },
      { synsetId: 50, pos: 'v', definition: 'move through the water using oars', lexdomainId: OTHER },
    ],
    senses: [
      sense(100, 10, 'boat'),
      sense(101, 11, 'yawl'),
      sense(102, 12, 'skiff'),
      sense(103, 13, 'punt'),
      sense(104, 14, 'dinghy'),
      sense(101, 20, 'yawl', { senseNumber: 2 }),
      sense(105, 30, 'lagos', { cased: 'Lagos' }),
      sense(106, 40, 'cooper'),
      sense(107, 41, 'husk'),
      sense(108, 42, 'marzipan'),
      sense(109, 43, 'scrivener'),
      sense(110, 44, 'hulk'),
      sense(111, 45, 'marzipanic'),
      sense(112, 50, 'row'),
    ],
    links: [11, 12, 13, 14].flatMap(kind => [
      { from: kind, to: 10, link: 'hypernym' },
      { from: 10, to: kind, link: 'hyponym' },
    ]),
  });
}

function yawlSense(lexicon: Lexicon): LexSense {
  return lexicon.synsets.get(11)!.members[0];
}

test('level 3 picks siblings of the word', () => {
  const lexicon = boatLexicon();
  const picks = pickDistractors(lexicon, yawlSense(lexicon), 3, createRng(1));

  assert.equal(picks.length, 3);
  assert.deepEqual(picks.map(p => p.synset.synsetId).sort(), [12, 13, 14]);
  assert.ok(picks.every(p => p.strategy === 'level3_sibling'));
});

test('level 1 picks unrelated meanings from another domain', () => {
  const lexicon = boatLexicon();
  const picks = pickDistractors(lexicon, yawlSense(lexicon), 1, createRng(1));

  assert.equal(picks.length, 3);
  for (const pick of picks) {
    assert.equal(pick.synset.lexdomainId, 2);
  }
});

test('wrong answers are never unfair, at any level or seed', () => {
  const lexicon = boatLexicon();
  const target = yawlSense(lexicon);

  for (let level = 1; level <= 5; level++) {
    for (let seed = 1; seed <= 25; seed++) {
      const picks = pickDistractors(lexicon, target, level, createRng(seed));
      const ids = picks.map(p => p.synset.synsetId);
      const where = `level ${level}, seed ${seed}: ${ids}`;

      assert.equal(picks.length, 3, where);
      assert.equal(new Set(ids).size, 3, `no repeats - ${where}`);
      assert.ok(!ids.includes(11), `not the right answer - ${where}`);
      assert.ok(!ids.includes(20), `not another meaning of the same word - ${where}`);
      assert.ok(!ids.includes(30), `not a proper noun - ${where}`);
      assert.ok(!ids.includes(44), `does not mention the word - ${where}`);
      assert.ok(!ids.includes(45), `not a circular definition - ${where}`);
      assert.ok(!ids.includes(50), `same part of speech - ${where}`);
    }
  }
});

test('the same seed produces the same questions', () => {
  const first = generateQuestionBank(boatLexicon(), { seed: 7 });
  const second = generateQuestionBank(boatLexicon(), { seed: 7 });

  assert.ok(first.questions.length > 0);
  assert.deepEqual(first.questions, second.questions);
  assert.deepEqual(Array.from(first.options), Array.from(second.options));
});

test('generated questions are complete and only use the main sense', () => {
  const { questions, options, report } = generateQuestionBank(boatLexicon(), { seed: 1 });

  for (const question of questions) {
    assert.ok(question.distractorSenseIds.length >= 3);
    assert.equal(question.distractorStrategies.length, question.distractorSenseIds.length);
    assert.equal(new Set(question.distractorSenseIds).size, question.distractorSenseIds.length);
    assert.ok(!question.distractorSenseIds.includes(question.senseId));

    // Every sense a question refers to has a stored option
    for (const senseId of [question.senseId, ...question.distractorSenseIds]) {
      assert.ok(options.has(senseId), `missing option ${senseId}`);
    }
  }

  // "yawl" is asked for its main sense only, never for the wailing-cry sense:
  // once the classic way, and once turned round ("which word is this?")
  const yawlQuestions = questions.filter(q => options.get(q.senseId)!.word === 'yawl');
  assert.deepEqual(yawlQuestions.map(q => q.questionType).sort(), ['definition', 'word']);
  assert.equal(new Set(yawlQuestions.map(q => q.senseId)).size, 1);
  assert.match(options.get(yawlQuestions[0].senseId)!.definition, /oars/);

  // Building only the classic type gives the classic questions and nothing else
  const classicOnly = generateQuestionBank(boatLexicon(), { seed: 1, types: ['definition'] });
  assert.ok(classicOnly.questions.every(q => q.questionType === 'definition'));
  assert.deepEqual(
    classicOnly.questions.map(q => [q.senseId, q.distractorSenseIds]),
    questions.filter(q => q.questionType === 'definition').map(q => [q.senseId, q.distractorSenseIds]),
    'the other types do not change which wrong answers a classic question gets'
  );
  assert.equal(report.rejectedByReason['not the main sense of the word'], 1);
  assert.equal(report.rejectedByReason['proper noun or abbreviation'], 1);
});

test('a question stores a pool: closest relatives first, then looser padding', () => {
  const lexicon = boatLexicon();
  const pool = pickDistractors(lexicon, yawlSense(lexicon), 3, createRng(1), 8);
  const strategies = pool.map(p => p.strategy);

  // The three sibling boats, then same-domain entries. In this tiny
  // dictionary the boat domain has only the parent "boat" left to add.
  assert.deepEqual(pool.slice(0, 3).map(p => p.synset.synsetId).sort(), [12, 13, 14]);
  assert.deepEqual(strategies.slice(0, 3), ['level3_sibling', 'level3_sibling', 'level3_sibling']);
  assert.ok(strategies.slice(3).every(s => s === 'level3_same_domain'));

  // Tiers are stored together, in order
  const firstLoose = strategies.indexOf('level3_same_domain');
  assert.ok(firstLoose === -1 || strategies.lastIndexOf('level3_sibling') < firstLoose);

  // Still never unfair
  const ids = pool.map(p => p.synset.synsetId);
  for (const banned of [11, 20, 30, 44, 45, 50]) assert.ok(!ids.includes(banned), `${banned} in pool`);
});

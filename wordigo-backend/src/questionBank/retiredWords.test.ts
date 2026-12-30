/**
 * Tests for the retired words: the list itself, and every place it has to be
 * obeyed when the bank is built or a question is shown. Run with `npm test`.
 *
 * (That the bank in the database holds none of them is `npm run check:retired`.)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  RETIRED_WORDS,
  RETIRED_MEANINGS,
  RETIRED_GROUPS,
  RETIRED_REJECTION,
  retirement,
  isRetired,
  retiredWordIn,
  retiredMeaning,
} from './retiredWords';
import {
  CURATION_RULES_VERSION,
  headwordRejection,
  distractorRejection,
  isOffensiveDefinition,
  isUsableDistractorSense,
  HeadwordCandidate,
} from './curation';
import { Lexicon, LexSense, LexiconData } from './lexicon';
import { pickDistractors, createRng } from './distractors';
import { generateQuestionBank, buildLookalikeFinder } from './generator';
import { buildAntonymQuestion, buildNotMeaningQuestion } from './questionTypes';
import { buildProperIndex } from './properNouns';
import { ALL_PACKS } from '../packs';
import { shownSynonyms } from '../services/optionDetailService';
import { isFitToShow } from '../services/liveQuestionService';

// --- The list ---

test('the rules version says the retired words are in force', () => {
  assert.equal(CURATION_RULES_VERSION, 3);
});

test('every retired entry is well formed: lower case, one of the three groups, with a reason, listed once', () => {
  const words = RETIRED_WORDS.map(entry => entry.word);
  assert.equal(new Set(words).size, words.length, 'a word is listed twice');

  for (const entry of RETIRED_WORDS) {
    assert.match(entry.word, /^[a-z]+$/, `${entry.word}: a single lower-case word`);
    assert.ok(RETIRED_GROUPS.includes(entry.group), `${entry.word}: group`);
    assert.ok(entry.reason.trim().length >= 10, `${entry.word}: reason`);
  }

  const definitions = RETIRED_MEANINGS.map(entry => `${entry.pos}:${entry.definition}`);
  assert.equal(new Set(definitions).size, definitions.length, 'a meaning is listed twice');

  for (const entry of RETIRED_MEANINGS) {
    assert.ok(['n', 'v', 'a', 'r'].includes(entry.pos), `${entry.definition}: part of speech`);
    assert.ok(RETIRED_GROUPS.includes(entry.group), `${entry.definition}: group`);
    assert.ok(entry.reason.trim().length >= 10, `${entry.definition}: reason`);
    assert.ok(entry.words.length > 0, `${entry.definition}: says which words carry it`);
    assert.equal(entry.definition, entry.definition.trim());
  }

  for (const group of RETIRED_GROUPS) {
    assert.ok([...RETIRED_WORDS, ...RETIRED_MEANINGS].some(entry => entry.group === group), `nothing in ${group}`);
  }
});

test('a retired word is retired in every sense, whatever it is asked as', () => {
  // Slurs the bank asked under an innocent meaning
  assert.equal(retirement({ lemma: 'chink', pos: 'v', definition: 'make or emit a high sound' })?.group, 'slur');
  assert.equal(retirement({ lemma: 'gook', pos: 'n', definition: 'any thick, viscous matter' })?.group, 'slur');
  assert.equal(retirement({ lemma: 'spic', pos: 's', definition: 'completely neat and clean' })?.group, 'slur');
  assert.equal(retirement({ lemma: 'kaffir', pos: 'n', definition: 'important for human and animal food' })?.group, 'slur');
  // With no meaning given at all
  assert.equal(isRetired({ lemma: 'Negro' }), true);
  assert.equal(retirement({ lemma: 'mulatto' })?.group, 'dated racial term');
  assert.equal(retirement({ lemma: 'midget' })?.group, 'dated disability term');
});

test('a phrase with a retired word in it is retired; a proper name with one in it is a name', () => {
  assert.equal(retiredWordIn('kaffir bread')?.word, 'kaffir');
  assert.equal(retiredWordIn('negro vine')?.word, 'negro');
  assert.equal(retiredWordIn('brain-fag')?.word, 'fag');
  assert.equal(retiredWordIn('oriental poppy')?.word, 'oriental');

  // A place: the word in it is part of a name
  assert.equal(retiredWordIn('sierra madre oriental', 'Sierra Madre Oriental'), undefined);
  // Latin, not the slur
  assert.equal(retiredWordIn('ecce homo'), undefined);
  // Only whole words count: these merely contain the letters
  for (const word of ['chinking', 'raccoon', 'cocoon', 'homonym', 'spicy', 'retardant', 'orientation', 'crippling', 'faggoting']) {
    assert.equal(retiredWordIn(word), undefined, word);
  }
  // A name that IS the word is still the word
  assert.equal(retiredWordIn('negro', 'Negro')?.word, 'negro');
});

test('a retired meaning is retired for every word that carries it, and only that meaning', () => {
  const uncivilized = 'a member of an uncivilized people';
  assert.equal(retirement({ lemma: 'savage', pos: 'n', definition: uncivilized })?.group, 'dated racial term');
  assert.equal(retirement({ lemma: 'barbarian', pos: 'n', definition: uncivilized })?.group, 'dated racial term');
  // The word's other meanings stay
  assert.equal(retirement({ lemma: 'savage', pos: 'v', definition: 'attack brutally and fiercely' }), null);
  assert.equal(retirement({ lemma: 'savage', pos: 's', definition: '(of persons or their actions) able or disposed to inflict pain or suffering' }), null);
  assert.equal(retirement({ lemma: 'cripple', pos: 'v', definition: 'deprive of strength or efficiency; make useless or worthless' }), null);
  assert.equal(retirement({ lemma: 'changeling', pos: 'n', definition: 'a child secretly exchanged for another in infancy' }), null);

  // "idiot" has no other meaning, so retiring the meaning retires its question
  assert.equal(retirement({ lemma: 'idiot', pos: 'n', definition: 'a person of subnormal intelligence' })?.group, 'dated disability term');
  // The dictionary has two kinds of adjective ('a' and 's'): one part of speech to a player
  assert.ok(retiredMeaning('s', 'having a mental age of three to seven years'));
  assert.ok(retiredMeaning('a', 'having a mental age of three to seven years'));
  // The same words as another part of speech would be another meaning
  assert.equal(retiredMeaning('v', uncivilized), undefined);
});

test('ordinary words that double as slurs elsewhere, and the borderline ones, are not retired', () => {
  const kept = [
    // Ordinary words
    'nip', 'spade', 'cracker', 'frog', 'queen', 'fruit', 'guinea', 'slant', 'monkey', 'ape', 'fairy', 'pansy', 'paddy', 'dike',
    // Borderline: listed in docs/word-review.csv for a decision, not retired
    'hillbilly', 'redneck', 'limey', 'spinster', 'heathen', 'hag', 'goy', 'gypsy', 'dwarf', 'lunatic', 'maniac', 'dumb', 'lame',
    'hookah', 'disabled', 'queer', 'butch',
    // Sexual vocabulary and obscenities: not decided, not retired
    'rape', 'pedophile', 'whore', 'prostitute', 'twat', 'fucker', 'asshole', 'diddlyshit',
  ];
  for (const word of kept) assert.equal(retiredWordIn(word), undefined, word);
});

// --- As a question ---

const candidate: HeadwordCandidate = {
  lemma: 'expurgate',
  pos: 'v',
  isCased: false,
  senseNumber: 1,
  band: 3,
  definition: 'edit by omitting or modifying parts considered indelicate',
};

test('a retired word is refused as a headword, in a meaning that would otherwise be asked', () => {
  assert.equal(headwordRejection(candidate), null);
  assert.equal(headwordRejection({ ...candidate, lemma: 'chink', definition: 'make or emit a high sound' }), RETIRED_REJECTION);
  assert.equal(headwordRejection({ ...candidate, lemma: 'sheeny', pos: 's', definition: 'reflecting light' }), RETIRED_REJECTION);
  assert.equal(headwordRejection({ ...candidate, lemma: 'swarthy', pos: 's', definition: 'naturally having skin of a dark color' }), RETIRED_REJECTION);
  assert.equal(headwordRejection({ ...candidate, lemma: 'crippled', pos: 's', definition: 'disabled in the feet or legs' }), RETIRED_REJECTION);
});

test('a word with one retired meaning is refused for that meaning and asked for its others', () => {
  const savage = { ...candidate, lemma: 'savage' };
  assert.equal(headwordRejection({ ...savage, pos: 'n', definition: 'a member of an uncivilized people' }), RETIRED_REJECTION);
  assert.equal(headwordRejection({ ...savage, pos: 'v', definition: 'attack brutally and fiercely' }), null);
  assert.equal(headwordRejection({ ...candidate, lemma: 'idiot', pos: 'n', definition: 'a person of subnormal intelligence' }), RETIRED_REJECTION);
  assert.equal(headwordRejection({ ...candidate, lemma: 'cripple', pos: 'n', definition: 'someone who is unable to walk normally because of an injury or disability to the legs or back' }), RETIRED_REJECTION);
  assert.equal(headwordRejection({ ...candidate, lemma: 'cripple', pos: 'v', definition: 'deprive of strength or efficiency; make useless or worthless' }), null);
});

// --- The "offensive" check ---

test('the offensive check catches "an offensive and insulting term"', () => {
  assert.equal(isOffensiveDefinition('an offensive and insulting term for any Black African'), true);
  // ...as well as everything it caught before
  assert.equal(isOffensiveDefinition('(ethnic slur) offensive term for a person of Chinese descent'), true);
  assert.equal(isOffensiveDefinition('offensive term for a homosexual man'), true);
  assert.equal(isOffensiveDefinition('(slang) offensive names for a White man'), true);
  assert.equal(isOffensiveDefinition('obscene terms for penis'), true);
  assert.equal(headwordRejection({ ...candidate, lemma: 'zzyzx', definition: 'an offensive and insulting term for any Black African' }), 'offensive or vulgar');
});

test('the offensive check does not reach the wordings the dictionary uses of ordinary words', () => {
  const ordinary = [
    'a disparaging term for an unsophisticated person',     // hillbilly: borderline, for review
    'disparaging terms for small people',                   // runt, shrimp
    'disparaging terms for the common people',              // riffraff, ragtag
    'uncomplimentary terms for a policeman',                // cop
    'insulting terms of address for people who are stupid or irritating or ridiculous', // obscenities: not decided
    'an offensive or indecent word or phrase',              // vulgarism: a word about such words
    'offensive to the mind',                                // abhorrent
    'a deliberately offensive act or something producing the effect of deliberate disrespect', // affront
  ];
  for (const definition of ordinary) assert.equal(isOffensiveDefinition(definition), false, definition);
});

// --- As a wrong answer ---

test('a wrong answer may not be a retired meaning, whatever word would show it', () => {
  const check = {
    targetLemma: 'nomad',
    targetPos: 'n',
    targetDefinition: 'a member of a people who have no permanent home but move about according to the seasons',
    candidatePos: 'n',
    candidateDefinition: 'a member of an uncivilized people',
  };
  assert.equal(distractorRejection(check), 'retired meaning');
  assert.equal(distractorRejection({ ...check, candidateDefinition: 'a native or inhabitant of a town' }), null);
});

let nextSenseId = 1;
function sense(wordId: number, synsetId: number, lemma: string, extra: Partial<LexSense> = {}): LexSense {
  return {
    senseId: nextSenseId++, wordId, synsetId, lemma,
    cased: null, senseNumber: 1, tagCount: null, band: 3, difficultyScore: 50, wordInDefinition: false,
    ...extra,
  };
}

/**
 * People of unusual size (parent 10): giant (11), a small person (12: "midget", "dwarf"),
 * a retired-only kind (13: "golliwog"), a retired meaning (14: "savage", "barbarian"),
 * a stout person (15) and a tall thin one (16). "colossus" (11) is the word asked.
 * 20-22 are unrelated nouns. 30 is "savage" the verb; 31-33 other verbs.
 */
function peopleLexicon(): Lexicon {
  nextSenseId = 1;
  const PEOPLE = 1;
  const OTHER = 2;
  const VERBS = 3;

  const data: LexiconData = {
    synsets: [
      { synsetId: 10, pos: 'n', definition: 'a person of unusual bodily proportions', lexdomainId: PEOPLE },
      { synsetId: 11, pos: 'n', definition: 'someone who is abnormally large and powerful', lexdomainId: PEOPLE },
      { synsetId: 12, pos: 'n', definition: 'a person who is markedly small', lexdomainId: PEOPLE },
      { synsetId: 13, pos: 'n', definition: 'a grotesque black doll', lexdomainId: PEOPLE },
      { synsetId: 14, pos: 'n', definition: 'a member of an uncivilized people', lexdomainId: PEOPLE },
      { synsetId: 15, pos: 'n', definition: 'a rotund individual of ample girth', lexdomainId: PEOPLE },
      { synsetId: 16, pos: 'n', definition: 'a tall and thin and awkward individual', lexdomainId: PEOPLE },
      { synsetId: 20, pos: 'n', definition: 'a craftsman who makes wooden barrels', lexdomainId: OTHER },
      { synsetId: 21, pos: 'n', definition: 'the hard outer covering of a seed', lexdomainId: OTHER },
      { synsetId: 22, pos: 'n', definition: 'a sweet paste of ground almonds', lexdomainId: OTHER },
      { synsetId: 30, pos: 'v', definition: 'attack brutally and fiercely', lexdomainId: VERBS },
      { synsetId: 31, pos: 'v', definition: 'move through the water using oars', lexdomainId: VERBS },
      { synsetId: 32, pos: 'v', definition: 'cut the wool from a sheep', lexdomainId: VERBS },
      { synsetId: 33, pos: 'v', definition: 'fasten with a length of cord', lexdomainId: VERBS },
      { synsetId: 34, pos: 'v', definition: 'strike repeatedly with the fists', lexdomainId: VERBS },
    ],
    senses: [
      sense(100, 10, 'oddity'),
      sense(101, 11, 'colossus'),
      // "midget" is listed first and is the more common sense number: it would be the word shown, were it not retired
      sense(102, 12, 'midget'),
      sense(103, 12, 'dwarf', { senseNumber: 2 }),
      sense(104, 13, 'golliwog'),
      sense(105, 14, 'savage'),
      sense(106, 14, 'barbarian'),
      sense(107, 15, 'butterball'),
      sense(108, 16, 'beanpole'),
      sense(109, 20, 'cooper'),
      sense(110, 21, 'husk'),
      sense(111, 22, 'marzipan'),
      sense(105, 30, 'savage'),
      sense(112, 31, 'row'),
      sense(113, 32, 'shear'),
      sense(114, 33, 'lash'),
      sense(115, 34, 'pummel'),
    ],
    links: [11, 12, 13, 14, 15, 16].flatMap(kind => [
      { from: kind, to: 10, link: 'hypernym' },
      { from: 10, to: kind, link: 'hyponym' },
    ]),
  };
  return new Lexicon(data);
}

test('a wrong answer is never shown under a retired word, and never is a retired meaning', () => {
  const lexicon = peopleLexicon();
  const target = lexicon.synsets.get(11)!.members[0];

  for (let level = 1; level <= 5; level++) {
    for (let seed = 1; seed <= 40; seed++) {
      const pool = pickDistractors(lexicon, target, level, createRng(seed), 8);
      const where = `level ${level}, seed ${seed}`;

      for (const pick of pool) {
        assert.equal(isRetired({ lemma: pick.sense.lemma, pos: pick.synset.pos, definition: pick.synset.definition }), false, `${pick.sense.lemma} - ${where}`);
        assert.notEqual(pick.synset.synsetId, 13, `a meaning only a retired word carries - ${where}`);
        assert.notEqual(pick.synset.synsetId, 14, `a retired meaning - ${where}`);
        // The small person's definition is fair, but it is shown as "dwarf", not "midget"
        if (pick.synset.synsetId === 12) assert.equal(pick.sense.lemma, 'dwarf', where);
      }
    }
  }

  // The siblings that are left are still found
  const siblings = pickDistractors(lexicon, target, 3, createRng(1), 8).filter(pick => pick.strategy === 'level3_sibling');
  assert.deepEqual(siblings.map(pick => pick.sense.lemma).sort(), ['beanpole', 'butterball', 'dwarf']);
});

test('a retired word is not offered as a look-alike', () => {
  const lexicon = peopleLexicon();
  const finder = buildLookalikeFinder(lexicon);
  // Every plain main-sense word is a candidate except the retired ones
  const offered = new Set<string>();
  for (const member of lexicon.allSenses()) for (const found of finder(member)) offered.add(found.lemma);
  for (const word of ['midget', 'golliwog']) assert.ok(!offered.has(word), word);

  assert.equal(isUsableDistractorSense({ lemma: 'midget' }, { pos: 'n', definition: 'a person who is markedly small' }), false);
  assert.equal(isUsableDistractorSense({ lemma: 'dwarf' }, { pos: 'n', definition: 'a person who is markedly small' }), true);
});

// --- In the bank as a whole, and the other question types ---

test('the generator builds no question of any type about a retired word, and puts none in a pool', () => {
  const lexicon = peopleLexicon();
  const { questions, options, report } = generateQuestionBank(lexicon, { seed: 3 });

  assert.ok(questions.length > 0);
  // midget, golliwog, savage (as a person), barbarian
  assert.equal(report.rejectedByReason[RETIRED_REJECTION], 4);

  for (const option of options.values()) {
    assert.equal(isRetired({ lemma: option.word, pos: option.pos, definition: option.definition }), false, `stored option ${option.word}`);
  }

  const asked = new Set(questions.map(question => options.get(question.senseId)!.word));
  for (const word of ['midget', 'golliwog', 'barbarian']) assert.ok(!asked.has(word), word);
  // "savage" is still asked, as the verb only
  const savage = questions.filter(question => options.get(question.senseId)!.word === 'savage');
  assert.ok(savage.length > 0);
  assert.ok(savage.every(question => question.pos === 'v'));
  // "dwarf" is not the main sense in this little dictionary, so it has no question; "colossus" has
  assert.ok(asked.has('colossus'));

  for (const question of questions) {
    for (const senseId of [...question.distractorSenseIds, ...(question.answerSenseIds ?? [])]) {
      const option = options.get(senseId)!;
      assert.equal(isRetired({ lemma: option.word, pos: option.pos, definition: option.definition }), false, `${question.questionType} pool: ${option.word}`);
    }
  }
});

test('"pick the opposite" never has a retired word as the opposite or as an option', () => {
  nextSenseId = 1;
  const ADJ = 1;
  const pale = 'having a light complexion';
  const dark = 'naturally having skin of a dark color';
  const data: LexiconData = {
    synsets: [
      { synsetId: 1, pos: 'a', definition: pale, lexdomainId: ADJ },
      { synsetId: 2, pos: 'a', definition: dark, lexdomainId: ADJ },
      { synsetId: 3, pos: 'a', definition: 'lacking in liveliness or animation', lexdomainId: ADJ },
      { synsetId: 4, pos: 'a', definition: 'marked by great enthusiasm', lexdomainId: ADJ },
      { synsetId: 5, pos: 'a', definition: 'difficult to bend or flex', lexdomainId: ADJ },
      { synsetId: 6, pos: 'a', definition: 'producing a great deal of noise', lexdomainId: ADJ },
    ],
    senses: [
      sense(1, 1, 'fair'),
      sense(2, 2, 'swarthy'),
      sense(3, 2, 'dusky', { senseNumber: 2 }),
      sense(4, 3, 'listless'),
      sense(5, 4, 'ardent'),
      sense(6, 5, 'rigid'),
      sense(7, 6, 'clamorous'),
    ],
    links: [],
    wordLinks: [
      { fromWord: 1, fromSynset: 1, toWord: 2, toSynset: 2, link: 'antonym' },
      { fromWord: 1, fromSynset: 1, toWord: 3, toSynset: 2, link: 'antonym' },
    ],
  };
  const lexicon = new Lexicon(data);
  const fair = lexicon.synsets.get(1)!.members[0];

  const question = buildAntonymQuestion(lexicon, fair, 1, createRng(1));
  assert.ok(question, 'the question is still built, from the opposite that is not retired');
  assert.deepEqual(question!.answers.map(answer => answer.lemma), ['dusky']);
  assert.ok(question!.pool.every(pick => pick.sense.lemma !== 'swarthy'));

  // With only the retired opposite, there is no question
  const onlyRetired = new Lexicon({ ...data, wordLinks: data.wordLinks!.slice(0, 1) });
  assert.equal(buildAntonymQuestion(onlyRetired, onlyRetired.synsets.get(1)!.members[0], 1, createRng(1)), null);
});

test('"which is not a meaning" never shows a retired meaning as one of a word\'s real ones', () => {
  nextSenseId = 1;
  const N = 1;
  const data: LexiconData = {
    synsets: [
      { synsetId: 1, pos: 'n', definition: 'a mathematical expression from which another expression is derived', lexdomainId: N },
      { synsetId: 2, pos: 'n', definition: 'a person who belongs to an early stage of civilization', lexdomainId: N },
      { synsetId: 3, pos: 'n', definition: 'a word serving as the basis for inflected or derived forms', lexdomainId: N },
      { synsetId: 4, pos: 'n', definition: 'an artist working before the Renaissance', lexdomainId: N },
      { synsetId: 5, pos: 'n', definition: 'a craftsman who makes wooden barrels', lexdomainId: 2 },
      { synsetId: 6, pos: 'n', definition: 'the hard outer covering of a seed', lexdomainId: 2 },
      { synsetId: 7, pos: 'n', definition: 'a sweet paste of ground almonds', lexdomainId: 2 },
    ],
    senses: [
      sense(1, 1, 'primitive'),
      sense(1, 2, 'primitive', { senseNumber: 2 }),
      sense(1, 3, 'primitive', { senseNumber: 3 }),
      sense(1, 4, 'primitive', { senseNumber: 4 }),
      sense(2, 5, 'cooper'),
      sense(3, 6, 'husk'),
      sense(4, 7, 'marzipan'),
    ],
    links: [],
  };
  const lexicon = new Lexicon(data);
  const primitive = lexicon.synsets.get(1)!.members[0];

  const question = buildNotMeaningQuestion(lexicon, primitive, 4, createRng(1));
  assert.ok(question);
  const shown = question!.pool.map(pick => pick.synset.definition);
  assert.ok(!shown.includes('a person who belongs to an early stage of civilization'));
  assert.equal(shown.length, 2, 'its two other meanings that are not retired');
});

test('a place or person whose name is a retired word is not asked; a name that merely contains one is', () => {
  nextSenseId = 1;
  const LOCATION = 1;
  const data: LexiconData = {
    synsets: [
      { synsetId: 1, pos: 'n', definition: 'a large stream of water', lexdomainId: LOCATION },
      { synsetId: 2, pos: 'n', definition: 'a river in northern South America that joins the Amazon', lexdomainId: LOCATION },
      { synsetId: 3, pos: 'n', definition: 'a mountain range in northeastern Mexico parallel to the coast', lexdomainId: LOCATION },
    ],
    senses: [
      sense(1, 1, 'river'),
      sense(2, 2, 'negro', { cased: 'Negro', band: 4 }),
      sense(3, 3, 'sierra madre oriental', { cased: 'Sierra Madre Oriental', band: 4 }),
    ],
    links: [
      { from: 2, to: 1, link: 'instance hypernym' },
      { from: 3, to: 1, link: 'instance hypernym' },
    ],
    lexdomainNames: new Map([[LOCATION, 'noun.location']]),
  };
  const index = buildProperIndex(new Lexicon(data));

  assert.deepEqual(index.entries.map(entry => entry.name), ['Sierra Madre Oriental']);
  assert.equal(index.rejectedByReason[RETIRED_REJECTION], 1);
});

// --- When a question is shown ---

test('the reveal does not list a retired word among the synonyms', () => {
  assert.deepEqual(shownSynonyms(['nanus', 'midget', 'dwarf']), ['nanus', 'dwarf']);
  assert.deepEqual(shownSynonyms(['halt', 'crippled', 'game', 'gimpy', 'Negro', 'kaffir corn']), ['halt', 'game', 'gimpy']);
  // The cap still applies, after the retired ones are gone
  assert.deepEqual(shownSynonyms(['midget', 'a', 'b', 'c', 'd', 'e', 'f', 'g']), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('the live fallback shows neither a retired word nor an offensive definition', () => {
  assert.equal(isFitToShow({ lemma: 'yawl', pos: 'n', definition: "a ship's small boat" }), true);
  assert.equal(isFitToShow({ lemma: 'chink', pos: 'v', definition: 'make or emit a high sound' }), false);
  assert.equal(isFitToShow({ lemma: 'savage', pos: 'n', definition: 'a member of an uncivilized people' }), false);
  assert.equal(isFitToShow({ lemma: 'savage', pos: 'v', definition: 'attack brutally and fiercely' }), true);
  assert.equal(isFitToShow({ lemma: 'kraut', pos: 'n', definition: 'offensive term for a person of German descent' }), false);
  assert.equal(isFitToShow({ lemma: 'kaffir', cased: null, pos: 'n', definition: 'an offensive and insulting term for any Black African' }), false);
});

// --- Packs ---

test('no pack lists a retired word', () => {
  for (const pack of ALL_PACKS) {
    for (const word of pack.words ?? []) {
      assert.equal(retiredWordIn(word), undefined, `${pack.key}: ${word}`);
    }
    for (const root of pack.roots ?? []) {
      assert.equal(retiredWordIn(root.lemma), undefined, `${pack.key} is built on ${root.lemma}`);
    }
  }
});

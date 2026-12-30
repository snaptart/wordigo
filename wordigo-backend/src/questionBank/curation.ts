/**
 * Question bank curation rules
 *
 * Decides which dictionary senses are worth asking about, and which
 * definitions are fair to offer as wrong answers. These are pure functions so
 * the rules can be read, tested and tuned in one place.
 *
 * Bump CURATION_RULES_VERSION when a rule changes; each stored question
 * records the version it was generated under.
 *
 *   1  the first bank
 *   2  bands from how common a word is (rarity.ts); look-alike wrong answers
 *      in bands 4 and 5 (lookalikes.ts). The same words are asked.
 *   3  retired words (retiredWords.ts): slurs, dated racial terms and dated
 *      disability terms are no longer asked, in any question type, and are
 *      never the word or the meaning behind a wrong answer. The "offensive"
 *      check also catches "an offensive and insulting term". Every other
 *      word is asked as before.
 *   4  the taxonomic rule is narrower (isTaxonomicDefinition). A definition
 *      that names a genus, family or order is refused only when it says
 *      nothing else, so described animals and plants (dog, platypus, cactus)
 *      are asked, and their definitions can be wrong answers. "any plant of
 *      the genus Silene" is still refused. A definition opening "family
 *      of", "order of", "class of", "division of" or "tribe of" is refused
 *      only when the dictionary names the meaning as a family or order, so
 *      schism, sea, unit and moray are asked. The word list grows.
 */

import { RETIRED_REJECTION, isRetired, retiredMeaning } from './retiredWords';

export const CURATION_RULES_VERSION = 4;

export const MIN_HEADWORD_LENGTH = 3;
export const MAX_HEADWORD_LENGTH = 15;
export const MIN_DEFINITION_LENGTH = 12;
export const MAX_DEFINITION_LENGTH = 160;

/** What the rules need to know about a sense to judge it as a question. */
export interface HeadwordCandidate {
  lemma: string;
  /** Part of speech of the meaning (n, v, a, s, r). Needed to tell a retired meaning from the word's others. */
  pos?: string;
  /** WordNet records a capitalised form (proper nouns, abbreviations) */
  isCased: boolean;
  /** 1 = the word's main sense for its part of speech */
  senseNumber: number | null;
  /** Difficulty band 1-5, if the sense has been scored */
  band: number | null;
  definition: string;
  /**
   * Every word and phrase the dictionary gives this meaning, the word itself
   * included. Tells the entry for a family or order from an ordinary
   * definition that opens the same way (see isTaxonomicDefinition).
   */
  names?: readonly string[];
}

const SINGLE_LOWERCASE_WORD = /^[a-z]+$/;

// Words too common to count as a clue when they also appear inside a headword
const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'were', 'not', 'but', 'has', 'had', 'have', 'having',
  'with', 'without', 'that', 'this', 'these', 'those', 'from', 'into', 'onto', 'upon', 'over',
  'under', 'than', 'then', 'them', 'they', 'their', 'there', 'its', 'his', 'her', 'who', 'whom',
  'whose', 'which', 'what', 'when', 'where', 'while', 'being', 'been', 'can', 'may', 'will',
  'one', 'ones', 'any', 'all', 'some', 'such', 'other', 'another', 'each', 'both', 'more', 'most',
  'out', 'off', 'per', 'via', 'use', 'used', 'very', 'also', 'only', 'you', 'your', 'our',
  'esp', 'etc', 'usu', 'two', 'about', 'after', 'before', 'between', 'through', 'during',
  'does', 'did', 'done', 'able', 'own', 'way', 'kind', 'sort', 'type', 'form', 'part',
]);

// Longest first, so "ations" is tried before "s"
const SUFFIXES = [
  'ations', 'ation', 'ingly', 'iness', 'ness', 'ment', 'able', 'ible', 'ally', 'ious',
  'ing', 'ies', 'ied', 'ely', 'ion', 'ous', 'ive', 'ity', 'ful', 'est',
  'ed', 'es', 'ly', 'er', 'al', 'ic', 's', 'y', 'e',
];

/** Crude stem: drop one common ending, keeping at least three letters. */
export function stem(word: string): string {
  for (const suffix of SUFFIXES) {
    if (word.length - suffix.length >= 3 && word.endsWith(suffix)) {
      return word.slice(0, -suffix.length);
    }
  }
  return word;
}

function sharedPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

/**
 * Does the definition hand the player the word?
 *
 * True when the definition contains the word itself or a close relative of
 * it: "uncontrollably : in an uncontrolled manner", "boyish : befitting a
 * young boy", "reappearance : the event of something appearing again".
 */
export function definitionGivesAwayWord(lemma: string, definition: string): boolean {
  const word = lemma.toLowerCase();
  const tokens = definition.toLowerCase().match(/[a-z]+/g) || [];

  for (const token of tokens) {
    if (token.length < 3 || STOPWORDS.has(token)) continue;

    if (token === word) return true;

    // Same beginning: uncontrollably / uncontrolled, sufferer / suffering
    const shared = sharedPrefixLength(word, token);
    if (shared >= 5 && shared >= 0.6 * Math.min(word.length, token.length)) return true;

    // The clue word sits inside the headword: reappearance / appearing, boyish / boy
    const tokenStem = stem(token);
    const longEnough = tokenStem.length >= 5
      || (tokenStem.length >= 4 && tokenStem.length >= 0.4 * word.length)
      || (tokenStem.length >= 3 && tokenStem.length >= 0.5 * word.length);
    if (longEnough && word.includes(tokenStem)) return true;
  }

  return false;
}

// "offensive term for...", "(ethnic slur)...", and also "an offensive and insulting term for...".
// Deliberately not "a disparaging term" or "insulting terms of address": the dictionary uses those of
// ordinary words too (riffraff, runt, shrimp), and of obscenities, which are a separate decision.
const OFFENSIVE_MARKER = new RegExp(
  '\\((?:[^)]*\\b(?:offensive|vulgar|obscene|slur|derogatory|disparaging|taboo)\\b[^)]*)\\)'
  + '|\\b(?:ethnic slur|offensive (?:and insulting )?(?:name|term|word)s?|vulgar (?:term|slang|word)s?|obscene (?:term|word)s?'
  + '|derogatory (?:term|name|word)s?|terms? of (?:abuse|contempt|disparagement))\\b',
  'i'
);

/** Definitions WordNet flags as slurs or vulgar terms. Never shown, as a question or a wrong answer. */
export function isOffensiveDefinition(definition: string): boolean {
  return OFFENSIVE_MARKER.test(definition);
}

// The entry for a genus itself, in words used of nothing else: "type genus of the Nyssaceae",
// "a genus of enteric bacteria"
const TAXON_ENTRY = /^(?:type genus|(?:(?:a|an|the|any|large|small|one) )?(?:genus|phylum|subfamily|suborder|subclass) of)\b/;

// The same opening with a rank that is also an everyday word. "small family of ferns" is an
// entry; "a family of proteins", "the class of peasants", "division of a group into opposing
// factions" and "a tribe of ancient Athenians" are not
const OPENS_WITH_EVERYDAY_RANK = /^(?:(?:a|an|the|any|large|small|one) )?(?:family|order|class|division|tribe) of\b/;

// How the dictionary names a family, order or class: "family Bromeliaceae", "class Amphibia",
// "pineapple family", "plant order". (Names are compared as the dictionary stores them, in lowercase.)
const RANK_NAME = /^(?:family|order|class|division|tribe) \S+$|^.+ (?:family|genus|order)$/i;

// A stretch of definition that stops at a scientific name: "...of the genus Silene",
// "...of the genera Carduus and Cirsium"
const ENDS_AT_TAXON_NAME = /\b(?:genus|genera|family|order|class|phylum|subfamily|suborder) [A-Z][a-z]+(?:(?:,| and| or) [A-Z][a-z]+)*$/;

/**
 * Is this definition a piece of classification and nothing more?
 *
 * Either it is the entry for a genus, family or order, or all it says of the
 * thing is where it is classified: "any plant of the genus Silene",
 * "sometimes placed in genus Scilla". Answering those takes the Latin, not
 * the word.
 *
 * A definition that names the genus or family and describes the thing as well
 * is an ordinary definition: "a member of the genus Canis ... that has been
 * domesticated by man", "small densely furred aquatic monotreme ...; only
 * species in the family Ornithorhynchidae". It counts as describing the thing
 * when any part of it (the parts are divided by semicolons) does not stop at
 * the scientific name.
 *
 * "family of", "order of", "class of", "division of" and "tribe of" open the
 * entries for families and orders, and plenty of ordinary definitions too
 * (schism, sea, unit, globulin). The wording cannot tell them apart; the
 * dictionary's own names for the meaning can, since it names every family and
 * order as one. Pass them as `names` (every word and phrase that has this
 * meaning). Without them, a definition opening that way is taken as ordinary.
 */
export function isTaxonomicDefinition(definition: string, names: readonly string[] = []): boolean {
  if (TAXON_ENTRY.test(definition)) return true;
  if (OPENS_WITH_EVERYDAY_RANK.test(definition) && names.some(name => RANK_NAME.test(name))) return true;

  const parts = definition.split(';').map(part => part.trim()).filter(part => part.length > 0);
  return parts.length > 0 && parts.every(part => ENDS_AT_TAXON_NAME.test(part));
}

// "of or relating to arthralgia", "in a blessed manner": the definition is the word again
const CIRCULAR_MARKER = new RegExp(
  '^(?:of|relating|pertaining) (?:or (?:relating|pertaining) )?to\\b'
  + '|^in an? [a-z-]+ (?:manner|way|fashion)$'
  + '|^(?:an? )?(?:variant|alternative|plural|past tense|past participle|present participle|comparative|superlative) (?:of|name|term|spelling|form)\\b',
  'i'
);

// "reconnaissance (by shortening)"
const ABBREVIATION_MARKER = /\((?:by shortening|abbreviation|acronym)[^)]*\)|\b(?:abbreviation|acronym|shortened form) (?:of|for)\b/i;

// "(`rattled' is an informal term)": a usage note that quotes words rather than defining one
const USAGE_NOTE_MARKER = /`[a-z -]+'/i;

/**
 * Why a sense should not be a question, or null if it is fit to ask.
 * The reason strings are used to report how many senses each rule removes.
 */
export function headwordRejection(candidate: HeadwordCandidate): string | null {
  const { lemma, definition } = candidate;

  if (!SINGLE_LOWERCASE_WORD.test(lemma)) return 'not a single lowercase word';
  if (candidate.isCased) return 'proper noun or abbreviation';
  if (lemma.length < MIN_HEADWORD_LENGTH || lemma.length > MAX_HEADWORD_LENGTH) return 'word too short or too long';
  if (candidate.senseNumber !== 1) return 'not the main sense of the word';
  if (!candidate.band || candidate.band < 1 || candidate.band > 5) return 'no difficulty band';
  if (definition.length < MIN_DEFINITION_LENGTH || definition.length > MAX_DEFINITION_LENGTH) return 'definition too short or too long';
  // Checked after the rules above, so the count reported for it is of words that would otherwise have been asked
  if (isRetired({ lemma, pos: candidate.pos, definition })) return RETIRED_REJECTION;
  if (isOffensiveDefinition(definition)) return 'offensive or vulgar';
  if (isTaxonomicDefinition(definition, candidate.names)) return 'taxonomic entry';
  if (ABBREVIATION_MARKER.test(definition)) return 'abbreviation';
  if (CIRCULAR_MARKER.test(definition)) return 'circular definition';
  if (USAGE_NOTE_MARKER.test(definition)) return 'usage note';
  if (definitionGivesAwayWord(lemma, definition)) return 'definition gives the word away';

  return null;
}

/**
 * Can this definition be offered as a wrong answer at all?
 * (Whether it suits a particular question is decided by distractorRejection.)
 *
 * `names` is every word and phrase that has the meaning; it is what tells the
 * entry for a family or order from an ordinary definition (see
 * isTaxonomicDefinition).
 */
export function isUsableDistractorDefinition(definition: string, names: readonly string[] = []): boolean {
  return definition.length >= MIN_DEFINITION_LENGTH
    && definition.length <= MAX_DEFINITION_LENGTH
    && !isOffensiveDefinition(definition)
    && !USAGE_NOTE_MARKER.test(definition)
    // These announce what they define ("of or relating to econometrics",
    // "small family of ferns"), so nobody would pick them for another word.
    // The taxonomic test is the one questions are held to: were a definition
    // that names its genus allowed as the right answer and never as a wrong
    // one, a scientific name among the options would mark the right answer.
    && !CIRCULAR_MARKER.test(definition)
    && !isTaxonomicDefinition(definition, names);
}

/**
 * Can this word, in this meaning, be shown as the word behind a wrong answer
 * (or as an option that is a word)? Not if it is retired: after an answer the
 * game shows which word each wrong definition belonged to.
 */
export function isUsableDistractorSense(sense: { lemma: string; cased?: string | null }, synset: { pos: string; definition: string }): boolean {
  return !isRetired({ lemma: sense.lemma, cased: sense.cased, pos: synset.pos, definition: synset.definition });
}

/** Adjectives come as heads ('a') and satellites ('s'); to a player they are one part of speech. */
export function normalizePos(pos: string): string {
  return pos === 's' ? 'a' : pos;
}

export interface DistractorCheck {
  targetLemma: string;
  targetPos: string;
  targetDefinition: string;
  candidatePos: string;
  candidateDefinition: string;
  /** Every word and phrase that has the candidate meaning (see isUsableDistractorDefinition) */
  candidateNames?: readonly string[];
}

/**
 * Why a definition should not be a wrong answer for this question, or null if
 * it is fair. A wrong answer must look like it could define the word - same
 * part of speech - without naming the word or repeating the right answer.
 */
export function distractorRejection(check: DistractorCheck): string | null {
  if (normalizePos(check.candidatePos) !== normalizePos(check.targetPos)) return 'different part of speech';
  if (!isUsableDistractorDefinition(check.candidateDefinition, check.candidateNames)) return 'definition not usable';
  if (retiredMeaning(check.candidatePos, check.candidateDefinition)) return 'retired meaning';
  if (check.candidateDefinition.trim().toLowerCase() === check.targetDefinition.trim().toLowerCase()) return 'same as the right answer';
  if (definitionGivesAwayWord(check.targetLemma, check.candidateDefinition)) return 'mentions the word being asked';
  return null;
}

// ---------------------------------------------------------------------------
// Named people and places
// ---------------------------------------------------------------------------

/**
 * How a question was built. 'general' is ordinary vocabulary; 'people' and
 * 'places' are proper names, which need their own curation rules and their
 * own kind of wrong answers. It is a label for building the bank only: games
 * draw on all of them alike, and a player's Word Categories decide what
 * appears (people are in noun.person, places in noun.location and noun.object).
 */
export type Collection = 'general' | 'people' | 'places';

export const DEFAULT_COLLECTION: Collection = 'general';
export const OPTIONAL_COLLECTIONS: Collection[] = ['people', 'places'];
export const ALL_COLLECTIONS: Collection[] = [DEFAULT_COLLECTION, ...OPTIONAL_COLLECTIONS];

export const MAX_PROPER_DEFINITION_LENGTH = 220;
const MAX_PROPER_NAME_WORDS = 4;

// A closing bracket with a year or century: "(1875-1937)", "(276-194 BC)", "(born in 1947)"
const LIFE_DATES = /\([^()]*(?:\d{3,4}|\d{1,2}(?:st|nd|rd|th) century)[^()]*\)\s*$/i;

// Instances of these are named, but they are not places on Earth
const CELESTIAL_CLASSES = new Set([
  'constellation', 'star', 'planet', 'asteroid', 'galaxy', 'comet', 'moon', 'satellite', 'nebula',
  'binary star', 'double star', 'multiple star', 'supergiant', 'variable star', 'zodiac', 'sign of the zodiac',
]);

// Words in a name that say what kind of thing it is rather than which one
const GENERIC_NAME_WORDS = new Set([
  'river', 'lake', 'sea', 'ocean', 'bay', 'gulf', 'strait', 'straits', 'cape', 'mount', 'mountain', 'mountains',
  'island', 'islands', 'isle', 'isles', 'peninsula', 'desert', 'valley', 'falls', 'canal', 'channel', 'city',
  'republic', 'kingdom', 'state', 'states', 'province', 'county', 'national', 'park', 'north', 'south', 'east',
  'west', 'northern', 'southern', 'eastern', 'western', 'central', 'new', 'great', 'saint', 'san', 'santa',
  'capital', 'port', 'united', 'upper', 'lower', 'king', 'queen', 'pope', 'sir', 'lord', 'lady', 'von', 'van',
]);

export interface ProperNounCandidate {
  /** Lexical domain of the meaning, e.g. "noun.person" */
  lexdomainName: string;
  /** What it is an instance of, e.g. ["composer"] */
  classNames: string[];
  definition: string;
  band: number | null;
}

/**
 * Which kind of name question a named entity makes ('people' or 'places'), or null if neither.
 *
 * People are historical persons: WordNet gives their dates, which separates
 * them from deities and fictional characters in the same domain.
 */
export function properNounCollection(candidate: ProperNounCandidate): Collection | null {
  if (candidate.lexdomainName === 'noun.person') {
    return LIFE_DATES.test(candidate.definition) ? 'people' : null;
  }

  if (candidate.lexdomainName === 'noun.location' || candidate.lexdomainName === 'noun.object') {
    return candidate.classNames.some(name => CELESTIAL_CLASSES.has(name)) ? null : 'places';
  }

  return null;
}

/**
 * Does the definition contain the distinctive part of the name?
 * "Blue Nile : a headstream of the Nile" does; "Susquehanna River : a river
 * in the northeastern United States" does not ("river" is generic).
 */
export function nameGivenAwayBy(name: string, definition: string): boolean {
  const tokens = name.toLowerCase().match(/[a-z]+/g) || [];
  return tokens.some(token =>
    token.length >= 3
    && !STOPWORDS.has(token)
    && !GENERIC_NAME_WORDS.has(token)
    && definitionGivesAwayWord(token, definition)
  );
}

/** Can this name be shown as a headword? */
export function isUsableProperName(name: string): boolean {
  if (!/^[A-Za-z][A-Za-z .'-]*$/.test(name)) return false; // digits, accents the data lacks, odd punctuation
  if (name.split(/\s+/).length > MAX_PROPER_NAME_WORDS) return false;
  if (name.length <= 5 && name === name.toUpperCase()) return false; // initialisms: "CIRA"
  return /[A-Z]/.test(name); // an actual proper noun
}

/** Is this definition fit to show for a named person or place, as the answer or a wrong answer? */
export function isUsableProperDefinition(definition: string): boolean {
  return definition.length >= MIN_DEFINITION_LENGTH
    && definition.length <= MAX_PROPER_DEFINITION_LENGTH
    && !isOffensiveDefinition(definition)
    && !USAGE_NOTE_MARKER.test(definition);
}

/**
 * Why a named entity should not be a question, or null if it is fit to ask.
 * (Choosing which of its names to show is done separately: see properNouns.ts.)
 */
export function properNounRejection(candidate: ProperNounCandidate): string | null {
  if (!properNounCollection(candidate)) return 'not a dated person or an earthly place';
  if (!candidate.band || candidate.band < 1 || candidate.band > 5) return 'no difficulty band';
  if (!isUsableProperDefinition(candidate.definition)) return 'definition not usable';
  return null;
}

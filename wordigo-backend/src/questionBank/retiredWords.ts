/**
 * Retired words: words and meanings taken out of the game.
 *
 * Three groups are retired (decided December 2026):
 *
 *   slur                    a slur, in every sense of the word. That includes
 *                           a slur the bank asked under an innocent meaning
 *                           ("chink: make or emit a high sound"), because the
 *                           player sees the headword alone.
 *   dated racial term       "mulatto", "swarthy", "a member of an uncivilized people"
 *   dated disability term   "feebleminded", "a person of subnormal intelligence"
 *
 * This is the clear cases only. Borderline words, sexual vocabulary and
 * obscenities are not here: they are listed for a decision in
 * docs/word-review.csv. To retire one of them, add it below, bump
 * CURATION_RULES_VERSION if you like the bank to record it, and rebuild the
 * bank (docs/retire-words-runbook.md).
 *
 * There are two kinds of entry:
 *
 *   RETIRED_WORDS     a word, whatever it means. Barred as a headword in all
 *                     its senses, and wherever else it would be shown as a
 *                     word: as the word behind a wrong answer, as an option
 *                     that is a word, as a synonym in the reveal. A phrase
 *                     with the word in it goes too ("kaffir bread").
 *   RETIRED_MEANINGS  one meaning, whichever word carries it. "savage" as "a
 *                     member of an uncivilized people" is retired; "savage"
 *                     as "attack brutally and fiercely" is not. The bank asks
 *                     only a word's main sense for each part of speech, so
 *                     retiring a meaning removes the words whose only
 *                     question it was ("idiot"). That is intended.
 *
 * A retired word or meaning is refused by headwordRejection (curation.ts), so
 * it is never a question; by the wrong-answer rules (distractors.ts,
 * questionTypes.ts), so a stored pool never holds it; by the reveal
 * (optionDetailService.ts); and by the live fallback (liveQuestionService.ts).
 * The word lookup page is left alone: a dictionary gives the entry for what
 * is typed into it. So are the lexicons and histories players already have.
 *
 * `npm run check:retired` proves the bank holds none of them.
 *
 * DECISIONS. The lists in this file are the built-in ones: in version
 * control, and what the unit tests rest on. The admin section adds to them.
 * A word or meaning the owner retires there is a row in the word_decisions
 * table, and services/retirementService.ts hands those rows to this file
 * (useRetirementDecisions). From then on every question asked here - is this
 * retired? - is answered from both, by the same functions as before. Nothing
 * else needs to know there are two sources. A built-in entry cannot be
 * changed from the admin.
 *
 * A decision takes effect in the running game without the bank being
 * rebuilt: see retirementService.ts for how.
 */

export type RetiredGroup = 'slur' | 'dated racial term' | 'dated disability term';

export const RETIRED_GROUPS: RetiredGroup[] = ['slur', 'dated racial term', 'dated disability term'];

/** A word retired in every sense. */
export interface RetiredWord {
  /** Lower case, as the dictionary lists it */
  word: string;
  /** One of RETIRED_GROUPS for a built-in entry; whatever group the review gave it for a decision */
  group: string;
  /** Why, in a line: what the dictionary or common use says of it, and how the bank came to ask it */
  reason: string;
  /** For an entry that is a decision made in the admin: its row in word_decisions. Absent for a built-in entry. */
  decision?: number;
}

/** One meaning retired, for every word that carries it. */
export interface RetiredMeaning {
  /** The dictionary's definition of the meaning, exactly */
  definition: string;
  /** Part of speech the meaning has: n, v, a (adjectives of both kinds) or r */
  pos: 'n' | 'v' | 'a' | 'r';
  group: string;
  reason: string;
  /** The words that carry it, for the reader; the definition is what is matched */
  words: string[];
  /** For an entry that is a decision made in the admin: its row in word_decisions. Absent for a built-in entry. */
  decision?: number;
}

const SLUR_BY_THE_DICTIONARY = 'the dictionary marks it';

export const RETIRED_WORDS: RetiredWord[] = [
  // --- Slurs the bank asked as such (the "offensive" check missed their wording) ---
  { word: 'caffer', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "an offensive and insulting term for any Black African"` },
  { word: 'caffre', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "an offensive and insulting term for any Black African"` },
  { word: 'kafir', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "an offensive and insulting term for any Black African"` },
  { word: 'kaffir', group: 'slur', reason: 'the same slur; was asked as a kind of grain ("kaffir corn")' },
  { word: 'polack', group: 'slur', reason: 'a slur for a Polish person; was asked as "a person of Polish descent"' },
  { word: 'negro', group: 'slur', reason: 'dated and offensive as a name for a Black person; was asked as "having skin rich in melanin pigments"' },
  { word: 'golliwog', group: 'slur', reason: 'a racist caricature, and a slur drawn from it; was asked as "a grotesque black doll"' },
  { word: 'golliwogg', group: 'slur', reason: 'a spelling of "golliwog"' },
  { word: 'homo', group: 'slur', reason: 'a slur for a gay person; was asked as "someone who is sexually attracted to persons of the same sex"' },

  // --- Slurs the bank asked under an innocent meaning ---
  { word: 'chink', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "(ethnic slur) offensive term for a person of Chinese descent"; was asked as "make or emit a high sound"` },
  { word: 'gook', group: 'slur', reason: 'a slur for an East or Southeast Asian person; was asked as "any thick, viscous matter"' },
  { word: 'spic', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "(ethnic slur) offensive term for persons of Latin American descent"; was asked as "completely neat and clean"` },
  { word: 'spick', group: 'slur', reason: 'a spelling of "spic"; was asked as "completely neat and clean"' },
  { word: 'spik', group: 'slur', reason: 'a spelling of "spic"' },
  { word: 'coon', group: 'slur', reason: 'a slur for a Black person; was asked as "an eccentric or undignified rustic"' },
  { word: 'fag', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "offensive term for a homosexual man"; was asked as "act as a servant for older boys, in British public schools"` },
  { word: 'faggot', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "offensive term for a homosexual man"; its other meanings were wrong answers` },
  { word: 'fagot', group: 'slur', reason: 'a spelling of "faggot"; was asked as "ornament or join (fabric) by faggot stitch"' },
  { word: 'dyke', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "(slang) offensive term for a lesbian who is noticeably masculine"; was asked as "enclose with a dike"` },
  { word: 'sheeny', group: 'slur', reason: `${SLUR_BY_THE_DICTIONARY}: "(ethnic slur) offensive term for a Jew"; was asked as "reflecting light"` },
  { word: 'beaner', group: 'slur', reason: 'a slur for a Mexican person; was asked as "a baseball deliberately thrown at the batter\'s head"' },
  { word: 'retard', group: 'slur', reason: 'a slur for a person with an intellectual disability; was asked as that, and as "cause to move more slowly"' },

  // --- Dated racial terms ---
  { word: 'swarthy', group: 'dated racial term', reason: 'was asked as "naturally having skin of a dark color"' },
  { word: 'swart', group: 'dated racial term', reason: 'was asked as "naturally having skin of a dark color"' },
  { word: 'swarthiness', group: 'dated racial term', reason: 'the noun of "swarthy"; was a wrong answer' },
  { word: 'mulatto', group: 'dated racial term', reason: 'was asked as "an offspring of a black and a white parent"' },
  { word: 'quadroon', group: 'dated racial term', reason: 'was asked as "an offspring of a mulatto and a white parent; a person who is one-quarter black"' },
  { word: 'octoroon', group: 'dated racial term', reason: 'was asked as "an offspring of a quadroon and a white parent; a person who is one-eighth black"' },
  { word: 'mestizo', group: 'dated racial term', reason: 'was asked as "a person of mixed racial ancestry"' },
  { word: 'mestiza', group: 'dated racial term', reason: 'was asked as "a woman of mixed racial ancestry"' },
  { word: 'papoose', group: 'dated racial term', reason: 'was asked as "an American Indian infant"' },
  { word: 'pappoose', group: 'dated racial term', reason: 'a spelling of "papoose"' },
  { word: 'miscegenation', group: 'dated racial term', reason: 'was asked as "reproduction by parents of different races"' },
  { word: 'miscegenate', group: 'dated racial term', reason: 'was asked as "marry or cohabit with a person of another race"' },
  { word: 'blackface', group: 'dated racial term', reason: 'was asked as "the makeup (usually burnt cork) used by a performer in order to imitate a Negro"' },
  { word: 'oriental', group: 'dated racial term', reason: 'dated as a word for people and things of East Asia; was asked as "denoting or characteristic of countries of the Far East"' },

  // --- Dated disability terms ---
  { word: 'mongolism', group: 'dated disability term', reason: 'an offensive old name for Down syndrome; was asked as that' },
  { word: 'mongolianism', group: 'dated disability term', reason: 'an offensive old name for Down syndrome; was asked as that' },
  { word: 'mongoloid', group: 'dated disability term', reason: `${SLUR_BY_THE_DICTIONARY}: "(offensive) of or relating to or suffering from Down syndrome"; another meaning was a wrong answer` },
  { word: 'feebleminded', group: 'dated disability term', reason: 'was asked as "retarded in intellectual development"' },
  { word: 'feeblemindedness', group: 'dated disability term', reason: 'the noun of "feebleminded"; was a wrong answer' },
  { word: 'crippled', group: 'dated disability term', reason: 'was asked as "disabled in the feet or legs"' },
  { word: 'midget', group: 'dated disability term', reason: 'offensive as a word for a person of short stature; was asked as "a person who is markedly small"' },
  { word: 'retarded', group: 'dated disability term', reason: 'was asked as "relatively slow in mental or emotional or physical development"' },
];

export const RETIRED_MEANINGS: RetiredMeaning[] = [
  {
    definition: 'a member of an uncivilized people',
    pos: 'n',
    group: 'dated racial term',
    reason: 'the colonial sense of "savage" and "barbarian"; their other meanings stay',
    words: ['savage', 'barbarian'],
  },
  {
    definition: 'a person who belongs to an early stage of civilization',
    pos: 'n',
    group: 'dated racial term',
    reason: '"primitive" as a noun for a person; its other meanings stay',
    words: ['primitive', 'primitive person'],
  },
  {
    definition: 'a person of subnormal intelligence',
    pos: 'n',
    group: 'dated disability term',
    reason: 'the old clinical grades of intellectual disability, used as names for a person',
    words: ['idiot', 'imbecile', 'moron', 'cretin', 'retard', 'changeling', 'half-wit'],
  },
  {
    definition: 'having a mental age of three to seven years',
    pos: 'a',
    group: 'dated disability term',
    reason: 'the old clinical grade "imbecile", as an adjective',
    words: ['imbecile', 'imbecilic', 'idiotic'],
  },
  {
    definition: 'having a mental age of between eight and twelve years',
    pos: 'a',
    group: 'dated disability term',
    reason: 'the old clinical grade "moron", as an adjective',
    words: ['moronic'],
  },
  {
    definition: 'extreme mental retardation',
    pos: 'n',
    group: 'dated disability term',
    reason: 'the old clinical grade "idiocy"',
    words: ['idiocy', 'amentia'],
  },
  {
    definition: 'retardation more severe than a moron but not as severe as an idiot',
    pos: 'n',
    group: 'dated disability term',
    reason: 'the old clinical grade "imbecility"',
    words: ['imbecility'],
  },
  {
    definition: 'mild mental retardation',
    pos: 'n',
    group: 'dated disability term',
    reason: 'the old clinical grade "moronity"',
    words: ['moronity', 'mental deficiency'],
  },
  {
    definition: 'someone who is unable to walk normally because of an injury or disability to the legs or back',
    pos: 'n',
    group: 'dated disability term',
    reason: '"cripple" as a word for a person; the verb stays',
    words: ['cripple'],
  },
];

/**
 * Phrases that have a retired word in them by accident of spelling, and are
 * not retired: the word in them is a different word.
 */
const PHRASES_LEFT_ALONE = new Set([
  'ecce homo', // Latin: "behold the man"
]);

function meaningKey(pos: string, definition: string): string {
  // Adjectives come as heads ('a') and satellites ('s'); to a player they are one part of speech
  return `${pos === 's' ? 'a' : pos}:${definition.trim().toLowerCase()}`;
}

/** The decisions made in the admin, as services/retirementService.ts reads them from the database. */
export interface RetirementDecisions {
  words: RetiredWord[];
  meanings: RetiredMeaning[];
  /**
   * Every sense those words and meanings cover, worked out when each decision
   * was made. The bank's stored pools hold senses by id, so this is how a pool
   * is asked about (isRetiredSense).
   */
  senseIds: number[];
  /** Changes whenever the decisions do: for anything that remembers an answer and must know when to forget it */
  stamp: string;
}

const NO_DECISIONS: RetirementDecisions = { words: [], meanings: [], senseIds: [], stamp: '' };

// What is retired now: the built-in lists, plus the decisions last handed over
let wordByName = new Map<string, RetiredWord>();
let meaningByDefinition = new Map<string, RetiredMeaning>();
let decidedSenses = new Set<number>();
let decisionStamp = '';

/**
 * Take the decisions made in the admin into account, from now on. Called by
 * retirementService with what the database holds; called with nothing, the
 * built-in lists stand alone. Where a decision and a built-in entry are about
 * the same word or meaning, the built-in entry is the one that answers.
 */
export function useRetirementDecisions(decisions: RetirementDecisions = NO_DECISIONS): void {
  wordByName = new Map([
    ...decisions.words.map(entry => [entry.word.trim().toLowerCase(), entry] as [string, RetiredWord]),
    ...RETIRED_WORDS.map(entry => [entry.word, entry] as [string, RetiredWord]),
  ]);
  meaningByDefinition = new Map([
    ...decisions.meanings.map(entry => [meaningKey(entry.pos, entry.definition), entry] as [string, RetiredMeaning]),
    ...RETIRED_MEANINGS.map(entry => [meaningKey(entry.pos, entry.definition), entry] as [string, RetiredMeaning]),
  ]);
  decidedSenses = new Set(decisions.senseIds);
  decisionStamp = decisions.stamp;
}

useRetirementDecisions();

/** Changes whenever the decisions in force do. */
export function retirementStamp(): string {
  return decisionStamp;
}

/**
 * Is this sense one that a decision made in the admin retires?
 *
 * For asking about a sense known only by its id: an entry in a stored pool.
 * (Built-in retirements are not in it: a pool never holds those, because the
 * bank is built without them.)
 */
export function isRetiredSense(senseId: number): boolean {
  return decidedSenses.has(senseId);
}

/** What is known about a word in one meaning, for deciding whether it is retired. */
export interface RetirementCheck {
  /** The word as the dictionary lists it: lower case, perhaps a phrase */
  lemma: string;
  /** Its capitalised form, when it is a proper name */
  cased?: string | null;
  /** The meaning's part of speech and definition, when a particular meaning is being asked about */
  pos?: string;
  definition?: string;
}

/**
 * The retired word a word or phrase is or holds, or undefined.
 *
 * A word is matched whole. A phrase is matched by any of its words ("negro
 * vine", "fag end"), unless it is a proper name: a place such as "Sierra
 * Madre Oriental" is a name, not a use of the word.
 */
export function retiredWordIn(lemma: string, cased?: string | null): RetiredWord | undefined {
  return findWordIn(wordByName, lemma, cased);
}

function findWordIn<T>(retired: Map<string, T>, lemma: string, cased?: string | null): T | undefined {
  const word = lemma.trim().toLowerCase();
  const whole = retired.get(word);
  if (whole) return whole;

  if (PHRASES_LEFT_ALONE.has(word)) return undefined;
  if (cased && cased !== cased.toLowerCase()) return undefined;

  const parts = word.split(/[^a-z]+/).filter(Boolean);
  if (parts.length < 2) return undefined;
  for (const part of parts) {
    const entry = retired.get(part);
    if (entry) return entry;
  }
  return undefined;
}

/**
 * Would retiring `word` retire this dictionary entry? True for the word
 * itself and for a phrase with the word in it, by the same rule retiredWordIn
 * applies. For working out what a decision covers before it is made.
 */
export function wordCovers(word: string, lemma: string, cased?: string | null): boolean {
  return findWordIn(new Map([[word.trim().toLowerCase(), true]]), lemma, cased) === true;
}

/** Are these two the same meaning, as retiredMeaning matches them? */
export function sameMeaning(pos: string, definition: string, otherPos: string, otherDefinition: string): boolean {
  return meaningKey(pos, definition) === meaningKey(otherPos, otherDefinition);
}

/** The retired meaning a definition is, or undefined. */
export function retiredMeaning(pos: string | undefined, definition: string | undefined): RetiredMeaning | undefined {
  if (!pos || !definition) return undefined;
  return meaningByDefinition.get(meaningKey(pos, definition));
}

/**
 * Why a word in one meaning is retired, or null if it is not: the entry it
 * falls under, word first.
 */
export function retirement(check: RetirementCheck): RetiredWord | RetiredMeaning | null {
  return retiredWordIn(check.lemma, check.cased) ?? retiredMeaning(check.pos, check.definition) ?? null;
}

/** Is this word, in this meaning, retired? */
export function isRetired(check: RetirementCheck): boolean {
  return retirement(check) !== null;
}

/** The reason string the curation rules report for a retired headword. */
export const RETIRED_REJECTION = 'retired word';

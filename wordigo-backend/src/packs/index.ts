/**
 * Packs: runs with their own word list.
 *
 * A pack is something a player chooses to start, like a mode. It sits beside
 * Word Categories, not around it: Word Categories still decide what an
 * endless run or a sprint asks, and a pack is a different game with a list of
 * its own.
 *
 * There are two kinds:
 *
 *   theme  drawn from the dictionary's own groupings: every word WordNet
 *          files under a concept ("kinds of nonsense" is everything under
 *          "nonsense"). No outside word list is involved.
 *   list   a fixed list of words from an outside source (test-prep and
 *          classroom lists). Each must name its source and a licence that
 *          allows commercial use. None is shipped yet: see LIST_PACKS.
 *
 * A pack only ever asks words that are already in the question bank, so it
 * cannot add a word to the game. Its words are worked out from the
 * definition the first time it is needed and remembered.
 *
 * A concept sometimes pulls in words that do not belong to the theme: the
 * dictionary files "shandy" and "syllabub" under small amounts (as servings),
 * and "anthill" under natural elevations. A theme can name what to leave out:
 * a concept beneath its own (`without`), which goes with everything under it,
 * or a single word (`withoutWords`). Every theme's list was read before it
 * was shipped; read it again after changing one (the list is printed by
 * `npm run check:themes`).
 *
 * How far a player has got through a pack is not kept anywhere: it is read
 * from their personal lexicon each time (see game/packRun.ts).
 */

export interface PackRoot {
  /** A word for the concept, as WordNet spells it */
  lemma: string;
  /** Part of speech: n, v, a or r */
  pos: string;
  /** Words that appear in the concept's definition, to pick the right meaning of the word */
  definitionIncludes: string;
}

export interface PackDefinition {
  key: string;
  kind: 'theme' | 'list';
  /** The pack's name, set as a headword: "non·sense" */
  headword: string;
  /** What comes after the headword: "noun, in 34 varieties" is built from this */
  pos: string;
  /** A definition-style description */
  definition: string;
  /** theme: the concepts whose words make up the pack */
  roots?: PackRoot[];
  /** theme: concepts beneath those that do not belong. Their own words are left out, and everything under them. */
  without?: PackRoot[];
  /** theme: single words that do not belong, lower case */
  withoutWords?: string[];
  /** list: the words themselves, lower case */
  words?: string[];
  /** list: where the list came from, and the licence it is used under */
  source?: string;
  licence?: string;
  /**
   * Whether the pack is one of the subscription's "themed lists". Nothing is
   * locked while the plan gate is off (see game/plans.ts), which is the default.
   */
  premium?: boolean;
}

/** Themed runs: words the dictionary itself groups together. */
export const THEME_PACKS: PackDefinition[] = [
  {
    key: 'nonsense',
    kind: 'theme',
    headword: 'non·sense',
    pos: 'noun',
    definition: 'words for kinds of nonsense: balderdash, bunkum and their many relations',
    roots: [{ lemma: 'nonsense', pos: 'n', definitionIncludes: 'convey no meaning' }],
    premium: true,
  },
  {
    key: 'walking',
    kind: 'theme',
    headword: 'ways of walk·ing',
    pos: 'verb',
    definition: 'to go on foot, but not just anyhow: to amble, to totter, to traipse',
    roots: [{ lemma: 'walk', pos: 'v', definitionIncludes: 'use one\'s feet' }],
    premium: true,
  },
  {
    key: 'talking',
    kind: 'theme',
    headword: 'ways of talk·ing',
    pos: 'verb',
    definition: 'to say something, in every manner of saying it: to drone, to prattle, to blurt',
    roots: [
      { lemma: 'talk', pos: 'v', definitionIncludes: 'exchange thoughts' },
      { lemma: 'talk', pos: 'v', definitionIncludes: 'express in speech' },
    ],
    premium: true,
  },
  {
    key: 'winds',
    kind: 'theme',
    headword: 'winds',
    pos: 'plural noun',
    definition: 'air in motion, by the names sailors and poets gave it',
    roots: [{ lemma: 'wind', pos: 'n', definitionIncludes: 'air moving' }],
    premium: true,
  },
  {
    key: 'sounds',
    kind: 'theme',
    headword: 'kinds of sound',
    pos: 'verb',
    definition: 'to make a noise, and to say which: to clang, to sough, to tintinnabulate',
    roots: [{ lemma: 'sound', pos: 'v', definitionIncludes: 'make a certain noise or sound' }],
    premium: true,
  },
  {
    key: 'deceivers',
    kind: 'theme',
    headword: 'swin·dlers and de·ceiv·ers',
    pos: 'plural noun',
    definition: 'those who lead you to believe what is not so: the charlatan, the shill, the mountebank',
    roots: [{ lemma: 'deceiver', pos: 'n', definitionIncludes: 'leads you to believe something that is not true' }],
    premium: true,
  },
  {
    key: 'spirits',
    kind: 'theme',
    headword: 'spir·its and mon·sters',
    pos: 'plural noun',
    definition: 'beings nobody has met and everybody has heard of: the banshee, the kelpie, the manticore',
    roots: [
      { lemma: 'spiritual being', pos: 'n', definitionIncludes: 'an incorporeal being believed to have powers' },
      { lemma: 'imaginary being', pos: 'n', definitionIncludes: 'a creature of the imagination' },
    ],
    // The people in novels are imaginary beings too, to the dictionary
    without: [{ lemma: 'character', pos: 'n', definitionIncludes: 'an imaginary person represented in a work of fiction' }],
    premium: true,
  },
  {
    key: 'land',
    kind: 'theme',
    headword: 'lay of the land',
    pos: 'noun',
    definition: 'where the ground rises, where it dips and where the water lies: a butte, a corrie, a tarn',
    roots: [
      { lemma: 'natural elevation', pos: 'n', definitionIncludes: 'a raised or elevated geological formation' },
      { lemma: 'natural depression', pos: 'n', definitionIncludes: 'a sunken or depressed geological formation' },
      { lemma: 'body of water', pos: 'n', definitionIncludes: "the part of the earth's surface covered with water" },
    ],
    without: [
      // Holes rather than landforms: burrows, potholes, the divot a golf club leaves
      { lemma: 'hollow', pos: 'n', definitionIncludes: 'a depression hollowed out of solid matter' },
      // The work of ants and moles
      { lemma: 'anthill', pos: 'n', definitionIncludes: 'a mound of earth made by ants' },
      { lemma: 'molehill', pos: 'n', definitionIncludes: 'a mound of earth made by moles' },
      // On Mars, and not there either
      { lemma: 'canal', pos: 'n', definitionIncludes: 'an indistinct surface feature of Mars' },
    ],
    premium: true,
  },
  {
    key: 'amounts',
    kind: 'theme',
    headword: 'small and large a·mounts',
    pos: 'plural noun',
    definition: 'how much, without ever saying how much: a smidgen, a modicum, oodles',
    roots: [
      { lemma: 'small indefinite quantity', pos: 'n', definitionIncludes: 'an indefinite quantity that is below average size' },
      { lemma: 'large indefinite quantity', pos: 'n', definitionIncludes: 'an indefinite quantity that is above the average in size' },
    ],
    // Servings of food and drink: a cutlet, a shandy, a syllabub
    without: [{ lemma: 'helping', pos: 'n', definitionIncludes: 'an individual quantity of food or drink taken as part of a meal' }],
    // An obscenity; a teardrop; things to chew or dip; "something reduced to its minimal form"
    withoutWords: ['diddlyshit', 'tear', 'chaw', 'sop', 'sops', 'skeleton'],
    premium: true,
  },
  {
    key: 'faultfinding',
    kind: 'theme',
    headword: 'ways of find·ing fault',
    pos: 'verb',
    definition: 'to say that something is wrong, from a mild word to a roasting: to chide, to decry, to excoriate',
    roots: [{ lemma: 'criticize', pos: 'v', definitionIncludes: 'find fault with; express criticism of' }],
    premium: true,
  },
  {
    key: 'insults',
    kind: 'theme',
    headword: 'in·sults and rude·ness',
    pos: 'plural noun',
    definition: 'disrespect put into words, or into a curl of the lip: a jeer, a calumny, a sneer',
    roots: [{ lemma: 'discourtesy', pos: 'n', definitionIncludes: 'an expression of lack of respect' }],
    premium: true,
  },
];

/**
 * Packs made from outside word lists (test prep, classroom lists).
 *
 * Empty on purpose. A list goes here only with a source and a licence that
 * allows commercial use; none has been found and checked yet, so the
 * mechanism is in place and the lists are missing. A list's words are
 * matched against the question bank, and words the bank does not have are
 * simply not asked.
 */
export const LIST_PACKS: PackDefinition[] = [];

export const ALL_PACKS: PackDefinition[] = [...THEME_PACKS, ...LIST_PACKS];

export function findPack(key: unknown): PackDefinition | undefined {
  return typeof key === 'string' ? ALL_PACKS.find(pack => pack.key === key) : undefined;
}

/** A pack must have at least this many words in the bank to be offered. */
export const MIN_PACK_WORDS = 10;

/** Words asked in one run of a pack. */
export const PACK_RUN_LENGTH = 20;

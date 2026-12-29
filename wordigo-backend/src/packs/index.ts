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

/**
 * Look-alike words: "prodigy" and "progeny", "affect" and "effect".
 *
 * For a hard question, the definition of a word that looks like the one being
 * asked is a fair and interesting trap: it catches a player who half-knows
 * the word and has it confused with its neighbour. This module finds, for a
 * word, the other words close to it in spelling.
 *
 * Two words look alike when they are nearly the same length and either
 *   - differ by a single letter anywhere ("affect" / "effect"), or
 *   - begin with the same three letters, end with the same letter, and differ
 *     only in a few letters between ("prodigy" / "progeny", "probity").
 * Pairs that are really one word in two forms are left out ("baked" / "baker").
 * Spelling variants share a meaning, and derivations are linked in WordNet;
 * the caller excludes both.
 *
 * Pure. Used when the question bank is generated.
 */

/** The shortest word that can have a look-alike: shorter words are all near each other. */
export const MIN_LOOKALIKE_LENGTH = 5;

/** How many letters may differ, for words of a given length. */
function allowedDistance(length: number): number {
  if (length >= 7) return 3;
  if (length >= 6) return 2;
  return 1;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

function commonSuffixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

/**
 * Edit distance between two words (insertions, deletions, substitutions),
 * giving up once it passes `limit`.
 */
export function editDistance(a: string, b: string, limit: number = Infinity): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;

  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);

  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;

    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      current.push(value);
      if (value < rowMin) rowMin = value;
    }

    if (rowMin > limit) return limit + 1;
    previous = current;
  }

  return previous[b.length];
}

// Endings that make another form of the same word rather than another word
const FAMILY_ENDINGS = ['ing', 'est', 'ed', 'es', 'er', 'ly', 's', 'd', 'r', 'y'];

/** A word, and what is left of it with one ending taken off. */
function possibleBases(word: string): string[] {
  const bases = [word];
  for (const ending of FAMILY_ENDINGS) {
    if (word.length - ending.length >= 4 && word.endsWith(ending)) {
      bases.push(word.slice(0, -ending.length));
    }
  }
  return bases;
}

/**
 * Are the two one word in two forms ("baked" / "baker", "moral" / "morals")?
 * Words that merely contain each other are not: "human" / "humane" and
 * "consul" / "consult" are different words, and good traps.
 */
export function sameWordFamily(a: string, b: string): boolean {
  const basesOfB = new Set(possibleBases(b));
  if (possibleBases(a).some(base => basesOfB.has(base))) return true;

  // The same long stem with a different ending: "insurrectionist" /
  // "insurrectionism", "lycanthropy" / "lycanthrope". ("stationary" /
  // "stationery" differ inside the word and end alike, so they are not this.)
  const prefix = commonPrefixLength(a, b);
  // Both must have an ending of their own after the shared stem: one word
  // simply containing the other ("human" / "humane") is not an alternation.
  const endingA = a.length - prefix;
  const endingB = b.length - prefix;
  return prefix >= 5
    && commonSuffixLength(a, b) === 0
    && endingA >= 1 && endingA <= 3
    && endingB >= 1 && endingB <= 3;
}

/**
 * How alike two different words look: 0 if they do not look alike at all,
 * otherwise higher for a closer match (used to rank a word's look-alikes).
 */
export function lookalikeScore(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length < MIN_LOOKALIKE_LENGTH || b.length < MIN_LOOKALIKE_LENGTH) return 0;
  if (Math.abs(a.length - b.length) > 1) return 0;

  const length = Math.max(a.length, b.length);
  const prefix = commonPrefixLength(a, b);
  const suffix = commonSuffixLength(a, b);

  // A quick way out before the costly comparison: look-alikes always share
  // a beginning or an end
  if (prefix < 3 && suffix < 3) return 0;

  const limit = allowedDistance(length);
  const distance = editDistance(a, b, limit);
  if (distance > limit) return 0;

  // One letter out is a look-alike wherever the letter is. Further apart, the
  // words must start and end alike ("prodigy" / "progeny"), or share a long
  // ending and differ only at the start ("accept" / "except"), so the eye
  // takes one for the other.
  const sameFrame = prefix >= 3 && suffix >= 1;
  const sameEnding = suffix >= 4 && distance <= 2;
  if (distance > 1 && !sameFrame && !sameEnding) return 0;

  if (sameWordFamily(a, b)) return 0;

  // Closer spelling first; among equals, the longer shared frame
  return (limit - distance + 1) * 100 + (prefix + suffix) * 10 - Math.abs(a.length - b.length);
}

/** A word that can be found as someone's look-alike. */
export interface LookalikeEntry<T> {
  /** Lower-case spelling */
  word: string;
  /** Part of speech; only words of the same one are compared */
  pos: string;
  value: T;
}

/**
 * Finds the look-alikes of a word among a fixed set of words.
 */
export class LookalikeIndex<T> {
  /** Entries by part of speech and first three letters, and by part of speech and last three */
  private readonly byStart = new Map<string, Array<LookalikeEntry<T>>>();
  private readonly byEnd = new Map<string, Array<LookalikeEntry<T>>>();

  constructor(entries: Iterable<LookalikeEntry<T>>) {
    for (const entry of entries) {
      if (entry.word.length < MIN_LOOKALIKE_LENGTH) continue;
      push(this.byStart, `${entry.pos}:${entry.word.slice(0, 3)}`, entry);
      push(this.byEnd, `${entry.pos}:${entry.word.slice(-3)}`, entry);
    }
  }

  /** The look-alikes of `word`, closest first. */
  find(word: string, pos: string, max: number = 3): Array<LookalikeEntry<T>> {
    if (word.length < MIN_LOOKALIKE_LENGTH) return [];

    const scored = new Map<LookalikeEntry<T>, number>();
    const candidates = [
      ...(this.byStart.get(`${pos}:${word.slice(0, 3)}`) ?? []),
      ...(this.byEnd.get(`${pos}:${word.slice(-3)}`) ?? []),
    ];

    for (const candidate of candidates) {
      if (scored.has(candidate)) continue;
      const score = lookalikeScore(word, candidate.word);
      if (score > 0) scored.set(candidate, score);
    }

    return Array.from(scored.entries())
      // Ties are broken by spelling so the result does not depend on the order entries were added
      .sort((a, b) => b[1] - a[1] || a[0].word.localeCompare(b[0].word))
      .slice(0, max)
      .map(([entry]) => entry);
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

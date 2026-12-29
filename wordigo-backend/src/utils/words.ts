/**
 * Small helpers for showing dictionary words. One copy, used everywhere a
 * word or its part of speech is displayed.
 */

const POS_NAMES: Record<string, string> = {
  n: 'noun',
  v: 'verb',
  a: 'adjective',
  r: 'adverb',
  // WordNet's "satellite" adjectives are adjectives to a reader
  s: 'adjective',
};

/** "noun", "verb"... for WordNet's one-letter part-of-speech code. */
export function posName(pos: string): string;
export function posName(pos: string | null | undefined): string | undefined;
export function posName(pos: string | null | undefined): string | undefined {
  if (!pos) return undefined;
  return POS_NAMES[pos] || pos;
}

/**
 * A word as it should be shown: WordNet's lemmas are all lower case, and the
 * capitalised form of a name or abbreviation ("Humber", "NATO") is kept
 * separately.
 */
export function displayWord(word: {
  lemma: string;
  cased?: string | null;
  casedwordid?: number | null;
}): string {
  return word.casedwordid && word.casedwordid > 0 && word.cased ? word.cased : word.lemma;
}

/** The same, for a sense loaded with its `words` and `casedwords` relations. */
export function displayWordOfSense(sense: {
  casedwordid: number | null;
  casedwords?: { cased: string } | null;
  words: { lemma: string };
}): string {
  return displayWord({
    lemma: sense.words.lemma,
    cased: sense.casedwords?.cased,
    casedwordid: sense.casedwordid,
  });
}

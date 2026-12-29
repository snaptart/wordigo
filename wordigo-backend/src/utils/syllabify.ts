/**
 * Splits a word's spelling into syllables for the dictionary-style headword
 * ("de·fin·able").
 *
 * The breaks come from standard English hyphenation patterns, which are
 * conservative: they rarely put a break in the wrong place but often leave
 * one out ("aban·don"). When the syllable count is known (CMUdict, or counted
 * from the IPA), the missing breaks are added with a simple vowel-and-
 * consonant rule ("a·ban·don").
 *
 * Words with spaces or hyphens are handled one part at a time, so a break
 * never lands beside the hyphen ("tan·sy-smell·ing", never "tan·sy-s·mel·ling").
 * A part with no vowel is never left on its own.
 *
 * Pure. Used when the question bank is generated and when a word is served.
 */

import { hyphenateSync } from 'hyphen/en-us';

const BREAK = '\u00AD'; // soft hyphen: what the hyphenation library inserts
const VOWEL = /[aeiouy]/i;

/** Consonant pairs that can start a syllable, so a break goes before them ("ta·ble", "se·cret"). */
const ONSET_CLUSTERS = new Set([
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr', 'ph', 'pl', 'pr',
  'qu', 'sh', 'th', 'tr', 'tw', 'wh', 'wr', 'str', 'spr', 'scr', 'spl', 'thr', 'shr', 'chr',
]);

/**
 * Count the syllables in an IPA transcription: one per vowel sound, where a
 * diphthong (aɪ, eɪ, oʊ...) or a long vowel is a single sound.
 */
export function countIpaSyllables(ipa: string): number {
  const sounds = ipa.match(/aɪ|aʊ|eɪ|oʊ|əʊ|ɔɪ|eə|ɪə|ʊə|[aeiouyəɑɛɪɔʊæʌɜɝɚɐɒʉɨɵøœ]ː?|[lmnɹr]̩/g);
  return sounds ? sounds.length : 0;
}

/** Rough syllable count from spelling, for words with no pronunciation data. */
export function countSpellingSyllables(word: string): number {
  const lower = word.toLowerCase().replace(/[^a-z]/g, '');
  if (lower.length <= 3) return 1;

  // A final silent e ("create", "fire", "gates") is not a syllable; "-le" after
  // a consonant is ("table", "measles"), and so is "-es" after a hiss ("boxes")
  const trimmed = /[^aeiouy]les?$/.test(lower)
    ? lower
    : lower.replace(/([^aeiouy])e$/, '$1').replace(/([^aeiouysxzcg])es$/, '$1s');
  const groups = trimmed.match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * Split one unbroken run of letters into syllables.
 * `target` is how many syllables it has, when known.
 */
function syllabifyPart(part: string, target?: number): string[] {
  if (part.length <= 2 || !VOWEL.test(part)) return [part];

  let pieces = hyphenateSync(part, { minWordLength: 3 }).split(BREAK).filter(piece => piece.length > 0);
  pieces = mergeVowelless(pieces);

  if (target && target > 0) {
    // Too many: join the shortest neighbours until the count fits
    while (pieces.length > target) {
      let at = 0;
      for (let i = 1; i < pieces.length - 1; i++) {
        if (pieces[i].length + pieces[i + 1].length < pieces[at].length + pieces[at + 1].length) at = i;
      }
      pieces.splice(at, 2, pieces[at] + pieces[at + 1]);
    }

    // Too few: split the piece that most clearly holds two syllables
    while (pieces.length < target) {
      let best = -1;
      let bestSplit: [string, string] | null = null;
      for (let i = 0; i < pieces.length; i++) {
        const split = splitOnce(pieces[i], i === pieces.length - 1);
        if (split && (best === -1 || pieces[i].length > pieces[best].length)) {
          best = i;
          bestSplit = split;
        }
      }
      if (!bestSplit) break; // nothing left that can be split sensibly
      pieces.splice(best, 1, ...bestSplit);
    }
  }

  return pieces;
}

/**
 * A piece with no vowel ("ph", "s") is not a syllable: it starts the piece
 * after it ("ra·ph·er" becomes "ra·pher"), or ends the one before if it is last.
 * A break is never left straight after an apostrophe ("O'Brien").
 */
function mergeVowelless(pieces: string[]): string[] {
  const merged: string[] = [];
  let carry = '';
  for (const piece of pieces) {
    const whole = carry + piece;
    if (!VOWEL.test(whole) || whole.endsWith("'")) {
      carry = whole;
      continue;
    }
    merged.push(whole);
    carry = '';
  }
  if (carry) {
    if (merged.length > 0) merged[merged.length - 1] += carry;
    else merged.push(carry);
  }
  return merged;
}

/**
 * Split a piece between its first two vowel groups, or return null if it has
 * only one. `isLast` says the piece ends the word, where a final e is silent.
 */
function splitOnce(piece: string, isLast: boolean): [string, string] | null {
  const lower = piece.toLowerCase();
  const groups: Array<{ start: number; end: number }> = [];
  const pattern = /[aeiouy]+/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(lower)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    // A leading y is a consonant ("yel·low")
    if (start === 0 && match[0] === 'y') continue;
    // A final silent e does not make a syllable ("gate"), except in "-le" ("ble")
    if (isLast && end === lower.length && match[0] === 'e' && start > 0 && lower[start - 1] !== 'l') continue;
    groups.push({ start, end });
  }

  if (groups.length < 2) return null;

  const [first, second] = groups;
  const between = lower.slice(first.end, second.start);
  let breakAt: number;

  if (between.length <= 1) {
    // V·CV: "o·pen", "a·ban"
    breakAt = first.end;
  } else {
    // Keep a cluster that can start a syllable together ("la·bly"); otherwise
    // break before the last consonant ("tan·sy", "pump·kin")
    const lastThree = between.slice(-3);
    const lastTwo = between.slice(-2);
    const onset = ONSET_CLUSTERS.has(lastThree) ? 3 : ONSET_CLUSTERS.has(lastTwo) ? 2 : 1;
    breakAt = second.start - Math.min(onset, between.length);
    // Doubled consonants always split down the middle ("bet·ter")
    if (between.length === 2 && between[0] === between[1]) breakAt = first.end + 1;
  }

  const head = piece.slice(0, breakAt);
  const tail = piece.slice(breakAt);
  if (!head || !tail || !VOWEL.test(head) || !VOWEL.test(tail)) return null;
  return [head, tail];
}

/**
 * Syllables of a word as displayed, in order. Spaces and hyphens stay
 * attached to the end of the syllable before them, so joining the result with
 * nothing gives back the word.
 *
 * @param syllableCount the word's syllable count, if known from pronunciation
 *   data. A guess from the spelling is not good enough: pass nothing instead.
 */
export function syllabify(word: string, syllableCount?: number | null): string[] {
  if (!word) return [];

  // Letters (and apostrophes) are parts; everything else separates them
  const tokens = word.match(/[A-Za-z']+|[^A-Za-z']+/g) || [word];
  const parts = tokens.filter(token => /[A-Za-z]/.test(token));

  const syllables: string[] = [];
  for (const token of tokens) {
    if (!/[A-Za-z]/.test(token)) {
      // A separator: keep it with the syllable it follows
      if (syllables.length > 0) syllables[syllables.length - 1] += token;
      else syllables.push(token);
      continue;
    }

    // The known count describes the whole word, so it only helps when the
    // word is a single part. Without one, only the hyphenation breaks are
    // used: fewer dots, but none in the wrong place.
    const target = parts.length === 1 && syllableCount ? syllableCount : undefined;
    const pieces = syllabifyPart(token, target);

    if (syllables.length > 0 && !/[A-Za-z]/.test(syllables[syllables.length - 1])) {
      // Leading punctuation joins the first syllable
      syllables[syllables.length - 1] += pieces.shift();
    }
    syllables.push(...pieces);
  }

  return syllables;
}

/**
 * The headword with its syllable breaks marked: "de·fin·able". No dot is
 * placed next to a space or hyphen, which already separates the parts.
 */
export function formatSyllables(syllables: string[], separator: string = '·'): string {
  let formatted = '';
  for (const syllable of syllables) {
    if (formatted && /[A-Za-z']$/.test(formatted)) formatted += separator;
    formatted += syllable;
  }
  return formatted;
}

/**
 * Builds the pronunciation block shown beside a word from whatever data is
 * available for it. Pure: the caller supplies the lookups.
 *
 * The syllables are always pieces of the word's spelling ("a·ban·don"), never
 * of its phonetic transcription. Pronunciation data is only used to know how
 * many there are.
 */

import { syllabify, formatSyllables, countIpaSyllables } from './syllabify';

export interface PronunciationData {
  ipa: string;
  syllables: string[];
  syllableCount: number;
  formattedSyllables: string;
}

/**
 * @param word the word as displayed
 * @param ipa IPA transcription, if we have one
 * @param cmudictSyllableCount syllable count from CMUdict, if we have one
 */
export function buildPronunciationData(
  word: string,
  ipa: string | null | undefined,
  cmudictSyllableCount: number | null | undefined
): PronunciationData | undefined {
  if (!word) return undefined;

  // CMUdict's count is the more reliable; the transcription is the next best
  const knownCount = cmudictSyllableCount || (ipa ? countIpaSyllables(ipa) : 0) || undefined;
  const syllables = syllabify(word, knownCount);

  return {
    ipa: ipa || '',
    syllables,
    syllableCount: knownCount ?? syllables.length,
    formattedSyllables: formatSyllables(syllables),
  };
}

/**
 * Rebuild a pronunciation block that was stored with the question bank.
 *
 * The bank keeps each option's pronunciation as it was built. Blocks stored
 * before the syllable rules were fixed can hold phonetic fragments or breaks
 * beside a hyphen, so the syllables are worked out again from the word and
 * the stored transcription each time an option is served. Cheap, and it means
 * a change to the syllable rules does not need the bank rebuilt.
 */
export function rebuildPronunciationData(
  word: string,
  stored: PronunciationData | null | undefined
): PronunciationData | undefined {
  if (!stored) return undefined;

  // A stored count is trusted only when it came with a transcription and the
  // stored syllables were spelling, not phonetic fragments (which were
  // miscounted). Otherwise the transcription is counted afresh.
  const storedWasPhonetic = (stored.syllables || []).some(syllable => /[^\x00-\x7F]/.test(syllable));
  const count = stored.ipa && !storedWasPhonetic ? stored.syllableCount : undefined;

  return buildPronunciationData(word, stored.ipa, count);
}

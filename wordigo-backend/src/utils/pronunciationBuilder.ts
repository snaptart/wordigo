/**
 * Builds the pronunciation block shown beside a word from whatever data is
 * available for it. Pure: the caller supplies the lookups.
 */

import {
  parseSyllablesFromIPA,
  formatSyllablesForDisplay,
  getSyllableCountAlgorithmic
} from './pronunciationUtils';
import {
  syllabifyEnglishWord,
  formatEnglishSyllables
} from './englishSyllabifier';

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
  if (ipa) {
    if (cmudictSyllableCount) {
      // Use accurate CMUDict syllable data + English syllabification
      const englishSyllables = syllabifyEnglishWord(word, cmudictSyllableCount);
      return {
        ipa,
        syllables: englishSyllables,
        syllableCount: cmudictSyllableCount,
        formattedSyllables: formatEnglishSyllables(englishSyllables),
      };
    }

    // Fall back to IPA parsing
    const parsed = parseSyllablesFromIPA(ipa);
    return {
      ipa,
      syllables: parsed.syllables,
      syllableCount: parsed.syllableCount,
      formattedSyllables: formatSyllablesForDisplay(
        parsed.syllables,
        parsed.primaryStress,
        parsed.secondaryStress
      ),
    };
  }

  if (cmudictSyllableCount) {
    // Have CMUDict but no IPA - generate English syllables
    const englishSyllables = syllabifyEnglishWord(word, cmudictSyllableCount);
    return {
      ipa: '', // No IPA available
      syllables: englishSyllables,
      syllableCount: cmudictSyllableCount,
      formattedSyllables: formatEnglishSyllables(englishSyllables),
    };
  }

  // Fallback: Use algorithmic syllable counting
  const syllableCount = getSyllableCountAlgorithmic(word);
  if (syllableCount > 0) {
    const englishSyllables = syllabifyEnglishWord(word, syllableCount);
    return {
      ipa: '',
      syllables: englishSyllables,
      syllableCount,
      formattedSyllables: formatEnglishSyllables(englishSyllables),
    };
  }

  return undefined;
}

/**
 * Word Service
 *
 * The shape of a question built live from the dictionary, and the two
 * lookups every such question needs: a word's pronunciation and the
 * player-facing category of its lexical domain.
 *
 * Questions normally come ready-made from the question bank
 * (questionBankService). Building one live (liveQuestionService) is the
 * fallback for when the bank cannot supply enough.
 */

import prisma from '../utils/prisma';
import { buildPronunciationData, PronunciationData } from '../utils/pronunciationBuilder';

/** A word in one meaning, as read from the dictionary. */
export interface WordData {
  wordid: number;
  lemma: string;
  cased?: string | null;
  definition: string;
  casedwordid?: number | null;
  synsetid: number;
  senseid: number;
  lexdomainid: number;
  lexdomainname: string;
  /** Display name from category_groups (via the lexical domain) */
  simpleCategory?: string | null;
  /** Part of speech (n, v, a, r, s) */
  pos?: string;
  /** Full part-of-speech name (noun, verb, adjective, adverb) */
  posName?: string;
  // From wordigo_difficulty_calculated
  word_in_definition?: boolean | null;
  def_num_chars?: number | null;
  overall_difficulty_score?: number | null;
  difficulty_band?: number | null;
  /** The rule that chose this as a wrong answer */
  strategy?: string;
}

/** A question built live: the word, its definition, and three wrong ones. */
export interface GameWord {
  correctWord: WordData & {
    word: string;
    goodDefinition: string;
    strategy: string;
    pronunciation?: PronunciationData;
  };
  wrongWords: Array<WordData & {
    word: string;
    badDefinition: string;
    strategy: string;
    pronunciation?: PronunciationData;
  }>;
  /** Which of the four positions holds the right answer (0-3) */
  defOrder: number;
  /** Suggested seconds to answer */
  timer: number;
}

/**
 * The player-facing category ("Nature & Living Things") for a lexical domain
 * name ("noun.animal"), or null if it has none.
 */
export async function getSimpleCategoryDisplayName(lexdomainCategory?: string | null): Promise<string | null> {
  if (!lexdomainCategory) return null;

  // Category names are static reference data and this is called for every
  // option of every question, so look each one up once per server instance.
  let cached = simpleCategoryCache.get(lexdomainCategory);
  if (!cached) {
    cached = lookupSimpleCategoryDisplayName(lexdomainCategory);
    simpleCategoryCache.set(lexdomainCategory, cached);
  }

  try {
    return await cached;
  } catch (error) {
    // Don't cache failures - the next call should retry
    simpleCategoryCache.delete(lexdomainCategory);
    console.error('Error fetching category group:', error);
    return null;
  }
}

const simpleCategoryCache = new Map<string, Promise<string | null>>();

async function lookupSimpleCategoryDisplayName(lexdomainCategory: string): Promise<string | null> {
  const lexdomain = await prisma.lexdomains.findFirst({
    where: { lexdomainname: lexdomainCategory },
    select: { lexdomainid: true }
  });

  if (!lexdomain) return null;

  const mapping = await prisma.category_group_mappings.findFirst({
    where: { lexdomain_id: lexdomain.lexdomainid },
    include: {
      category_group: {
        select: { display_name: true }
      }
    }
  });

  return mapping?.category_group?.display_name ?? null;
}

/**
 * A word's pronunciation block: its IPA transcription, if we have one, and
 * its syllables (counted from CMUdict when the word is there).
 */
export async function fetchPronunciationData(word: string): Promise<PronunciationData | undefined> {
  const [pronunciationRecords, cmudictRecord] = await Promise.all([
    prisma.wordigo_pronunciations.findMany({
      where: { word },
      take: 1, // Some words have several pronunciations; use the first
    }),
    prisma.wordigo_cmudict_syllables.findFirst({
      where: { word },
    }),
  ]);

  return buildPronunciationData(word, pronunciationRecords[0]?.ipa, cmudictRecord?.syllable_count);
}

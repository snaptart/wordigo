/**
 * Enhanced Word Selection Service
 *
 * Extends word selection with user preferences and filters
 */

import prisma from '../utils/prisma';
import { WordSelectionOptions, WordLengthFilter } from '../types';
import { getUserPreferences, getAdaptiveDifficultyBand } from './userPreferencesService';
import categoryGroupService from './categoryGroupService';
import { GameWord, WordData, getRandomWord as getBasicRandomWord, fetchPronunciationData, getSimpleCategoryDisplayName } from './wordService';
import { getWrongDefinitions } from './wrongDefinitionService';
import { getLinguistWrongDefinitions } from './linguistWrongDefinitionService';

// ============================================================================
// FEATURE FLAG: LINGUIST DIFFICULTY SYSTEM
// ============================================================================
// Toggle between current wrong definition system and linguist's 5-level system
// Set to 'current' for existing behavior, 'linguist' for new system
// Can also be set to 'user_preference' to allow per-user choice (future enhancement)
const WRONG_DEFINITION_STRATEGY: 'current' | 'linguist' | 'user_preference' = 'linguist';

// Word length thresholds
// Note: All filters have min: 0 to allow any word up to the max length
export const WORD_LENGTH_THRESHOLDS = {
  short: { min: 0, max: 7 },
  medium: { min: 0, max: 14 },
  long: { min: 0, max: 42 },
  all: { min: 0, max: 200 }
};

const SENSE_INCLUDE = {
  words: true,
  synsets: {
    include: {
      lexdomains: true
    }
  },
  casedwords: true,
  wordigo_difficulty_calculated: true
} as const;

/**
 * Word selection settings with the user's preferences already applied.
 *
 * Resolving these costs several queries, so callers that need many words
 * (a game's opening batch) resolve once and reuse the result for every word.
 */
export interface ResolvedWordSelection {
  difficultyBand?: number;
  wordLengthFilter: WordLengthFilter;
  allowObscureWords: boolean;
  /** Lexical domain names the correct word must come from (empty = any) */
  categoryPreferences?: string[];
  /** The same categories as lexdomain ids */
  categoryDomainIds?: number[];
}

/**
 * Work out which filters apply to a player: explicit options win, then the
 * user's saved preferences, then the defaults.
 */
export async function resolveWordSelection(
  options: WordSelectionOptions = {}
): Promise<ResolvedWordSelection> {
  let difficultyBand = options.difficultyBand;
  let wordLengthFilter: WordLengthFilter = options.wordLengthFilter || 'all';
  let allowObscureWords = options.allowObscureWords ?? true;
  let categoryPreferences = options.categoryPreferences;

  // If userId is provided, load their preferences
  if (options.userId) {
    const preferences = await getUserPreferences(options.userId);

    // Use adaptive difficulty if enabled
    if (options.useAdaptiveDifficulty || preferences.defaultDifficulty === 'adaptive') {
      difficultyBand = await getAdaptiveDifficultyBand(options.userId);
    } else if (!difficultyBand) {
      // Map difficulty level to band
      difficultyBand = mapDifficultyToband(preferences.defaultDifficulty);
    }

    // Apply user preferences if not explicitly overridden
    wordLengthFilter = options.wordLengthFilter || preferences.wordLengthFilter;
    allowObscureWords = options.allowObscureWords ?? preferences.allowObscureWords;
    categoryPreferences = options.categoryPreferences || (preferences.categoryPreferences as string[] | undefined);

    // Normalize category preferences - expand group keys to lexdomain names if in simple mode
    if (categoryPreferences && categoryPreferences.length > 0) {
      const categoryMode = preferences.categoryMode || 'simple';

      if (categoryMode === 'simple') {
        // Expand group keys to lexdomain names
        const expandedNames = await categoryGroupService.expandGroupKeysToLexdomainNames(
          categoryPreferences
        );

        if (expandedNames.length > 0) {
          categoryPreferences = expandedNames;
        } else {
          console.warn(`[WordSelection] No lexdomains found for group keys:`, categoryPreferences);
        }
      }
    }
  }

  // Resolve category names to lexdomain ids once, rather than once per word
  let categoryDomainIds: number[] | undefined;
  if (categoryPreferences && categoryPreferences.length > 0) {
    const domains = await prisma.lexdomains.findMany({
      where: {
        lexdomainname: { in: categoryPreferences }
      },
      select: { lexdomainid: true }
    });
    categoryDomainIds = domains.map(d => d.lexdomainid);
  }

  return {
    difficultyBand,
    wordLengthFilter,
    allowObscureWords,
    categoryPreferences,
    categoryDomainIds
  };
}

/**
 * Settings a guest keeps on their own device and sends when a game starts:
 * the same Word Categories and word length an account saves on the server.
 */
export interface DeviceSettings {
  wordLengthFilter?: unknown;
  /** Category group keys, as the Settings page lists them */
  categories?: unknown;
}

const MAX_DEVICE_CATEGORIES = 30;

/**
 * Turn a guest's device settings into word filters. Anything unrecognised is
 * ignored, and null is returned when nothing is filtered at all.
 */
export async function resolveDeviceSelection(
  settings: DeviceSettings | null | undefined
): Promise<ResolvedWordSelection | null> {
  if (!settings || typeof settings !== 'object') return null;

  const wordLengthFilter: WordLengthFilter =
    typeof settings.wordLengthFilter === 'string' && settings.wordLengthFilter in WORD_LENGTH_THRESHOLDS
      ? (settings.wordLengthFilter as WordLengthFilter)
      : 'all';

  const groupKeys = Array.isArray(settings.categories)
    ? settings.categories
        .filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 50)
        .slice(0, MAX_DEVICE_CATEGORIES)
    : [];

  let categoryPreferences: string[] | undefined;
  let categoryDomainIds: number[] | undefined;

  if (groupKeys.length > 0) {
    const names = await categoryGroupService.expandGroupKeysToLexdomainNames(groupKeys);
    if (names.length > 0) {
      const domains = await prisma.lexdomains.findMany({
        where: { lexdomainname: { in: names } },
        select: { lexdomainid: true },
      });
      categoryPreferences = names;
      categoryDomainIds = domains.map(domain => domain.lexdomainid);
    }
  }

  if (wordLengthFilter === 'all' && !categoryDomainIds) return null;

  return {
    wordLengthFilter,
    allowObscureWords: true,
    categoryPreferences,
    categoryDomainIds,
  };
}

/**
 * Get a random word with user preferences applied
 * This is the main entry point that should be used instead of getRandomWord
 */
export async function getRandomWordWithPreferences(
  options: WordSelectionOptions = {}
): Promise<GameWord> {
  return getRandomWordForSelection(await resolveWordSelection(options));
}

/**
 * Get a random word for settings that have already been resolved
 */
export async function getRandomWordForSelection(
  selection: ResolvedWordSelection
): Promise<GameWord> {
  return getFilteredRandomWord(selection);
}

/**
 * Get full POS name from abbreviation
 */
function getPosName(pos?: string): string | undefined {
  if (!pos) return undefined;
  const posMap: Record<string, string> = {
    'n': 'noun',
    'v': 'verb',
    'a': 'adjective',
    'r': 'adverb',
    's': 'adjective'
  };
  return posMap[pos] || pos;
}

/**
 * Return string as-is without capitalization
 */
function capitalizeFirstLetter(str: string): string {
  return str;
}

/**
 * Clean word (use cased form if available)
 */
function cleanWord(word: WordData): string {
  return word.casedwordid && word.casedwordid > 0 && word.cased
    ? word.cased
    : word.lemma;
}

/**
 * Lowest and highest sense ids. The WordNet tables never change at runtime,
 * so this is looked up once per server instance.
 */
let senseIdRange: Promise<{ min: number; max: number }> | null = null;

function getSenseIdRange(): Promise<{ min: number; max: number }> {
  if (!senseIdRange) {
    senseIdRange = prisma.senses
      .aggregate({ _min: { senseid: true }, _max: { senseid: true } })
      .then(result => ({
        min: result._min.senseid ?? 1,
        max: result._max.senseid ?? 1
      }));
    senseIdRange.catch(() => {
      // Don't cache a failed lookup
      senseIdRange = null;
    });
  }
  return senseIdRange;
}

/**
 * Pick a random sense matching the filters.
 *
 * Jumps to a random sense id and takes the next matching sense, wrapping round
 * to the start if there is none after it. This is a single indexed lookup and
 * can reach every matching sense. (The previous COUNT + OFFSET approach needed
 * two scans per word and could only ever reach the first 10,000 matches.)
 */
async function pickRandomSense(whereClause: any) {
  const { min, max } = await getSenseIdRange();
  const pivot = min + Math.floor(Math.random() * (max - min + 1));

  const atOrAfterPivot = await prisma.senses.findFirst({
    where: { AND: [whereClause, { senseid: { gte: pivot } }] },
    orderBy: { senseid: 'asc' },
    include: SENSE_INCLUDE
  });

  if (atOrAfterPivot) return atOrAfterPivot;

  return prisma.senses.findFirst({
    where: { AND: [whereClause, { senseid: { lt: pivot } }] },
    orderBy: { senseid: 'asc' },
    include: SENSE_INCLUDE
  });
}

/**
 * Get a random word with specific filters applied
 */
async function getFilteredRandomWord(selection: ResolvedWordSelection): Promise<GameWord> {
  const { difficultyBand, wordLengthFilter, allowObscureWords, categoryDomainIds } = selection;
  const maxAttempts = 50; // Handles edge cases like long words in lower bands

  // Build WHERE clause for filtering
  const whereClause: any = {};

  // Apply difficulty filter using the calculated difficulty table
  // This ensures consistency with what's displayed to users
  if (difficultyBand) {
    whereClause.wordigo_difficulty_calculated = {
      difficulty_band: difficultyBand
    };
  }

  // Apply category preferences (lexical domains)
  if (categoryDomainIds && categoryDomainIds.length > 0) {
    whereClause.synsets = {
      lexdomainid: { in: categoryDomainIds }
    };
  }

  // Apply obscure words filter (word_in_definition)
  if (!allowObscureWords) {
    // Exclude words that appear in their own definition (they're easier)
    // Also could filter by tagcount (rare words have low tagcount)
    whereClause.AND = [
      {
        OR: [
          { wordigo_difficulty_calculated: { word_in_definition: false } },
          { wordigo_difficulty_calculated: { word_in_definition: null } }
        ]
      }
    ];
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const selectedSense = await pickRandomSense(whereClause);

    if (!selectedSense) {
      // No matches with current filters - fall back to basic selection
      console.warn('No words match the current filters, using basic random word');
      return getBasicRandomWord(difficultyBand);
    }

    // Apply word length filter in application layer (more accurate)
    if (wordLengthFilter !== 'all') {
      const wordLength = selectedSense.words.lemma.length;
      const threshold = WORD_LENGTH_THRESHOLDS[wordLengthFilter];

      if (wordLength < threshold.min || wordLength > threshold.max) {
        continue; // Try again
      }
    }

    // Build the GameWord from this sense
    const calculatedDiff = selectedSense.wordigo_difficulty_calculated;
    const correctPos = selectedSense.synsets.pos;

    // Get simple category display name
    const simpleCategory = await getSimpleCategoryDisplayName(calculatedDiff?.lexdomain_category);

    const correctWordData: WordData = {
      wordid: selectedSense.words.wordid,
      lemma: selectedSense.words.lemma,
      cased: selectedSense.casedwords?.cased,
      definition: selectedSense.synsets.definition,
      casedwordid: selectedSense.casedwordid,
      synsetid: selectedSense.synsetid,
      senseid: selectedSense.senseid,
      lexdomainid: selectedSense.synsets.lexdomainid,
      lexdomainname: selectedSense.synsets.lexdomains.lexdomainname,
      simpleCategory,
      pos: correctPos,
      posName: getPosName(correctPos),
      word_in_definition: calculatedDiff?.word_in_definition ?? null,
      def_num_chars: calculatedDiff?.def_char_count ?? null,
      overall_difficulty_score: calculatedDiff?.overall_difficulty_score ? Number(calculatedDiff.overall_difficulty_score) : null,
      difficulty_band: calculatedDiff?.difficulty_band ?? null,
    };

    const wordText = cleanWord(correctWordData);

    // The wrong definitions and the headword's pronunciation don't depend on
    // each other, so fetch them together
    const [wrongWords, pronunciation] = await Promise.all([
      getWrongDefinitionsWithFilter(correctWordData, selection),
      fetchPronunciationData(wordText)
    ]);

    // Random definition order (0-3, which position has the correct answer)
    const defOrder = Math.floor(Math.random() * 4);

    // Calculate timer based on character count
    const DEF_NUM_CHAR_BAND_MULTIPLIER = 15;
    const defCharCount = correctWordData.def_num_chars || 50;
    const charBand = defCharCount < 40 ? 1 : defCharCount < 80 ? 2 : 3;
    const timer = charBand * DEF_NUM_CHAR_BAND_MULTIPLIER;

    // Build the complete game word
    return {
      correctWord: {
        ...correctWordData,
        word: wordText,
        goodDefinition: capitalizeFirstLetter(correctWordData.definition),
        strategy: 'correct',
        pronunciation,
      },
      wrongWords,
      defOrder,
      timer
    };
  }

  // If all attempts failed, fall back to basic random word
  console.warn('Could not find word matching all filters after multiple attempts, using basic random');
  return getBasicRandomWord(difficultyBand);
}

/**
 * Get wrong definitions with word length filter applied
 * This ensures all wrong definitions match the same length criteria as the correct word
 * and optionally filters by category preferences
 */
async function getWrongDefinitionsWithFilter(
  correctWordData: WordData,
  selection: ResolvedWordSelection
): Promise<Array<WordData & { word: string; badDefinition: string; strategy: string; pronunciation?: any }>> {
  const { difficultyBand, wordLengthFilter, allowObscureWords, categoryDomainIds } = selection;
  const wrongWords: Array<WordData & { word: string; badDefinition: string; strategy: string; pronunciation?: any }> = [];
  const excludedSynsetIds: number[] = [correctWordData.synsetid];

  // Get 3 wrong definitions using the selected strategy
  let wrongDefResults: any[];

  if (WRONG_DEFINITION_STRATEGY === 'linguist') {
    // Use the new linguist system
    const linguistResults = await getLinguistWrongDefinitions(
      correctWordData,
      difficultyBand || 3,
      {
        wordLengthFilter,
        categoryDomainIds,
        allowObscureWords,
        excludeSynsetIds: excludedSynsetIds,
        excludeLemmas: [correctWordData.lemma.toLowerCase()]
      }
    );

    // Convert linguist results to expected format
    wrongDefResults = linguistResults.map(lr => ({
      word: lr.word,
      strategy: lr.strategy
    }));

  } else {
    // Use the current/original system
    wrongDefResults = await getWrongDefinitions(correctWordData, difficultyBand, {
      wordLengthFilter,
      categoryDomainIds,
      allowObscureWords
    });
  }

  // Convert results to the format expected by this service
  const pronunciations = await Promise.all(
    wrongDefResults.map(wrongDef => fetchPronunciationData(cleanWord(wrongDef.word)))
  );

  wrongDefResults.forEach((wrongDef, index) => {
    wrongWords.push({
      ...wrongDef.word,
      word: cleanWord(wrongDef.word),
      badDefinition: capitalizeFirstLetter(wrongDef.word.definition),
      strategy: wrongDef.strategy,
      pronunciation: pronunciations[index],
    });
    excludedSynsetIds.push(wrongDef.word.synsetid);
  });

  // Fill any missing slots with random fallback words
  while (wrongWords.length < 3) {
    console.warn(`[WrongDefs] Missing wrong definition ${wrongWords.length + 1}, using fallback`);
    const fallbackWord = await getBasicRandomWord(difficultyBand);
    const fallback = fallbackWord.wrongWords[wrongWords.length];
    wrongWords.push({
      ...fallback,
      strategy: `${fallback.strategy}_fallback`
    });
    excludedSynsetIds.push(fallback.synsetid);
  }

  return wrongWords;
}

/**
 * Map difficulty level string to difficulty band number
 */
function mapDifficultyToband(difficulty: string): number {
  const map: Record<string, number> = {
    'easy': 1,
    'less_easy': 2,
    'medium': 3,
    'hard': 4,
    'hardest': 5,
    'adaptive': 3 // default to medium
  };

  return map[difficulty] || 3;
}

/**
 * Get word statistics for a user based on their preferences
 */
export async function getWordPoolStatistics(
  options: WordSelectionOptions = {}
): Promise<{
  totalMatchingWords: number;
  difficultyBand?: number;
  filters: {
    wordLengthFilter: string;
    allowObscureWords: boolean;
    categories?: string[];
  }
}> {
  let difficultyBand = options.difficultyBand;
  let wordLengthFilter = options.wordLengthFilter || 'all';
  let allowObscureWords = options.allowObscureWords ?? true;
  let categoryPreferences = options.categoryPreferences;

  // If userId is provided, load their preferences
  if (options.userId) {
    const preferences = await getUserPreferences(options.userId);

    if (preferences.defaultDifficulty === 'adaptive') {
      difficultyBand = await getAdaptiveDifficultyBand(options.userId);
    } else {
      difficultyBand = mapDifficultyToband(preferences.defaultDifficulty);
    }

    wordLengthFilter = preferences.wordLengthFilter;
    allowObscureWords = preferences.allowObscureWords;
    categoryPreferences = preferences.categoryPreferences as string[] | undefined;
  }

  // Build WHERE clause
  const whereClause: any = {};

  if (difficultyBand) {
    whereClause.wordigo_difficulty_calculated = {
      difficulty_band: difficultyBand
    };
  }

  if (categoryPreferences && categoryPreferences.length > 0) {
    const domains = await prisma.lexdomains.findMany({
      where: {
        lexdomainname: { in: categoryPreferences }
      },
      select: { lexdomainid: true }
    });

    const domainIds = domains.map(d => d.lexdomainid);
    if (domainIds.length > 0) {
      whereClause.synsets = {
        lexdomainid: { in: domainIds }
      };
    }
  }

  if (!allowObscureWords) {
    if (!whereClause.wordigo_difficulty_calculated) {
      whereClause.wordigo_difficulty_calculated = {};
    }
    whereClause.AND = [
      ...(whereClause.AND || []),
      {
        OR: [
          { wordigo_difficulty_calculated: { word_in_definition: false } },
          { wordigo_difficulty_calculated: { word_in_definition: null } }
        ]
      }
    ];
  }

  const count = await prisma.senses.count({ where: whereClause });

  return {
    totalMatchingWords: count,
    difficultyBand,
    filters: {
      wordLengthFilter,
      allowObscureWords,
      categories: categoryPreferences
    }
  };
}

export default {
  getRandomWordWithPreferences,
  getRandomWordForSelection,
  resolveWordSelection,
  getWordPoolStatistics
};

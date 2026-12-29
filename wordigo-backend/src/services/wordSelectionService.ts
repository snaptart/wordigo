/**
 * Word Selection Service
 *
 * Works out which words a player may be asked: their difficulty band, word
 * length and Word Categories. An account's are saved on the server
 * (user_preferences); a guest's come from their device when a game starts.
 *
 * This only resolves the filters. Fetching questions that match them is the
 * question bank's job (questionBankService), with liveQuestionService as the
 * fallback.
 */

import prisma from '../utils/prisma';
import { WordSelectionOptions, WordLengthFilter } from '../types';
import { getUserPreferences, getAdaptiveDifficultyBand } from './userPreferencesService';
import categoryGroupService from './categoryGroupService';

// Word length thresholds
// Note: All filters have min: 0 to allow any word up to the max length
export const WORD_LENGTH_THRESHOLDS = {
  short: { min: 0, max: 7 },
  medium: { min: 0, max: 14 },
  long: { min: 0, max: 42 },
  all: { min: 0, max: 200 }
};

const DIFFICULTY_BANDS: Record<string, number> = {
  easy: 1,
  less_easy: 2,
  medium: 3,
  hard: 4,
  hardest: 5,
};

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

/** Lexical domain names as ids, in one query. */
async function lexdomainIdsFor(names: string[]): Promise<number[]> {
  const domains = await prisma.lexdomains.findMany({
    where: { lexdomainname: { in: names } },
    select: { lexdomainid: true }
  });
  return domains.map(domain => domain.lexdomainid);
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
      difficultyBand = DIFFICULTY_BANDS[preferences.defaultDifficulty] || 3;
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
  const categoryDomainIds = categoryPreferences && categoryPreferences.length > 0
    ? await lexdomainIdsFor(categoryPreferences)
    : undefined;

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
      categoryPreferences = names;
      categoryDomainIds = await lexdomainIdsFor(names);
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

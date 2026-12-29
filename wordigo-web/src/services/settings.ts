/**
 * A player's settings: difficulty, word length, Word Categories, sound and
 * haptics.
 *
 * An account's settings are saved on the server. A guest's are kept on the
 * device and sent with each game they start, so a guest can choose what they
 * play without signing up. Either way the rest of the app reads and writes
 * them through this module.
 */

import { getUserPreferences, updateUserPreferences } from './api';

export type Difficulty = 'easy' | 'less_easy' | 'medium' | 'hard' | 'hardest' | 'adaptive';
export type WordLength = 'short' | 'medium' | 'long' | 'all';

export interface PlayerSettings {
  defaultDifficulty: Difficulty;
  wordLengthFilter: WordLength;
  /** Word Category group keys. Empty means every category. */
  categories: string[];
  soundEnabled: boolean;
  hapticsEnabled: boolean;
}

export const DEFAULT_SETTINGS: PlayerSettings = {
  defaultDifficulty: 'adaptive',
  wordLengthFilter: 'all',
  categories: [],
  soundEnabled: true,
  hapticsEnabled: true,
};

const GUEST_SETTINGS_KEY = 'wordigo_guest_settings';
const GUEST_BAND_KEY = 'wordigo_guest_band';
/** An account's settings as last loaded or saved on this device (the server's copy is the real one). */
const ACCOUNT_SETTINGS_KEY = 'wordigo_settings_';

const DIFFICULTIES: Difficulty[] = ['easy', 'less_easy', 'medium', 'hard', 'hardest', 'adaptive'];

/** What each difficulty is called, wherever it is named. */
export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  adaptive: 'adaptive',
  easy: 'easy',
  less_easy: 'less easy',
  medium: 'medium',
  hard: 'hard',
  hardest: 'hardest',
};
const WORD_LENGTHS: WordLength[] = ['short', 'medium', 'long', 'all'];

// The settings in force right now, for code that cannot wait on a request
// (the sound played the instant an answer comes back)
let current: PlayerSettings = DEFAULT_SETTINGS;

export function currentSettings(): PlayerSettings {
  return current;
}

/** Make sure a settings object read from storage or the network is well formed. */
function sanitize(raw: Partial<PlayerSettings> | null | undefined): PlayerSettings {
  const value = raw ?? {};
  return {
    defaultDifficulty: DIFFICULTIES.includes(value.defaultDifficulty as Difficulty)
      ? (value.defaultDifficulty as Difficulty)
      : DEFAULT_SETTINGS.defaultDifficulty,
    wordLengthFilter: WORD_LENGTHS.includes(value.wordLengthFilter as WordLength)
      ? (value.wordLengthFilter as WordLength)
      : DEFAULT_SETTINGS.wordLengthFilter,
    categories: Array.isArray(value.categories)
      ? value.categories.filter((key): key is string => typeof key === 'string')
      : [],
    soundEnabled: typeof value.soundEnabled === 'boolean' ? value.soundEnabled : DEFAULT_SETTINGS.soundEnabled,
    hapticsEnabled: typeof value.hapticsEnabled === 'boolean' ? value.hapticsEnabled : DEFAULT_SETTINGS.hapticsEnabled,
  };
}

function readGuestSettings(): PlayerSettings {
  try {
    const stored = localStorage.getItem(GUEST_SETTINGS_KEY);
    return sanitize(stored ? JSON.parse(stored) : null);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Keep a copy of an account's settings on this device, to show before the server has answered. */
function rememberAccountSettings(userId: number, settings: PlayerSettings): void {
  try {
    localStorage.setItem(ACCOUNT_SETTINGS_KEY + userId, JSON.stringify(settings));
  } catch {
    // The settings are simply shown a moment later next time
  }
}

/**
 * The settings as this device last knew them, without asking the server: a
 * guest's own, or the copy kept of an account's. Null if an account's have
 * never been loaded here. For what is shown at once (the start screen);
 * a game is always started with what `loadSettings` returns.
 */
export function rememberedSettings(userId?: number): PlayerSettings | null {
  if (!userId) return readGuestSettings();

  try {
    const stored = localStorage.getItem(ACCOUNT_SETTINGS_KEY + userId);
    return stored ? sanitize(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

/** Load the settings for whoever is playing: an account (by id) or a guest. */
export async function loadSettings(userId?: number): Promise<PlayerSettings> {
  if (!userId) {
    current = readGuestSettings();
    return current;
  }

  const preferences = await getUserPreferences(userId);
  current = sanitize({
    defaultDifficulty: preferences.defaultDifficulty,
    wordLengthFilter: preferences.wordLengthFilter,
    categories: preferences.categoryPreferences ?? [],
    soundEnabled: preferences.soundEnabled,
    hapticsEnabled: preferences.hapticFeedbackEnabled,
  });
  rememberAccountSettings(userId, current);
  return current;
}

/** Save settings for an account (by id) or, with no id, on this device. */
export async function saveSettings(userId: number | undefined, settings: PlayerSettings): Promise<void> {
  const clean = sanitize(settings);
  current = clean;

  if (!userId) {
    try {
      localStorage.setItem(GUEST_SETTINGS_KEY, JSON.stringify(clean));
    } catch {
      // Storage is full or blocked: the settings still apply until the page is closed
    }
    return;
  }

  await updateUserPreferences(userId, {
    defaultDifficulty: clean.defaultDifficulty,
    wordLengthFilter: clean.wordLengthFilter,
    allowObscureWords: true,
    categoryPreferences: clean.categories.length > 0 ? clean.categories : null,
    soundEnabled: clean.soundEnabled,
    hapticFeedbackEnabled: clean.hapticsEnabled,
  });
  rememberAccountSettings(userId, clean);
}

/**
 * Where a guest's adaptive difficulty has got to (1-5), remembered on the
 * device between games. An account's is kept by the server.
 */
export function getGuestBand(): number | undefined {
  try {
    const band = Number(localStorage.getItem(GUEST_BAND_KEY));
    return Number.isInteger(band) && band >= 1 && band <= 5 ? band : undefined;
  } catch {
    return undefined;
  }
}

export function setGuestBand(band: number): void {
  try {
    localStorage.setItem(GUEST_BAND_KEY, String(band));
  } catch {
    // Not being able to remember this is harmless
  }
}

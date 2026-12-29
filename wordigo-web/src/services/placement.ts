/**
 * Placement: is this player new enough to be offered the five questions that
 * find their level?
 *
 * Only a player whose difficulty is adaptive needs a level finding, and only
 * once. A guest is new if this device has no adaptive level and no lexicon
 * yet; an account is new if the server has never had an answer from it.
 * Finishing placement, or skipping it, is remembered on the device so the
 * offer is not made again.
 */

import { getPlacementStatus } from './api';
import { loadSettings, getGuestBand, DEFAULT_SETTINGS, type PlayerSettings } from './settings';
import { deviceLexiconSize } from './lexicon';

const PLACED_KEY = 'wordigo_placed';

const keyFor = (userId?: number) => (userId ? `${PLACED_KEY}_${userId}` : PLACED_KEY);

function isMarked(userId?: number): boolean {
  try {
    return localStorage.getItem(keyFor(userId)) === '1';
  } catch {
    // No storage: do not offer placement on every visit
    return true;
  }
}

/** Remember that this player has been placed, or chose not to be. */
export function markPlaced(userId?: number): void {
  try {
    localStorage.setItem(keyFor(userId), '1');
  } catch {
    // The offer will be made again; harmless
  }
}

/**
 * Should this player be offered placement before their first endless run?
 * Pass the player's settings if they are already to hand, to save loading them again.
 */
export async function needsPlacement(userId?: number, known?: PlayerSettings): Promise<boolean> {
  if (isMarked(userId)) return false;

  const settings = known ?? await loadSettings(userId).catch(() => DEFAULT_SETTINGS);
  if (settings.defaultDifficulty !== 'adaptive') return false;

  if (!userId) {
    return getGuestBand() === undefined && deviceLexiconSize() === 0;
  }

  // Could not ask: do not hold the player up
  return getPlacementStatus().catch(() => false);
}

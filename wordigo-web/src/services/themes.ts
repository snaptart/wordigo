/**
 * How far through a themed run a player is.
 *
 * A theme's progress is how many of its words the player knows: the words
 * whose last answer was right in their lexicon. An account's count comes from
 * the server with the list of themes. A guest's lexicon is on this device, so
 * it is counted here against the theme's words.
 *
 * Used by the themes page (a count on each card) and the start screen (how
 * many themes are complete).
 */

import { deviceKnownCount } from './lexicon';
import type { PackSummary } from '../types/index';

/** How many of a theme's words the player knows, or null when that is not to hand yet. */
export function knownIn(pack: PackSummary, isGuest: boolean): number | null {
  if (!isGuest) return typeof pack.known === 'number' ? pack.known : null;
  return pack.senseIds ? deviceKnownCount(pack.senseIds) : null;
}

/** Every word of the theme is known. It can still be played, as a refresher. */
export function isComplete(pack: PackSummary, isGuest: boolean): boolean {
  const known = knownIn(pack, isGuest);
  return known !== null && pack.words > 0 && known >= pack.words;
}

/**
 * Things a player is shown once per device: the landing page, and the note
 * that explains the game screen. Remembered in localStorage.
 */

const LANDING_SEEN_KEY = 'wordigo_seen_landing';
const HINTS_SEEN_KEY = 'wordigo_hints_seen';

function isSet(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    // No storage (private mode, blocked): behave as if already seen, so the
    // player is not stopped by the same screen on every visit
    return true;
  }
}

function set(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // It will show again next time; harmless
  }
}

/** Has this device been through the landing page? */
export const hasSeenLanding = (): boolean => isSet(LANDING_SEEN_KEY);
export const markLandingSeen = (): void => set(LANDING_SEEN_KEY);

/** Has the note explaining the game screen been dismissed on this device? */
export const hasSeenGameHints = (): boolean => isSet(HINTS_SEEN_KEY);
export const markGameHintsSeen = (): void => set(HINTS_SEEN_KEY);

/** Make that note show again in the next game (the Help page offers this). */
export function resetGameHints(): void {
  try {
    localStorage.removeItem(HINTS_SEEN_KEY);
  } catch {
    // Nothing to reset
  }
}

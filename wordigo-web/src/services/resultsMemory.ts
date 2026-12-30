/**
 * How the player left the results page, remembered on the device.
 *
 * The words missed in a game are listed in a section that opens and closes.
 * It is closed the first time anyone sees it; after that it is shown the way
 * it was last left, in every later game, for a guest and an account alike.
 * It is a choice about this screen on this device, like the sprint page's
 * (sprintChoice.ts): not a setting, and not kept on the server.
 */

const MISSED_OPEN_KEY = 'wordigo_missed_open';

/** Whether the list of missed words was last left open. Closed until the player has opened it. */
export function recallMissedOpen(): boolean {
  try {
    return localStorage.getItem(MISSED_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberMissedOpen(open: boolean): void {
  try {
    localStorage.setItem(MISSED_OPEN_KEY, open ? '1' : '0');
  } catch {
    // Not being able to remember this is harmless: the section opens closed
  }
}

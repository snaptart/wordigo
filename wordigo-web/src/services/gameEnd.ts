/**
 * What is noted when a game ends, once, at the moment it ends.
 *
 *   - Placement is marked as done, and a guest's level is kept on the device
 *     (the server has already saved an account's).
 *   - A guest's bests and days played are kept on the device.
 *   - The end of the game is counted (which kind, and how it ended).
 *   - The start screen's note of the game is brought up to date (the run is
 *     over, the sprint has stopped, today's challenge is played, a themed
 *     run's card has its new count).
 *
 * Returns whether to ask a guest if they would like to keep what they have
 * just done by signing up: only after a good run, never after practice.
 */

import type { CompleteGameResponse } from '../types/index';
import { markPlaced } from './placement';
import { setGuestBand } from './settings';
import { recordGame } from './progress';
import { rememberDaily, rememberOpenRun, rememberPackKnown, rememberSprint, utcToday } from './startMemory';
import { track } from './analytics';

/** A run worth keeping: a personal best that scored something, a big score, or a long streak. */
const GOOD_SCORE = 150;
const GOOD_FIRST_SCORE = 50;
const GOOD_STREAK = 5;

export function noteGameEnd(mode: string, results: CompleteGameResponse, userId?: number): boolean {
  const practice = mode === 'placement' || mode === 'review';

  if (mode === 'placement') {
    markPlaced(userId);
    if (!userId && results.placement) setGuestBand(results.placement.band);
    track('placement', results.placement ? 'done' : 'skipped');
  }

  // What the start screen will say about this game when the player gets back to it
  if (mode === 'endless') rememberOpenRun(userId, null);
  if (mode === 'sprint') rememberSprint(userId, null);
  if (mode === 'daily') rememberDaily(userId, { date: utcToday(), state: 'done', score: results.finalScore });
  if (mode === 'pack' && userId && results.pack && typeof results.pack.known === 'number') {
    rememberPackKnown(userId, results.pack.key, results.pack.known);
  }

  track('game_end', mode);
  track('game_end_reason', results.reason);

  if (userId) return false;

  const { isBest } = recordGame(mode, results);
  const goodRun = !practice && (
    (isBest && results.finalScore >= GOOD_FIRST_SCORE)
    || results.finalScore >= GOOD_SCORE
    || (results.bestStreak ?? 0) >= GOOD_STREAK
  );

  if (goodRun) track('signup_prompt', 'shown');
  return goodRun;
}

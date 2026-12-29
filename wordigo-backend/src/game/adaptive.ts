/**
 * Adaptive difficulty
 *
 * The band moves one step at a time, and only after a full window of answers:
 * five answers are collected, the band goes up if four or five were right,
 * down if two or fewer were, and the window starts again from empty. A single
 * lucky or unlucky answer cannot move it, and a move is never based on
 * answers that were already counted for the previous one.
 *
 * Pure. The game service stores the state on the game and tells the client
 * when the band has moved, so the next words it fetches are at the new band.
 */

import { MIN_BAND, MAX_BAND, clampBand } from './scoring';

/** Answers collected before the band is reconsidered. */
export const ADAPTIVE_WINDOW = 5;

/** At least this many right in a window: step up. */
export const STEP_UP_AT = 4;

/** At most this many right in a window: step down. */
export const STEP_DOWN_AT = 2;

export interface AdaptiveState {
  band: number;
  /** Answers in the current window */
  answers: number;
  /** How many of them were right */
  correct: number;
}

export interface AdaptiveStep {
  state: AdaptiveState;
  /** The band moved with this answer */
  changed: boolean;
}

/** Take one answer into account. */
export function stepAdaptive(state: AdaptiveState, wasCorrect: boolean): AdaptiveStep {
  const band = clampBand(state.band);
  const answers = Math.max(0, state.answers) + 1;
  const correct = Math.max(0, state.correct) + (wasCorrect ? 1 : 0);

  if (answers < ADAPTIVE_WINDOW) {
    return { state: { band, answers, correct }, changed: false };
  }

  let next = band;
  if (correct >= STEP_UP_AT) next = Math.min(MAX_BAND, band + 1);
  else if (correct <= STEP_DOWN_AT) next = Math.max(MIN_BAND, band - 1);

  return { state: { band: next, answers: 0, correct: 0 }, changed: next !== band };
}

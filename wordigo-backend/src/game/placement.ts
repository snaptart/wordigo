/**
 * Placement: five questions that find a new player's level.
 *
 * A new player would otherwise start an adaptive game in the middle (or, for
 * an account, at the bottom) and a strong player would be handed easy words
 * for their first twenty. Placement asks one word from each band, easiest
 * first, and starts them one level up for every word they knew.
 *
 * It is a game of its own: it has no strikes (three misses at the hard end
 * would be normal), no hints and no clock, and it ends when its five words
 * are answered. Its points are not added to the all-time total.
 *
 * Pure: the plan and the result. The game service plays it.
 */

import { clampBand } from './scoring';

/** The band of each placement question, in order. */
export const PLACEMENT_BANDS: number[] = [1, 2, 3, 4, 5];

/**
 * The band to start at, from how each placement question was answered
 * (true for right), in order.
 *
 * One level per right answer: knowing the first three and missing the last
 * two starts at 3. Nothing right still starts at 1. It is deliberately
 * simple; adaptive difficulty takes over from the first real word and moves
 * the level every five answers.
 */
export function placementBand(answers: boolean[]): number {
  return clampBand(answers.filter(Boolean).length);
}

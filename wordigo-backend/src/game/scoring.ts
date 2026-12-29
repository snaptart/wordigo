/**
 * Scoring
 *
 * One formula for every player, guest or logged in:
 *
 *   points = word band × (10 + streak bonus) × hint factor
 *
 *   word band     1-5: how hard the word itself is (not the player's setting)
 *   streak bonus  +1 for each right answer in a row before this one, up to 10
 *   hint factor   each winnow hint takes a quarter off; a divulged word scores nothing
 *
 * So an unaided band 3 word is worth 30 points cold and 60 at the top of a
 * streak. The band is an input: if the bands are recalibrated the formula
 * does not change.
 *
 * Pure.
 */

/** Points per band level for an unaided answer with no streak. */
export const POINTS_PER_BAND = 10;

/** The streak bonus stops growing after this many right answers in a row. */
export const MAX_STREAK_BONUS = 10;

/** The share of a word's points each winnow hint costs. */
export const HINT_COST = 0.25;

export const MIN_BAND = 1;
export const MAX_BAND = 5;

/** The band used when a word has none on record. */
export const DEFAULT_BAND = 3;

export interface WordScoreInput {
  /** The word's difficulty band, 1-5 */
  band: number | null | undefined;
  /** Right answers in a row, counting this one (so at least 1) */
  streak: number;
  /** Winnow hints used on the word */
  hintsUsed: number;
  /** The answer was shown before it was given */
  divulged: boolean;
  /** Extra multiplier for special words (a risk word is worth triple). Default 1. */
  multiplier?: number;
}

export function clampBand(band: number | null | undefined): number {
  if (typeof band !== 'number' || !Number.isFinite(band)) return DEFAULT_BAND;
  return Math.min(MAX_BAND, Math.max(MIN_BAND, Math.round(band)));
}

/** The bonus a streak of this length earns (0 for the first right answer). */
export function streakBonus(streak: number): number {
  return Math.min(MAX_STREAK_BONUS, Math.max(0, Math.floor(streak) - 1));
}

/** Points for a word answered correctly. Wrong answers score nothing and are not passed here. */
export function scoreWord(input: WordScoreInput): number {
  if (input.divulged) return 0;

  const hintFactor = Math.max(0, 1 - HINT_COST * Math.max(0, input.hintsUsed));
  const multiplier = input.multiplier && input.multiplier > 0 ? input.multiplier : 1;

  return Math.floor(
    clampBand(input.band) * (POINTS_PER_BAND + streakBonus(input.streak)) * hintFactor * multiplier
  );
}

/**
 * The streak after an answer. A right answer extends it; a wrong answer, or a
 * word whose answer was shown first, ends it.
 */
export function nextStreak(current: number, correct: boolean, divulged: boolean): number {
  return correct && !divulged ? Math.max(0, current) + 1 : 0;
}

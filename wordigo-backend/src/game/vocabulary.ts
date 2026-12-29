/**
 * The "estimated vocabulary" figure: roughly how many of the game's words a
 * player knows.
 *
 * It is an estimate about the words in this game, not about the English
 * language: "you would know about 31,000 of the 50,000 words here". For each
 * difficulty band it takes the share of that band's words the player
 * answered right, takes out what guessing among four options would have got
 * them, and multiplies by how many words the band holds.
 *
 * It is rough, and says so wherever it is shown:
 *   - a band needs a handful of answers before its own figure is used;
 *     until then it borrows from its neighbours, on the assumption that
 *     harder words are known less often than easier ones
 *   - nothing is shown at all until enough words have been answered
 *   - the result is rounded to the nearest five hundred
 *
 * Pure.
 */

/** How a player has done at one band. */
export interface BandRecord {
  band: number;
  /** Words answered at this band */
  answered: number;
  /** ...of which right */
  right: number;
}

export interface VocabularyEstimate {
  /** False until enough has been answered to say anything */
  ready: boolean;
  /** Words answered so far, all bands */
  answered: number;
  /** How many more answers are needed before there is a figure (0 once ready) */
  answersNeeded: number;
  /** About how many of the game's words the player knows, rounded. 0 until ready. */
  estimate: number;
  /** How many words the game has */
  outOf: number;
  /** The share of each band's words taken as known (0-1), after allowing for guessing */
  knownShareByBand: Array<{ band: number; share: number; fromOwnAnswers: boolean }>;
}

/** Answers needed, in all, before a figure is shown. */
export const MIN_ANSWERS_FOR_ESTIMATE = 30;

/** Answers needed at one band before that band's own rate is used. */
export const MIN_ANSWERS_PER_BAND = 5;

/** With four options, one answer in four is right by luck. */
const CHANCE = 0.25;

/** A band with no answers of its own is taken to be this much less known than the band below it. */
const HARDER_BAND_FACTOR = 0.6;

const ROUND_TO = 500;

/** The share of words actually known, from the share answered right, allowing for lucky guesses. */
export function knownShare(right: number, answered: number): number {
  if (answered <= 0) return 0;
  const rate = right / answered;
  return Math.min(1, Math.max(0, (rate - CHANCE) / (1 - CHANCE)));
}

/**
 * Estimate how many of the game's words a player knows.
 *
 * @param records how the player has done at each band (bands may be missing)
 * @param wordsByBand how many words the game has at each band (index 0 is band 1)
 */
export function estimateVocabulary(records: BandRecord[], wordsByBand: number[]): VocabularyEstimate {
  const bands = wordsByBand.map((_, index) => index + 1);
  const recordOf = (band: number): BandRecord =>
    records.find(record => record.band === band) ?? { band, answered: 0, right: 0 };

  const answered = bands.reduce((sum, band) => sum + recordOf(band).answered, 0);
  const outOf = wordsByBand.reduce((sum, count) => sum + count, 0);

  // Each band's own figure, where it has enough answers
  const own = bands.map(band => {
    const record = recordOf(band);
    return record.answered >= MIN_ANSWERS_PER_BAND ? knownShare(record.right, record.answered) : null;
  });

  // Bands without one borrow: from the nearest easier band, discounted for
  // each step up; failing that, from the nearest harder band as it stands
  // (easier words are known at least as often)
  const shares = own.map((share, index) => {
    if (share !== null) return { share, fromOwnAnswers: true };

    for (let easier = index - 1; easier >= 0; easier--) {
      if (own[easier] !== null) {
        return { share: own[easier]! * Math.pow(HARDER_BAND_FACTOR, index - easier), fromOwnAnswers: false };
      }
    }
    for (let harder = index + 1; harder < own.length; harder++) {
      if (own[harder] !== null) return { share: own[harder]!, fromOwnAnswers: false };
    }
    return { share: 0, fromOwnAnswers: false };
  });

  const ready = answered >= MIN_ANSWERS_FOR_ESTIMATE && own.some(share => share !== null);
  const raw = shares.reduce((sum, { share }, index) => sum + share * wordsByBand[index], 0);

  return {
    ready,
    answered,
    answersNeeded: Math.max(0, MIN_ANSWERS_FOR_ESTIMATE - answered),
    estimate: ready ? Math.round(raw / ROUND_TO) * ROUND_TO : 0,
    outOf,
    knownShareByBand: bands.map((band, index) => ({ band, ...shares[index] })),
  };
}

/** "about 31,500 of the 50,500 words in de·find·able (a rough estimate)" */
export function vocabularyShareText(estimate: VocabularyEstimate, url: string): string {
  const format = (value: number) => value.toLocaleString('en-US');
  return [
    `My estimated vocabulary: about ${format(estimate.estimate)} of the ${format(Math.round(estimate.outOf / ROUND_TO) * ROUND_TO)} words in de\u00B7find\u00B7able`,
    `(a rough estimate, from ${format(estimate.answered)} answers)`,
    url,
  ].join('\n');
}

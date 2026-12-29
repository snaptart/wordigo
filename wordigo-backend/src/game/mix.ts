/**
 * Mixing question types into a run.
 *
 * Endless runs and sprints are mostly the classic question (a word and four
 * definitions), with the other types mixed in: pick the word for a
 * definition, pick the opposite, pick what is not a meaning. The daily
 * challenge stays classic throughout, so everyone gets the same game.
 *
 * Pure: decides how many of each type to ask for and where they go. Fetching
 * them is the game service's job, and if the bank has none of a type its
 * places are simply filled by classic questions.
 */

import {
  QUESTION_TYPE_WORD,
  QUESTION_TYPE_ANTONYM,
  QUESTION_TYPE_NOT_MEANING,
  NOT_MEANING_MIN_BAND,
} from '../questionBank/questionTypes';

/** Of the questions in a batch, this share are of the other types. The classic type stays the majority. */
export const EXTRA_TYPE_SHARE = 0.3;

/**
 * How often each of the other types is chosen, relative to one another.
 * "Pick the word" has tens of thousands of questions; the other two have
 * hundreds, and would start repeating if asked as often.
 */
const TYPE_WEIGHTS: Array<[string, number]> = [
  [QUESTION_TYPE_WORD, 3],
  [QUESTION_TYPE_ANTONYM, 1],
  [QUESTION_TYPE_NOT_MEANING, 1],
];

/** The other types that can be asked at a band. */
export function extraTypesForBand(band: number): string[] {
  return TYPE_WEIGHTS
    .map(([type]) => type)
    .filter(type => type !== QUESTION_TYPE_NOT_MEANING || band >= NOT_MEANING_MIN_BAND);
}

/**
 * How many questions of each of the other types to ask for in a batch of
 * `count` at a band. A batch too small to keep the classic type the majority
 * gets none.
 */
export function planQuestionMix(count: number, band: number, random: () => number = Math.random): Map<string, number> {
  const plan = new Map<string, number>();
  const extras = Math.floor(count * EXTRA_TYPE_SHARE);
  if (extras <= 0) return plan;

  const available = TYPE_WEIGHTS.filter(([type]) => extraTypesForBand(band).includes(type));
  const totalWeight = available.reduce((sum, [, weight]) => sum + weight, 0);

  for (let i = 0; i < extras; i++) {
    let roll = random() * totalWeight;
    let chosen = available[available.length - 1][0];
    for (const [type, weight] of available) {
      if (roll < weight) {
        chosen = type;
        break;
      }
      roll -= weight;
    }
    plan.set(chosen, (plan.get(chosen) ?? 0) + 1);
  }

  return plan;
}

/**
 * Put the other types in among the classic questions. The first question is
 * always classic (it is the one a new player meets first), and the others
 * are spread out rather than bunched.
 */
export function interleave<T>(classic: T[], extras: T[], random: () => number = Math.random): T[] {
  if (extras.length === 0) return classic.slice();
  if (classic.length === 0) return extras.slice();

  // One slot after each classic question; each extra takes a different slot
  // while there are enough, in random order
  const slots = classic.map((_, index) => index);
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }

  const after = new Map<number, T[]>();
  extras.forEach((extra, index) => {
    const slot = slots[index % slots.length];
    const list = after.get(slot);
    if (list) list.push(extra);
    else after.set(slot, [extra]);
  });

  const mixed: T[] = [];
  classic.forEach((question, index) => {
    mixed.push(question);
    mixed.push(...(after.get(index) ?? []));
  });
  return mixed;
}

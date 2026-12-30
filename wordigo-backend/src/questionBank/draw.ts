/**
 * Drawing wrong answers from a question's pool.
 *
 * Each stored question keeps more fair wrong answers than it shows (its
 * pool), so a word does not come back with the same three every time. The
 * pool is grouped into tiers - which rule found each candidate - in order of
 * closeness to the right answer. A draw walks the tiers in that order and
 * takes from each until it has enough, so looser candidates are only used
 * when the closer ones run out. That is the same procedure the generator used
 * to fill the pool, which is what keeps a question at its difficulty level.
 *
 * Pure, and shared by the offline generator and the API.
 */

/** Wrong answers shown per question. */
export const DISTRACTORS_PER_QUESTION = 3;

/** Wrong answers stored per question, when the dictionary has that many. */
export const POOL_SIZE = 8;

/**
 * Tiers that may only supply part of a question's wrong answers. A word has
 * one more-general term, so offering it three times over is impossible, and
 * some levels are deliberately a mix. Any tier not listed can supply all three.
 */
const DRAW_CAPS: Record<string, number> = {
  // At most one look-alike ("progeny" for "prodigy"): the rest stay near-misses in meaning
  level4_lookalike: 1,
  level5_lookalike: 1,
  level4_part: 2,
  level4_hypernym: 1,
  level5_similar: 2,
  // "Pick the opposite": at most one synonym of the word among the wrong answers
  level4_synonym: 1,
  level5_synonym: 1,
  // People and places
  level2_related_kind: 1,
  level3_same_kind: 1,
};

/** How many of one question's wrong answers a tier may supply. */
export function drawCap(strategy: string): number {
  return DRAW_CAPS[strategy] ?? DISTRACTORS_PER_QUESTION;
}

/**
 * How many candidates a tier may contribute to the pool: enough for several
 * different draws at its cap.
 */
export function poolCap(strategy: string): number {
  const cap = drawCap(strategy);
  return cap >= DISTRACTORS_PER_QUESTION ? POOL_SIZE : cap * 3;
}

/**
 * Draw `count` wrong answers from a pool.
 *
 * @param pool candidates in tier order (all of one strategy together, closest tier first)
 * @param strategyOf the tier a candidate belongs to
 * @param random a function returning a number in [0, 1)
 */
export function drawFromPool<T>(
  pool: T[],
  strategyOf: (entry: T) => string,
  random: () => number = Math.random,
  count: number = DISTRACTORS_PER_QUESTION
): T[] {
  // Group into tiers, keeping the order in which each tier first appears
  const tiers = new Map<string, T[]>();
  for (const entry of pool) {
    const strategy = strategyOf(entry);
    const tier = tiers.get(strategy);
    if (tier) tier.push(entry);
    else tiers.set(strategy, [entry]);
  }

  const drawn: T[] = [];

  for (const [strategy, tier] of tiers) {
    const take = Math.min(drawCap(strategy), count - drawn.length, tier.length);
    if (take <= 0) continue;

    // Partial shuffle: move `take` random entries to the front
    const candidates = tier.slice();
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(random() * (candidates.length - i));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      drawn.push(candidates[i]);
    }

    if (drawn.length >= count) break;
  }

  return drawn;
}

/**
 * A stored pool as it can be drawn from now: without the entries retired
 * since it was stored. The order, which is the tiers' order, is kept.
 *
 * A pool is stored when the bank is built. A word retired afterwards (in the
 * admin) is still in it until the next rebuild, so it is taken out here, each
 * time a question is drawn.
 */
export function poolInPlay<T>(pool: T[], senseIdOf: (entry: T) => number, isRetired: (senseId: number) => boolean): T[] {
  return pool.filter(entry => !isRetired(senseIdOf(entry)));
}

/**
 * How many wrong answers a pool can supply to one question, given what each
 * tier may contribute. A question needs DISTRACTORS_PER_QUESTION; one whose
 * pool can no longer supply that many is skipped when it comes up.
 */
export function mostDrawable(strategies: string[], count: number = DISTRACTORS_PER_QUESTION): number {
  const sizes = new Map<string, number>();
  for (const strategy of strategies) sizes.set(strategy, (sizes.get(strategy) ?? 0) + 1);

  let drawn = 0;
  for (const [strategy, size] of sizes) {
    drawn += Math.min(drawCap(strategy), count - drawn, size);
    if (drawn >= count) break;
  }
  return drawn;
}

/** How many different sets of three a pool can produce (for reporting). */
export function countPossibleDraws(strategies: string[]): number {
  const sizes = new Map<string, number>();
  for (const strategy of strategies) sizes.set(strategy, (sizes.get(strategy) ?? 0) + 1);

  let remaining = DISTRACTORS_PER_QUESTION;
  let combinations = 1;

  for (const [strategy, size] of sizes) {
    const take = Math.min(drawCap(strategy), remaining, size);
    if (take <= 0) continue;
    combinations *= choose(size, take);
    remaining -= take;
    if (remaining === 0) break;
  }

  return combinations;
}

function choose(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return Math.round(result);
}

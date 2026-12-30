/**
 * Which of a pack's words a run asks, and how far through the pack a player is.
 *
 * Progress is read from the personal lexicon and nothing else. A word is
 * "known" when the player's last answer to it was right, exactly as the
 * lexicon page counts it; "missed" when their last answer was wrong; and not
 * met when it is not in their lexicon at all. Nothing is stored for a pack:
 * if its word list changes, progress is simply counted against the new list,
 * and a later miss makes a word not known again.
 *
 * A run moves the player forward: words not met come first, then words last
 * got wrong, then words known. And a run asks at most one word for any one
 * meaning: the bank holds spelling variants and exact synonyms as separate
 * questions ("emir", "amir", "ameer", "emeer"), and the same definition
 * should not come up twice in a run.
 *
 * Pure: the caller supplies the pack's words and what the lexicon says.
 */

/** A word of a pack: a bank question, with the meaning it belongs to. */
export interface PackWord {
  senseId: number;
  /** The meaning. Words that share it are never asked in the same run. */
  synsetId: number;
  /** Difficulty band 1-5 */
  band: number;
}

/** What the lexicon says of a word the player has met. A word not in the map has not been met. */
export type WordStatus = 'known' | 'missed';

export type WordStatuses = ReadonlyMap<number, WordStatus>;

/** Unmet before missed before known. */
function rank(status: WordStatus | undefined): number {
  return status === undefined ? 0 : status === 'missed' ? 1 : 2;
}

/**
 * The words for one run: up to `count` of them, one to a meaning, taken in
 * the order not met, missed, known (at random within each), and then put
 * easiest first, as a themed run is asked.
 */
export function choosePackRun(
  words: readonly PackWord[],
  statuses: WordStatuses,
  count: number,
  random: () => number = Math.random
): PackWord[] {
  // A random order to begin with, so the pick within each group varies from run to run
  const shuffled = words.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  // The sort is stable, so the shuffle survives within a group
  const byNeed = shuffled
    .map(word => ({ word, rank: rank(statuses.get(word.senseId)) }))
    .sort((a, b) => a.rank - b.rank);

  const chosen: PackWord[] = [];
  const meanings = new Set<number>();
  const taken = new Set<number>();

  for (const { word } of byNeed) {
    if (chosen.length >= count) break;
    if (taken.has(word.senseId) || meanings.has(word.synsetId)) continue;
    chosen.push(word);
    taken.add(word.senseId);
    meanings.add(word.synsetId);
  }

  // Easiest first. Stable again: words of one band stay in the order they were picked.
  return chosen.sort((a, b) => a.band - b.band);
}

/** How far through a pack a player is. */
export interface PackProgress {
  /** Words in the pack */
  words: number;
  /** Of those, the ones whose last answer was right */
  known: number;
  /** Every word is known. The pack can still be played, as a refresher. */
  complete: boolean;
}

export function packProgress(senseIds: readonly number[], statuses: WordStatuses): PackProgress {
  let known = 0;
  for (const senseId of senseIds) {
    if (statuses.get(senseId) === 'known') known++;
  }
  return { words: senseIds.length, known, complete: senseIds.length > 0 && known === senseIds.length };
}

/** How many ids a guest's device may send for one pack: well over the largest pack. */
export const MAX_DEVICE_STATUS_IDS = 1000;

/**
 * What a guest's device says of a pack's words. A guest's lexicon lives on
 * their device, so it sends the pack's words it has down as known and as
 * missed (as a review sends its missed words). Anything that is not one of
 * the pack's words is ignored; a word sent as both counts as missed, so a
 * confused device can only make a run repeat a word, never skip one.
 */
export function statusesFromDevice(packSenseIds: readonly number[], known: unknown, missed: unknown): Map<number, WordStatus> {
  const inPack = new Set(packSenseIds);
  const ids = (raw: unknown): number[] =>
    Array.isArray(raw)
      ? raw.filter((id): id is number => Number.isInteger(id) && inPack.has(id)).slice(0, MAX_DEVICE_STATUS_IDS)
      : [];

  const statuses = new Map<number, WordStatus>();
  for (const id of ids(known)) statuses.set(id, 'known');
  for (const id of ids(missed)) statuses.set(id, 'missed');
  return statuses;
}

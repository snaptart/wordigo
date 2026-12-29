/**
 * A guest's personal lexicon, kept on their device: every word they have
 * met, with whether they got it right. (An account's is read from the server,
 * which already has a record of every answer.)
 *
 * Also kept here: how the guest has done at each difficulty band, which is
 * what the vocabulary estimate is worked out from.
 */

import type { LexiconEntry, LexiconWord, LexiconPage, BandRecord } from '../types/index';

export type LexiconFilter = 'all' | 'missed' | 'known';

const LEXICON_KEY = 'wordigo_lexicon';
const BANDS_KEY = 'wordigo_band_counts';

/** The device keeps this many words; the ones met longest ago are dropped first. */
const MAX_WORDS = 1500;

/** One word as stored: short keys, since there can be many. */
interface StoredWord {
  id: number;       // sense id
  w: string;        // the word
  p?: string;       // part of speech
  d: string;        // definition
  b: number | null; // band
  n: number;        // times met
  r: number;        // times right
  ok: boolean;      // the last answer was right
  at: number;       // when it was last met (ms)
}

function read<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored ? (JSON.parse(stored) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or blocked: the lexicon simply does not grow
  }
}

function readWords(): StoredWord[] {
  const stored = read<StoredWord[]>(LEXICON_KEY, []);
  return Array.isArray(stored) ? stored.filter(word => word && typeof word.id === 'number' && typeof word.w === 'string') : [];
}

/**
 * Note a word the guest has just answered.
 * `counts` is false for a word whose answer was shown first: it goes in the
 * lexicon, but says nothing about what the player knows.
 */
export function recordWord(entry: LexiconEntry, right: boolean, band: number | undefined, counts: boolean = true): void {
  const words = readWords();
  const existing = words.find(word => word.id === entry.senseId);
  const now = Date.now();

  if (existing) {
    existing.n += 1;
    existing.r += right ? 1 : 0;
    existing.ok = right;
    existing.at = now;
    existing.b = band ?? existing.b;
  } else {
    words.push({ id: entry.senseId, w: entry.word, p: entry.posName, d: entry.definition, b: band ?? null, n: 1, r: right ? 1 : 0, ok: right, at: now });
  }

  // Latest first; the oldest fall off the end
  words.sort((a, b) => b.at - a.at);
  write(LEXICON_KEY, words.slice(0, MAX_WORDS));

  if (counts && band && band >= 1 && band <= 5) {
    const bands = read<Record<string, { a: number; r: number }>>(BANDS_KEY, {});
    const record = bands[band] ?? { a: 0, r: 0 };
    bands[band] = { a: record.a + 1, r: record.r + (right ? 1 : 0) };
    write(BANDS_KEY, bands);
  }
}

/** How many words the device's lexicon holds. */
export function deviceLexiconSize(): number {
  return readWords().length;
}

/** A page of the device's lexicon, most recently met first: the same shape the server sends for an account. */
export function deviceLexiconPage(filter: LexiconFilter, page: number, limit: number): LexiconPage {
  const all = readWords();
  const known = all.filter(word => word.ok).length;
  const matching = filter === 'all' ? all : all.filter(word => (filter === 'known' ? word.ok : !word.ok));
  const totalPages = Math.max(1, Math.ceil(matching.length / limit));
  const current = Math.min(Math.max(1, page), totalPages);

  return {
    words: matching.slice((current - 1) * limit, current * limit).map((word): LexiconWord => ({
      senseId: word.id,
      word: word.w,
      posName: word.p,
      definition: word.d,
      band: word.b,
      seen: word.n,
      right: word.r,
      lastRight: word.ok,
      lastSeen: new Date(word.at).toISOString(),
    })),
    summary: { met: all.length, known, missed: all.length - known },
    pagination: { page: current, limit, total: matching.length, totalPages },
  };
}

/** The senses of the words the guest last got wrong, latest first: what a review asks again. */
export function deviceMissedSenseIds(limit: number = 100): number[] {
  return readWords().filter(word => !word.ok).slice(0, limit).map(word => word.id);
}

/**
 * What the device's lexicon says of some words (a themed run's): which it
 * knows (the last answer was right) and which it has missed. A word in
 * neither list has not been met. With no words given, the whole lexicon.
 *
 * The lexicon keeps the 1,500 words met most recently. A guest who has met
 * more than that loses the oldest, and a theme whose words were among them
 * counts those as not met again: the theme's card follows the lexicon.
 */
export function deviceWordStatuses(senseIds?: readonly number[]): { known: number[]; missed: number[] } {
  const wanted = senseIds ? new Set(senseIds) : null;
  const known: number[] = [];
  const missed: number[] = [];
  for (const word of readWords()) {
    if (wanted && !wanted.has(word.id)) continue;
    (word.ok ? known : missed).push(word.id);
  }
  return { known, missed };
}

/** How many of some words the device's lexicon has as known. */
export function deviceKnownCount(senseIds: readonly number[]): number {
  return deviceWordStatuses(senseIds).known.length;
}

/** How the guest has done at each band, for the vocabulary estimate. */
export function deviceBandRecords(): BandRecord[] {
  const bands = read<Record<string, { a: number; r: number }>>(BANDS_KEY, {});
  return Object.entries(bands)
    .map(([band, record]) => ({ band: Number(band), answered: Number(record?.a) || 0, right: Number(record?.r) || 0 }))
    .filter(record => record.band >= 1 && record.band <= 5 && record.answered > 0);
}

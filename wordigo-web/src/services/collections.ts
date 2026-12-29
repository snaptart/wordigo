/**
 * Optional question sets a player can mix into their games, on top of the
 * ordinary vocabulary every game has.
 *
 * The choice is kept in this browser (so it works for guests too) and sent to
 * the server when a game starts and when it asks for more words.
 */

export type ExtraCollection = 'people' | 'places';

export const EXTRA_COLLECTIONS: ReadonlyArray<{
  id: ExtraCollection;
  label: string;
  description: string;
}> = [
  { id: 'people', label: 'people', description: 'historical figures' },
  { id: 'places', label: 'places', description: 'countries, cities, rivers' },
];

const STORAGE_KEY = 'wordigo_extra_collections';

const isExtraCollection = (value: unknown): value is ExtraCollection =>
  EXTRA_COLLECTIONS.some((collection) => collection.id === value);

// The current choice, so it still applies when storage is unavailable
let current: ExtraCollection[] | null = null;

export const getExtraCollections = (): ExtraCollection[] => {
  if (current) return current;

  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    current = Array.isArray(stored) ? stored.filter(isExtraCollection) : [];
  } catch {
    current = [];
  }
  return current;
};

export const setExtraCollections = (collections: ExtraCollection[]): void => {
  current = collections;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(collections));
  } catch {
    // Storage unavailable (private mode): the choice lasts until the page reloads
  }
};

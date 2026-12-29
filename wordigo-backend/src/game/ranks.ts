/**
 * Ranks: what a player is called, from their all-time points.
 *
 * Each rank is a word for someone who deals in words, with a gloss written
 * the way the game writes its definitions. The ladder is steep at the top on
 * purpose: the last ranks are for people who have played for months.
 *
 * Pure. The app asks the server for the ladder (GET /api/ranks) so there is
 * one copy of it.
 */

export interface Rank {
  /** The word itself */
  name: string;
  /** The name with its syllables marked, as a headword */
  syllables: string;
  pos: string;
  /** What it means, written as a definition */
  gloss: string;
  /** All-time points needed to hold it */
  from: number;
}

export const RANKS: Rank[] = [
  { name: 'neophyte', syllables: 'ne·o·phyte', pos: 'noun', gloss: 'a beginner; one new to a subject', from: 0 },
  { name: 'abecedarian', syllables: 'a·be·ce·dar·i·an', pos: 'noun', gloss: 'one who is learning the rudiments', from: 250 },
  { name: 'wordmonger', syllables: 'word·mon·ger', pos: 'noun', gloss: 'a dealer in words, not yet a choosy one', from: 1000 },
  { name: 'verbalist', syllables: 'ver·bal·ist', pos: 'noun', gloss: 'one skilled in the use of words', from: 2500 },
  { name: 'logophile', syllables: 'log·o·phile', pos: 'noun', gloss: 'a lover of words', from: 5000 },
  { name: 'philologist', syllables: 'phi·lol·o·gist', pos: 'noun', gloss: 'a student of language and its history', from: 10000 },
  { name: 'lexicologist', syllables: 'lex·i·col·o·gist', pos: 'noun', gloss: 'one who studies the vocabulary of a language', from: 25000 },
  { name: 'lexicographer', syllables: 'lex·i·cog·ra·pher', pos: 'noun', gloss: 'a writer of dictionaries; a harmless drudge', from: 50000 },
  { name: 'logodaedalus', syllables: 'log·o·dae·da·lus', pos: 'noun', gloss: 'one cunning in the use of words', from: 100000 },
];

export interface Standing {
  rank: Rank;
  /** The rank above, and the points still needed to reach it; null at the top */
  next: { rank: Rank; pointsToGo: number } | null;
}

/** The rank a number of all-time points earns, and what comes next. */
export function standingFor(points: number): Standing {
  const total = Number.isFinite(points) ? Math.max(0, points) : 0;

  let index = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (total >= RANKS[i].from) index = i;
  }

  const above = RANKS[index + 1];
  return {
    rank: RANKS[index],
    next: above ? { rank: above, pointsToGo: above.from - total } : null,
  };
}

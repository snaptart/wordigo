import { useEffect, useState } from 'react';
import { getRanks } from '../services/api';
import type { Rank } from '../types/index';

export interface Standing {
  rank: Rank;
  /** The rank above, and the points still needed to reach it; null at the top */
  next: { rank: Rank; pointsToGo: number } | null;
}

/** Where a number of all-time points stands on the ladder (lowest rank first). Null until the ladder is known. */
export function standingOn(ranks: Rank[], points: number): Standing | null {
  if (ranks.length === 0) return null;

  let index = 0;
  ranks.forEach((rank, i) => {
    if (points >= rank.from) index = i;
  });

  const above = ranks[index + 1];
  return {
    rank: ranks[index],
    next: above ? { rank: above, pointsToGo: above.from - points } : null,
  };
}

/**
 * The rank a number of all-time points earns. The ladder itself comes from
 * the server, which keeps the one copy; until it arrives this is null.
 */
export function useStanding(points: number | undefined): Standing | null {
  const [ranks, setRanks] = useState<Rank[]>([]);

  useEffect(() => {
    let cancelled = false;
    void getRanks().then(ladder => {
      if (!cancelled) setRanks(ladder);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return points === undefined ? null : standingOn(ranks, points);
}

import { useEffect, useState } from 'react';
import { useAuth } from './useAuth';
import { getCurrentUser } from '../services/api';

/**
 * The admin level of the account that is logged in, if it has one.
 *
 * The server is asked (GET /auth/me); nothing about it is kept on the device.
 * This only decides whether to show the way in: the admin's own endpoints
 * check the level again, from the database, every time.
 *
 * Asked once per account per visit, and only when something needs to know
 * (`wanted`): the menu when it is opened, and the /admin address.
 */

const asked = new Map<number, Promise<string | null>>();

function askOnce(userId: number): Promise<string | null> {
  let answer = asked.get(userId);
  if (!answer) {
    answer = getCurrentUser()
      .then(user => user.adminLevel ?? null)
      .catch(() => {
        // Not known this time: ask again the next time it matters
        asked.delete(userId);
        return null;
      });
    asked.set(userId, answer);
  }
  return answer;
}

export interface AdminLevelState {
  /** The level, or null for a guest, an ordinary account, or while it is not yet known */
  level: string | null;
  /** Whether the answer is in */
  checked: boolean;
}

export function useAdminLevel(wanted: boolean = true): AdminLevelState {
  const userId = useAuth().user?.id;
  const [known, setKnown] = useState<{ userId: number; level: string | null } | null>(null);

  useEffect(() => {
    if (!wanted || !userId) return;

    let current = true;
    void askOnce(userId).then(level => {
      if (current) setKnown({ userId, level });
    });
    return () => {
      current = false;
    };
  }, [wanted, userId]);

  // A guest has no level, and there is nothing to ask
  if (!userId) return { level: null, checked: true };
  if (!known || known.userId !== userId) return { level: null, checked: false };
  return { level: known.level, checked: true };
}

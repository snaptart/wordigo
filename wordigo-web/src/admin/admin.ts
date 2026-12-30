import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AdminSession } from './adminApi';

/**
 * What every admin page works with that is not something drawn on the page:
 * who is signed in and what they may do, loading something from the server,
 * and how numbers and times are written. The pieces a page is drawn with are
 * in ui.tsx.
 */

// ---------------------------------------------------------------- who is signed in

export interface AdminContextValue {
  session: AdminSession;
  /** Whether the admin's level is at least `needed`. For hiding what cannot be used: the server decides. */
  can: (needed: string) => boolean;
}

export const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin(): AdminContextValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error('useAdmin must be used inside the admin frame');
  return value;
}

/** Whether `level` is at least `needed`, by the server's ordering of the levels. */
export function levelAllows(levels: string[], level: string, needed: string): boolean {
  const has = levels.indexOf(level);
  const wants = levels.indexOf(needed);
  return has >= 0 && wants >= 0 && has >= wants;
}

// ---------------------------------------------------------------- loading

export interface Loaded<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  /** Load it again, keeping what is shown until the new answer is in */
  reload: () => void;
}

/**
 * Load something when the page opens, and again whenever `load` changes or
 * `reload` is called. `load` must stay the same function between renders
 * unless what it loads has changed: define it outside the component, or wrap
 * it in useCallback when it depends on anything.
 */
export function useAdminData<T>(load: () => Promise<T>): Loaded<T> {
  const [turn, setTurn] = useState(0);
  // The last answer, and which request it answered
  const [answer, setAnswer] = useState<{ load: () => Promise<T>; turn: number; data?: T; error?: unknown } | null>(null);

  useEffect(() => {
    let current = true;
    load()
      .then(data => {
        if (current) setAnswer({ load, turn, data });
      })
      .catch(error => {
        if (current) setAnswer({ load, turn, error: error ?? new Error('failed') });
      });
    return () => {
      current = false;
    };
  }, [load, turn]);

  const reload = useCallback(() => setTurn(n => n + 1), []);

  return {
    data: answer?.data,
    error: answer?.error,
    loading: !answer || answer.load !== load || answer.turn !== turn,
    reload,
  };
}

// ---------------------------------------------------------------- words for numbers and times

export const number = (value: number): string => value.toLocaleString('en-US');

/** A share of a whole, as "42%". A dash when there is no whole. */
export const percent = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

/** A time, in UTC, as "30 Dec 2026, 14:05". */
export function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return `${day}, ${time}`;
}

/** A size in megabytes, as "396 MB". */
export const megabytes = (bytes: number): string => `${Math.round(bytes / (1024 * 1024)).toLocaleString('en-US')} MB`;

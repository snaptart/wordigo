import { api, errorMessage } from '../services/api';

/**
 * The admin's requests. Every one goes to /api/admin/..., where the server
 * checks the account's level before anything else (wordigo-backend/src/admin).
 */

export async function adminGet<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const response = await api.get(`/admin${path}`, { params });
  return response.data.data as T;
}

export async function adminSend<T>(method: 'post' | 'put' | 'delete', path: string, body?: unknown): Promise<T> {
  const response = await api.request({ method, url: `/admin${path}`, data: body });
  return response.data.data as T;
}

/** What went wrong, in the server's words where it gave any. */
export const adminError = (error: unknown): string => errorMessage(error, 'That did not load.');

/** The server's status for a failed request, if it answered at all. */
export const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | undefined)?.response?.status;

export interface AdminSession {
  username: string;
  level: string;
  /** Every level, lowest first, as the server defines them */
  levels: string[];
}

export const getSession = () => adminGet<AdminSession>('/session');

export interface RecordedChange {
  id: number;
  admin: string;
  action: string;
  target: string;
  before?: unknown;
  after?: unknown;
  at: string;
}

export const getChanges = (limit: number = 20) =>
  adminGet<{ changes: RecordedChange[] }>('/changes', { limit }).then(data => data.changes);

// ---------------------------------------------------------------- the overview

export interface BankCount {
  total: number;
  active: number;
}

export interface Overview {
  database: {
    bytes: number;
    limitBytes: number;
    stopBytes: number;
    tables: Array<{ name: string; bytes: number }>;
  } | null;
  bank: (BankCount & {
    byType: Array<BankCount & { type: string }>;
    byBand: Array<BankCount & { band: number }>;
    rulesVersion: number | null;
    codeRulesVersion: number;
    builtAt: string | null;
  }) | null;
  migrations: Array<{ file: string; applied: boolean; adds: Array<{ what: string; present: boolean }> }> | null;
  switches: Array<{
    key: string;
    label: string;
    on: boolean;
    variables: Array<{ name: string; set: boolean; optional?: boolean }>;
    note?: string;
  }>;
  totals: {
    accounts: number;
    games: number;
    gamesLast7Days: number;
    guestGames: number;
    accountGames: number;
    unfinishedGames: number;
    abandonedGames: number;
    answers: number;
  } | null;
  at: string;
}

export const getOverview = () => adminGet<Overview>('/overview');

// ---------------------------------------------------------------- usage

/** Counts for a period: a row a day (newest first), a column for each thing counted. */
export interface DayTable {
  title: string;
  columns: string[];
  rows: Array<{ day: string; counts: number[]; total: number }>;
  totals: number[];
  total: number;
}

export interface Rate {
  label: string;
  of: string;
  did: string;
  whole: number;
  part: number;
}

export interface Usage {
  days: number;
  from: string;
  to: string;
  periods: number[];
  events: DayTable[];
  games: DayTable[];
  rates: Rate[];
}

export const getUsage = (days: number) => adminGet<Usage>('/usage', { days });

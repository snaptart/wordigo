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

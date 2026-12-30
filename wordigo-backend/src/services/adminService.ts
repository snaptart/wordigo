/**
 * Admin Service
 *
 * Two things every part of the admin section rests on: what level an account
 * has, and the record of changes made through the admin.
 *
 * The level is read from the database each time it is asked for. It is not
 * in the login token, so lowering or removing a level takes effect on the
 * next request, whatever token the browser still holds.
 *
 * The column and the table are added by migrations/add_admin.sql. Until that
 * has been run nobody has a level, and that is all that happens: no error.
 */

import prisma from '../utils/prisma';
import { AdminLevel, cleanLevel } from '../admin/levels';

/** An account's admin level, or null if it has none (or the column does not exist yet). */
export async function getAdminLevel(userId: number | undefined): Promise<AdminLevel | null> {
  if (!userId) return null;

  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ admin_level: string | null }>>(
      `SELECT admin_level FROM users WHERE id = $1`, userId
    );
    return cleanLevel(rows[0]?.admin_level);
  } catch {
    return null;
  }
}

/** One change made through the admin. */
export interface AdminChange {
  /** A name for the kind of change, from the code that makes it: "word.decide" */
  action: string;
  /** What it was done to: "sense 12345 (bumpkin, noun)" */
  target: string;
  /** The value before and after, in whatever shape suits the action */
  before?: unknown;
  after?: unknown;
}

const asJson = (value: unknown): string | null => (value === undefined ? null : JSON.stringify(value));

/**
 * Write a change to the record. Every write made through the admin calls
 * this, by way of the `record` its handler is given (see admin/router.ts).
 */
export async function recordChange(adminId: number, change: AdminChange): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO admin_changes (admin_id, action, target, before, after) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)`,
    adminId, change.action.slice(0, 60), change.target.slice(0, 200), asJson(change.before), asJson(change.after)
  );
}

export interface RecordedChange extends AdminChange {
  id: number;
  /** The admin's username. A username is already public (the leaderboards show it). */
  admin: string;
  at: string;
}

/** The latest changes, newest first. */
export async function latestChanges(limit: number = 20): Promise<RecordedChange[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{
    id: number; username: string | null; action: string; target: string; before: unknown; after: unknown; created_at: Date;
  }>>(
    `SELECT c.id, u.username, c.action, c.target, c.before, c.after, c.created_at
       FROM admin_changes c
       LEFT JOIN users u ON u.id = c.admin_id
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT $1`,
    Math.max(1, Math.min(200, Math.floor(limit) || 20))
  );

  return rows.map(row => ({
    id: row.id,
    admin: row.username ?? 'a deleted account',
    action: row.action,
    target: row.target,
    before: row.before ?? undefined,
    after: row.after ?? undefined,
    at: row.created_at.toISOString(),
  }));
}

/** How many changes the record holds. For the checks. */
export async function countChanges(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*) AS count FROM admin_changes`);
  return Number(rows[0]?.count ?? 0);
}

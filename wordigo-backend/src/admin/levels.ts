/**
 * Admin levels: who may do what in the admin section.
 *
 * An account's level is the `users.admin_level` column. An account with no
 * level, or with a value that is not one of these, is not an admin.
 *
 * There are three, each including the one before it:
 *
 *   viewer   opens every admin page and reads it
 *   editor   the same, and makes word decisions
 *   owner    the same, and whatever is added later about accounts, plans and
 *            admin levels themselves (nothing needs it yet)
 *
 * This file is the one place the levels and their order are written down.
 * The app is told them by GET /api/admin/session; it has no list of its own.
 */

export const ADMIN_LEVELS = ['viewer', 'editor', 'owner'] as const;

export type AdminLevel = typeof ADMIN_LEVELS[number];

/** A level, from whatever the database holds. Null for anything that is not one of the three. */
export function cleanLevel(value: unknown): AdminLevel | null {
  return typeof value === 'string' && (ADMIN_LEVELS as readonly string[]).includes(value) ? (value as AdminLevel) : null;
}

/**
 * May an admin at `level` do something that needs `needed`?
 *
 * False when either is not a level at all, so an endpoint that names no level
 * (or a misspelt one) is refused to everyone.
 */
export function allows(level: unknown, needed: unknown): boolean {
  const has = cleanLevel(level);
  const wants = cleanLevel(needed);
  if (!has || !wants) return false;
  return ADMIN_LEVELS.indexOf(has) >= ADMIN_LEVELS.indexOf(wants);
}

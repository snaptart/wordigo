-- Migration: the admin section
--
--   users.admin_level   null for everyone by default: an account with no
--                       level is not an admin. 'viewer', 'editor' or 'owner'
--                       (src/admin/levels.ts). Nothing in the app sets it:
--                       the owner does, with SQL.
--
--   admin_changes       one row for every change made through the admin:
--                       who made it, when, what it was (an action name and
--                       what it was done to), and the value before and after.
--                       Reads are not recorded.
--
-- Additive only: a new nullable column and a new table. Safe to re-run.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS admin_level VARCHAR(20);

CREATE TABLE IF NOT EXISTS admin_changes (
    id         SERIAL PRIMARY KEY,
    admin_id   INTEGER NOT NULL,
    action     VARCHAR(60) NOT NULL,
    target     VARCHAR(200) NOT NULL,
    before     JSONB,
    after      JSONB,
    created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_changes_created ON admin_changes (created_at DESC);

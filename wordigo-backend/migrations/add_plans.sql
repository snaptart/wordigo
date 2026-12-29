-- Migration: plans, hint credits, the spare strike, purchases and classes
--
-- Nothing here charges anyone or locks anything. The plan gate is off unless
-- PLAN_GATE is set to "on", and checkout does not exist until the payment
-- keys are set.
--
--   users.plan                  'free' (everyone, by default) or 'plus'
--   users.plan_expires_at       when a plan runs out; null for one that runs until cancelled
--   users.hint_credits          hints bought in a pack and not yet used
--   users.billing_customer_id   the payment provider's id for the account, once it has paid
--
--   wordigo_games.extra_strikes a spare strike granted to a game (the sponsor slot); 0 or 1
--
--   purchases        one row per completed payment, by the provider's reference,
--                    so the same payment is never applied twice
--   classes          a teacher's class: a name and a code to join it by
--   class_members    who has joined which class
--
-- Additive only: new defaulted or nullable columns, and new tables. Safe to re-run.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS plan VARCHAR(20) NOT NULL DEFAULT 'free',
    ADD COLUMN IF NOT EXISTS plan_expires_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS hint_credits INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS billing_customer_id VARCHAR(100);

ALTER TABLE wordigo_games
    ADD COLUMN IF NOT EXISTS extra_strikes SMALLINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS purchases (
    id           SERIAL PRIMARY KEY,
    user_id      INTEGER NOT NULL,
    kind         VARCHAR(20) NOT NULL,
    provider_ref VARCHAR(120) NOT NULL UNIQUE,
    created_at   TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS classes (
    id         SERIAL PRIMARY KEY,
    teacher_id INTEGER NOT NULL,
    name       VARCHAR(80) NOT NULL,
    join_code  VARCHAR(12) NOT NULL UNIQUE,
    created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes (teacher_id);

CREATE TABLE IF NOT EXISTS class_members (
    class_id  INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    joined_at TIMESTAMP NOT NULL DEFAULT now(),
    PRIMARY KEY (class_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_class_members_user ON class_members (user_id);

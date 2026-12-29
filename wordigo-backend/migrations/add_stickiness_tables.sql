-- Migration: daily reminders and first-party usage counts
--
-- Two new tables. Neither holds anything about a person beyond what is said here.
--
--   push_subscriptions   the browsers that asked for the daily reminder. A
--                        row is the push service's address for one browser
--                        (which says nothing about who uses it) and, when
--                        the player was signed in, their account id, so the
--                        reminder can be turned off from another device.
--                        The reminder itself carries no text: the app shows
--                        the same notice to everyone.
--
--   analytics_events     how often things happen, counted per day: "a sprint
--                        was started", "the sign-up prompt was shown". One
--                        row per day, event and detail, with a running
--                        count. No account, no session, no address, no
--                        device: nothing that could be traced to a player.
--
-- Additive only: new tables. Safe to re-run.

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id           SERIAL PRIMARY KEY,
    endpoint     TEXT NOT NULL UNIQUE,
    user_id      INTEGER,
    created_at   TIMESTAMP NOT NULL DEFAULT now(),
    last_sent_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS analytics_events (
    day    DATE NOT NULL,
    event  VARCHAR(40) NOT NULL,
    detail VARCHAR(40) NOT NULL DEFAULT '',
    count  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, event, detail)
);

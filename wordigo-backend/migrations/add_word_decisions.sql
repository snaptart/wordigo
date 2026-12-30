-- Migration: word decisions (the admin's word review)
--
--   word_decisions   one row for each word, in one meaning, that has been put
--                    up for a decision: whether to keep it in the game, retire
--                    that meaning, or retire the word in every sense. The rows
--                    come from docs/word-review.csv (npm run review:import)
--                    and from the admin's word inspector.
--
--     senseid            the word in that meaning, as the dictionary numbers it
--     word, pos,         what it is, kept here so the row reads on its own and
--     definition         so a meaning can be matched by its definition
--     group_name, why    which group of words it belongs to, and why it was flagged
--     in_bank            what the review file said of it: asked, or a wrong answer only
--     source             'review file' or 'admin'
--     decision           NULL (not decided), 'keep', 'retire_meaning' or 'retire_word'
--     retired_sense_ids  every sense the decision retires, worked out when it
--                        is made: the word's other entries for 'retire_word',
--                        the other words with the meaning for 'retire_meaning'
--     decided_by, _at    which admin, and when
--
-- The words retired in code (src/questionBank/retiredWords.ts) are not here:
-- they stay where they are, and the game asks both.
--
-- Additive only: a new table. Safe to re-run.

CREATE TABLE IF NOT EXISTS word_decisions (
    id                SERIAL PRIMARY KEY,
    senseid           INTEGER NOT NULL UNIQUE,
    word              VARCHAR(80) NOT NULL,
    pos               VARCHAR(1) NOT NULL,
    definition        TEXT NOT NULL,
    group_name        VARCHAR(80) NOT NULL,
    why               TEXT NOT NULL DEFAULT '',
    in_bank           VARCHAR(30) NOT NULL DEFAULT '',
    source            VARCHAR(20) NOT NULL DEFAULT 'review file',
    decision          VARCHAR(20),
    retired_sense_ids INTEGER[] NOT NULL DEFAULT '{}',
    decided_by        INTEGER,
    decided_at        TIMESTAMP,
    created_at        TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_word_decisions_decision ON word_decisions (decision);

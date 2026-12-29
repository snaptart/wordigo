-- Migration: a guest's word filters on the game
--
-- Guests keep their settings (Word Categories, word length) on their own
-- device and send them when a game starts. The game remembers them, so every
-- later batch of words for that game is drawn with the same filters.
--
--   wordigo_games.selection   the resolved filters, as JSON; null for accounts
--                             (theirs are read from user_preferences) and for
--                             guests who filter nothing
--
-- Additive only: one new nullable column. Safe to re-run.
-- To undo: ALTER TABLE wordigo_games DROP COLUMN selection;

ALTER TABLE wordigo_games
    ADD COLUMN IF NOT EXISTS selection JSONB;

-- Migration: which kind of game a game is
--
-- A run can now be picked up again after a refresh, and a player has one open
-- run per mode, so the game has to say which mode it is.
--
--   wordigo_games.mode   'endless' today; sprint and the daily challenge use
--                        their own values. Existing games become 'endless',
--                        which is what they all were.
--
-- Additive only: one new column with a default. Safe to re-run.
-- To undo: ALTER TABLE wordigo_games DROP COLUMN mode;

ALTER TABLE wordigo_games
    ADD COLUMN IF NOT EXISTS mode VARCHAR(20) NOT NULL DEFAULT 'endless';

-- Finding a player's open run: by account, or by guest session
CREATE INDEX IF NOT EXISTS idx_games_open_by_user
    ON wordigo_games ("user_ID", mode) WHERE "gameStatus" = 'in_progress';

CREATE INDEX IF NOT EXISTS idx_games_open_by_session
    ON wordigo_games ("php_session_ID", mode) WHERE "gameStatus" = 'in_progress';

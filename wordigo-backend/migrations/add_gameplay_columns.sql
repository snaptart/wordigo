-- Migration: streaks, per-word bands and adaptive difficulty on the game
--
-- Scoring is now "word band x streak, minus hints" for every player, so the
-- server has to remember a game's streak and each question's band. Adaptive
-- difficulty steps after a window of answers, which is kept on the game too.
--
--   wordigo_games.current_streak   right answers in a row at this moment
--   wordigo_games.best_streak      the longest streak of the game
--   wordigo_games.band             the band words are being drawn from (null on old games)
--   wordigo_games.adaptive         whether that band moves with the player's answers
--   wordigo_games.window_answers   answers in the current adaptive window
--   wordigo_games.window_correct   how many of them were right
--   wordigo_history.band           the band the question was scored at (null on old rows)
--   wordigo_history.answered_at    when the answer was received (null on old rows)
--
-- Additive only: new columns with defaults or nullable, nothing existing is
-- changed. Code that does not know these columns keeps working. Safe to re-run.
-- To undo: ALTER TABLE ... DROP COLUMN for each column above.

ALTER TABLE wordigo_games
    ADD COLUMN IF NOT EXISTS current_streak INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS best_streak INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS band SMALLINT,
    ADD COLUMN IF NOT EXISTS adaptive BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS window_answers SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS window_correct SMALLINT NOT NULL DEFAULT 0;

ALTER TABLE wordigo_history
    ADD COLUMN IF NOT EXISTS band SMALLINT,
    ADD COLUMN IF NOT EXISTS answered_at TIMESTAMP;

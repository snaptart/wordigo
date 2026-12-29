-- Migration: the server-kept clock, and the daily challenge
--
-- Sprint and the daily challenge are played against a clock that the server
-- keeps: it records when a game started and when it must end, and refuses
-- answers after that.
--
--   wordigo_games.started_at       when the clock started (null for endless)
--   wordigo_games.ends_at          when it runs out (null for endless)
--   wordigo_games.challenge_date   for a daily game, the UTC day it belongs to
--
-- The daily challenge is one game a day, the same for everyone. The existing
-- daily_challenges and challenge_completions tables are used as they are,
-- with a few columns added:
--
--   daily_challenges.questions            the day's questions in order: the word,
--                                         its three wrong answers and where the
--                                         right one sits (sense_ids keeps the words)
--   challenge_completions.game_id         the game the score came from
--   challenge_completions.correct_words   } shown on the leaderboard
--   challenge_completions.words_completed }
--   challenge_completions.best_streak     }
--
-- Two unique indexes make "one attempt a day" a fact of the database rather
-- than a check in code: one per account, one per guest device.
--
-- Additive only: new nullable or defaulted columns and new indexes. Code that
-- does not know them keeps working. Safe to re-run.

ALTER TABLE wordigo_games
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS ends_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS challenge_date DATE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_games_daily_once_per_user
    ON wordigo_games ("user_ID", challenge_date)
    WHERE mode = 'daily' AND "user_ID" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_games_daily_once_per_session
    ON wordigo_games ("php_session_ID", challenge_date)
    WHERE mode = 'daily' AND "user_ID" IS NULL;

ALTER TABLE daily_challenges
    ADD COLUMN IF NOT EXISTS questions JSONB;

ALTER TABLE challenge_completions
    ADD COLUMN IF NOT EXISTS game_id INTEGER,
    ADD COLUMN IF NOT EXISTS correct_words INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS words_completed INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS best_streak INTEGER NOT NULL DEFAULT 0;

-- The day's leaderboard: best score first, earlier finish breaking ties
CREATE INDEX IF NOT EXISTS idx_completions_leaderboard
    ON challenge_completions (challenge_id, score DESC, completed_at);

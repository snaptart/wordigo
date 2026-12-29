-- Migration: risk words and themed runs
--
--   wordigo_history.multiplier   what a right answer to this word is multiplied
--                                by: 1, or 3 for a risk word
--   wordigo_history.risk_state   for a risk word: 'offered' until the player
--                                takes it ('taken'). A word that is passed on
--                                is removed. Null for every other word.
--   wordigo_games.pack_key       for a themed run or a pack: which word list
--                                the game draws from (see src/packs)
--
-- Additive only: new defaulted or nullable columns. Safe to re-run.

ALTER TABLE wordigo_history
    ADD COLUMN IF NOT EXISTS multiplier SMALLINT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS risk_state VARCHAR(10);

ALTER TABLE wordigo_games
    ADD COLUMN IF NOT EXISTS pack_key VARCHAR(40);

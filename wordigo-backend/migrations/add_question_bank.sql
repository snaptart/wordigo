-- Migration: Add the question bank
--
-- Two tables hold questions that were built ahead of time, so starting a game
-- reads a handful of rows instead of walking the dictionary graph for every
-- word.
--
--   wordigo_questions         one row per word that can be asked, with a pool
--                             of fair wrong answers to draw three from
--   wordigo_question_options  one row per answer option (a word in one
--                             meaning, with its definition), shared by every
--                             question that uses it
--
-- Rows are written by `npm run generate:questions` and can be rebuilt at any
-- time; nothing else in the database refers to them.
--
-- Additive and safe to re-run. To undo:
--   DROP TABLE wordigo_questions; DROP TABLE wordigo_question_options;

CREATE TABLE IF NOT EXISTS wordigo_question_options (
    -- The sense this option is (senses.senseid)
    senseid INTEGER PRIMARY KEY,

    -- Everything the client needs to show it: word, definition, part of
    -- speech, pronunciation, category
    payload JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS wordigo_questions (
    id SERIAL PRIMARY KEY,

    -- What kind of question this is. Only 'definition' (pick the definition of
    -- a word) exists today; other formats can share the table.
    question_type VARCHAR(20) NOT NULL DEFAULT 'definition',

    -- How the question was built: 'general' is ordinary vocabulary, 'people'
    -- and 'places' are proper names. Games draw on all of them; a player's
    -- Word Categories (by lexdomainid) decide what appears.
    collection VARCHAR(20) NOT NULL DEFAULT 'general',

    -- The sense being asked about (an option's senseid)
    senseid INTEGER NOT NULL,
    variant SMALLINT NOT NULL DEFAULT 0,

    -- Columns the game filters on
    difficulty_band SMALLINT NOT NULL,
    pos VARCHAR(1) NOT NULL,
    lexdomainid INTEGER NOT NULL,
    word_length SMALLINT NOT NULL,

    -- The pool of fair wrong answers (option senseids). More are stored than
    -- are shown, so the word does not come back with the same three every
    -- time. Kept in tier order: closest relatives of the word first.
    distractor_sense_ids INTEGER[] NOT NULL,

    -- The rule that found each pool entry, in the same order
    -- (e.g. 'level3_sibling'). A draw takes from the earlier tiers first.
    distractor_strategies TEXT[] NOT NULL,

    -- A fixed random number per row. Picking random questions is then an index
    -- seek ("the first row at or after a random point") rather than a scan.
    rand_key DOUBLE PRECISION NOT NULL DEFAULT random(),

    -- Curation switch: an inactive question is kept but never served
    is_active BOOLEAN NOT NULL DEFAULT true,

    -- Which version of the curation rules produced this row
    rules_version SMALLINT NOT NULL DEFAULT 1,

    created_at TIMESTAMP(6) NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS wordigo_questions_question_type_senseid_variant_key
    ON wordigo_questions (question_type, senseid, variant);

CREATE INDEX IF NOT EXISTS idx_questions_pick
    ON wordigo_questions (question_type, collection, difficulty_band, rand_key);

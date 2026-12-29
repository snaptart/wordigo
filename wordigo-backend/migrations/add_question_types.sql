-- Migration: question types beyond the classic one
--
-- The question bank can hold more than "pick the word's definition":
--
--   word         a definition and four words: pick the word it defines
--   not_meaning  a word and four definitions, three of them real: pick the one that is not
--   antonym      a word and four words: pick its opposite
--
-- They are stored in wordigo_questions under the existing question_type
-- column. Code that only knows the classic type asks for
-- question_type = 'definition' and never sees them.
--
--   wordigo_questions.answer_sense_ids   the senses that are the right pick, for
--                                        the types where that is not the word
--                                        itself (the antonyms; the definitions
--                                        that are not a meaning). Empty for the
--                                        classic type and for 'word'.
--
--   wordigo_history.question_type        which type a question issued in a game was
--   wordigo_history.prompt_senseid       the word the question was about, when
--                                        that is not the right answer's own
--                                        sense (not_meaning, antonym)
--
-- Additive only: new defaulted or nullable columns. Safe to re-run.

ALTER TABLE wordigo_questions
    ADD COLUMN IF NOT EXISTS answer_sense_ids INTEGER[] NOT NULL DEFAULT '{}';

ALTER TABLE wordigo_history
    ADD COLUMN IF NOT EXISTS question_type VARCHAR(20) NOT NULL DEFAULT 'definition',
    ADD COLUMN IF NOT EXISTS prompt_senseid INTEGER;

/**
 * Question Bank Service
 *
 * Serves questions that were built ahead of time (the wordigo_questions and
 * wordigo_question_options tables, filled by `npm run generate:questions`).
 * Fetching a game's worth is two indexed queries, where building them live
 * walks the dictionary graph for every word.
 *
 * Each stored question has a pool of fair wrong answers, and three are drawn
 * from it every time the question is served, so a word does not come back
 * with the same options (see questionBank/draw.ts).
 *
 * The bank is optional. If the tables are missing, empty, or have too few
 * questions for a player's filters, this returns what it can - possibly
 * nothing - and the caller builds the rest live.
 */

import prisma from '../utils/prisma';
import type { BankOption } from '../questionBank/generator';
import { ALL_COLLECTIONS } from '../questionBank/curation';
import { drawFromPool, poolInPlay, DISTRACTORS_PER_QUESTION } from '../questionBank/draw';
import { isRetiredSense } from '../questionBank/retiredWords';
import { retirementsUpToDate } from './retirementService';
import { rebuildPronunciationData } from '../utils/pronunciationBuilder';
import {
  QUESTION_TYPE_DEFINITION,
  QUESTION_TYPE_NOT_MEANING,
  QUESTION_TYPE_ANTONYM,
  STRATEGY_TRUE_SENSE,
  TRUE_MEANINGS_SHOWN,
} from '../questionBank/questionTypes';

export interface BankQuestionRequest {
  /** Difficulty band 1-5. Any band if not given (a pack asks its words whatever their band). */
  band?: number;
  count: number;
  /** Only these words (a pack's list), by the sense each question is about */
  onlySenseIds?: number[];
  /** Senses already used in this game */
  excludeSenseIds?: number[];
  /** Only words from one of these lexical domains (the player's Word Categories) */
  lexdomainIds?: number[];
  /** Only words up to this many letters */
  maxWordLength?: number;
  /** Which kind of question (see questionBank/questionTypes.ts); the classic one if not given */
  questionType?: string;
}

/** An answer option as the game client receives it. */
type ServedOption = Omit<BankOption, 'definition'> & { strategy: string };

/**
 * A banked question ready to send.
 *
 * `correctWord` is the option that is the right pick and `wrongWords` the
 * other three, whatever the type. For the classic type and 'word' the right
 * pick is the word the question is about; for the others (pick the opposite,
 * pick what is not a meaning) the question is about `subject` instead.
 */
export interface ServedQuestion {
  questionType: string;
  correctWord: ServedOption & { goodDefinition: string };
  wrongWords: Array<ServedOption & { badDefinition: string }>;
  /** The word the question is about, when that is not the right pick itself */
  subject?: ServedOption & { definition: string };
  /** Set by the game when the word is offered as a risk: what a right answer is multiplied by */
  risk?: { multiplier: number };
  /** Suggested seconds to answer, from the length of the definition */
  timer: number;
  /** Which of the four positions holds the right answer (0-3) */
  defOrder: number;
  /** The question's difficulty band (1-5): what a right answer is scored at */
  band: number;
}

interface QuestionRow {
  senseid: number;
  difficulty_band: number;
  distractor_sense_ids: number[];
  distractor_strategies: string[];
  /** The right picks, for the types where that is not the word itself */
  answer_sense_ids?: number[] | null;
}

/** The options one serving of a question shows: the right pick and three others. */
interface DrawnQuestion {
  /** The word the question is about (the bank row's sense) */
  subjectId: number;
  correctId: number;
  wrong: Array<{ senseId: number; strategy: string }>;
}

function pickOne<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Choose what one serving of a banked question shows, by its type.
 * Null if the row does not have what its type needs.
 */
function drawQuestion(row: QuestionRow, questionType: string): DrawnQuestion | null {
  // A word retired since the bank was built is still in the stored pools: it is left out here
  const pool = poolInPlay(
    row.distractor_sense_ids.map((senseId, i) => ({ senseId, strategy: row.distractor_strategies[i] })),
    entry => entry.senseId,
    isRetiredSense
  );
  const answers = poolInPlay(row.answer_sense_ids ?? [], senseId => senseId, isRetiredSense);

  if (questionType === QUESTION_TYPE_NOT_MEANING) {
    // Three real meanings (the word's own sense and two more) and one that is not
    if (answers.length === 0 || pool.length < TRUE_MEANINGS_SHOWN - 1) return null;
    const others = drawFromPool(pool, () => STRATEGY_TRUE_SENSE, Math.random, TRUE_MEANINGS_SHOWN - 1);
    return {
      subjectId: row.senseid,
      correctId: pickOne(answers),
      wrong: [{ senseId: row.senseid, strategy: STRATEGY_TRUE_SENSE }, ...others],
    };
  }

  if (questionType === QUESTION_TYPE_ANTONYM) {
    if (answers.length === 0) return null;
    return { subjectId: row.senseid, correctId: pickOne(answers), wrong: drawFromPool(pool, entry => entry.strategy) };
  }

  // The classic type, and 'word': the right pick is the word itself
  return { subjectId: row.senseid, correctId: row.senseid, wrong: drawFromPool(pool, entry => entry.strategy) };
}

interface OptionRow {
  senseid: number;
  payload: BankOption;
}

// After a failed read (typically: the tables have not been created yet),
// don't try again on every request
const RETRY_AFTER_FAILURE_MS = 60_000;
let unavailableUntil = 0;

/**
 * Pick up to `count` random questions matching the request, each with three
 * wrong answers freshly drawn from its pool.
 */
export async function getBankQuestions(request: BankQuestionRequest): Promise<ServedQuestion[]> {
  const { count } = request;

  if (count <= 0 || process.env.QUESTION_BANK === 'off' || Date.now() < unavailableUntil) {
    return [];
  }

  try {
    // The words retired in the admin, no more than a minute old (nothing is read when they are)
    await retirementsUpToDate();

    const chosen = new Map<number, QuestionRow>();

    // Ask for more than needed: two random points can land on the same row
    for (const row of await pickAtRandomPoints(request, count * 2)) {
      if (chosen.size >= count) break;
      chosen.set(row.senseid, row);
    }

    // Short when the pool is small or filtered hard; take whatever else matches
    if (chosen.size < count) {
      for (const row of await pickInOrder(request, Array.from(chosen.keys()), count - chosen.size)) {
        chosen.set(row.senseid, row);
      }
    }

    if (chosen.size === 0) return [];

    const questionType = request.questionType || QUESTION_TYPE_DEFINITION;

    // Draw what each question shows this time, then fetch every option needed in one go
    const drawn = Array.from(chosen.values())
      .map(row => drawQuestion(row, questionType))
      .filter((question): question is DrawnQuestion => question !== null);

    const options = await fetchOptions(
      drawn.flatMap(question => [question.subjectId, question.correctId, ...question.wrong.map(entry => entry.senseId)])
    );

    const bandBySense = new Map(Array.from(chosen.values()).map(row => [row.senseid, row.difficulty_band]));

    const served: ServedQuestion[] = [];
    for (const question of drawn) {
      const correct = options.get(question.correctId);
      const subject = options.get(question.subjectId);
      const wrong = question.wrong.map(entry => ({ entry, option: options.get(entry.senseId) }));

      // Should not happen (options are written before questions), but a
      // question with a missing option is skipped rather than served broken
      if (!correct || !subject || wrong.length < DISTRACTORS_PER_QUESTION || wrong.some(w => !w.option)) continue;

      served.push({
        questionType,
        subject: question.subjectId !== question.correctId
          ? { ...withoutDefinition(subject), strategy: 'subject', definition: subject.definition }
          : undefined,
        correctWord: { ...withoutDefinition(correct), strategy: 'correct', goodDefinition: correct.definition },
        wrongWords: wrong.map(({ entry, option }) => ({
          ...withoutDefinition(option!),
          strategy: entry.strategy,
          badDefinition: option!.definition,
        })),
        // Short (< 40 chars) = 15s, Medium (40-80) = 30s, Long (> 80) = 45s
        timer: correct.definition.length < 40 ? 15 : correct.definition.length < 80 ? 30 : 45,
        // Random definition order (0-3, which position has the correct answer)
        defOrder: Math.floor(Math.random() * 4),
        band: bandBySense.get(question.subjectId) ?? request.band ?? 3,
      });
    }

    return served;
  } catch (error) {
    unavailableUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
    console.warn(
      '[QuestionBank] Unavailable, building questions live instead:',
      error instanceof Error ? error.message.split('\n').pop() : error
    );
    return [];
  }
}

/** A question whose wrong answers and layout were fixed in advance (the daily challenge). */
export interface FixedQuestion {
  senseId: number;
  wrongSenseIds: number[];
  defOrder: number;
  band: number;
}

/**
 * Serve questions exactly as specified: these wrong answers, in this layout.
 * Used for the daily challenge, where every player must get the same question.
 *
 * An option the bank no longer holds (it was rebuilt since the questions were
 * chosen) is read from the dictionary instead, so a stored question can
 * always be served.
 */
export async function serveFixedQuestions(specs: FixedQuestion[]): Promise<ServedQuestion[]> {
  const senseIds = Array.from(new Set(specs.flatMap(spec => [spec.senseId, ...spec.wrongSenseIds])));
  const options = await fetchOptions(senseIds);

  const missing = senseIds.filter(senseId => !options.has(senseId));
  if (missing.length > 0) {
    const senses = await prisma.senses.findMany({
      where: { senseid: { in: missing } },
      include: { words: true, synsets: true, casedwords: true },
    });
    for (const sense of senses) {
      const word = sense.casedwordid && sense.casedwordid > 0 && sense.casedwords?.cased
        ? sense.casedwords.cased
        : sense.words.lemma;
      options.set(sense.senseid, {
        senseid: sense.senseid,
        synsetid: sense.synsetid,
        word,
        definition: sense.synsets.definition,
        pos: sense.synsets.pos,
        difficulty_band: null,
        overall_difficulty_score: null,
        word_in_definition: null,
        simpleCategory: null,
      });
    }
  }

  return specs.map(spec => {
    const correct = options.get(spec.senseId);
    const wrong = spec.wrongSenseIds.map(senseId => options.get(senseId));
    if (!correct || wrong.some(option => !option)) {
      throw new Error('A stored question refers to a word that is no longer in the dictionary');
    }

    return {
      questionType: QUESTION_TYPE_DEFINITION,
      correctWord: { ...withoutDefinition(correct), strategy: 'correct', goodDefinition: correct.definition },
      wrongWords: wrong.map(option => ({
        ...withoutDefinition(option!),
        strategy: 'fixed',
        badDefinition: option!.definition,
      })),
      timer: correct.definition.length < 40 ? 15 : correct.definition.length < 80 ? 30 : 45,
      defOrder: spec.defOrder,
      band: spec.band,
    };
  });
}

/** A banked option, plus the rule that chose it as a wrong answer (when known). */
export type BankOptionDetail = BankOption & { strategy?: string };

/**
 * Everything the bank knows about some answer options, for revealing them
 * after the fact. `questionSenseId` is the word they were offered for and
 * `questionType` the kind of question, which is where the "why was this a
 * wrong answer" label comes from.
 *
 * Best effort: senses the bank does not hold are simply left out, and so is
 * everything if the bank cannot be read.
 */
export async function getBankOptionDetails(
  questionSenseId: number,
  senseIds: number[],
  questionType: string = QUESTION_TYPE_DEFINITION
): Promise<Map<number, BankOptionDetail>> {
  if (process.env.QUESTION_BANK === 'off' || Date.now() < unavailableUntil) {
    return new Map();
  }

  try {
    const [options, questions] = await Promise.all([
      fetchOptions(senseIds),
      prisma.$queryRawUnsafe<QuestionRow[]>(
        `SELECT senseid, difficulty_band, distractor_sense_ids, distractor_strategies
           FROM wordigo_questions
          WHERE senseid = $1 AND question_type = $2`,
        questionSenseId,
        questionType
      ),
    ]);

    const strategies = new Map<number, string>();
    for (const question of questions) {
      question.distractor_sense_ids.forEach((senseId, i) => {
        strategies.set(senseId, question.distractor_strategies[i]);
      });
    }

    const details = new Map<number, BankOptionDetail>();
    for (const [senseId, option] of options) {
      details.set(senseId, { ...option, strategy: strategies.get(senseId) });
    }
    return details;
  } catch (error) {
    console.warn(
      '[QuestionBank] Could not read option details:',
      error instanceof Error ? error.message.split('\n').pop() : error
    );
    return new Map();
  }
}

function withoutDefinition(option: BankOption): Omit<BankOption, 'definition'> {
  const { definition: _definition, ...rest } = option;
  return rest;
}

/**
 * The banked options for some senses, by sense id. Senses the bank does not
 * hold are left out, and so is everything if the bank cannot be read.
 */
export async function getBankOptions(senseIds: number[]): Promise<Map<number, BankOption>> {
  if (senseIds.length === 0 || process.env.QUESTION_BANK === 'off' || Date.now() < unavailableUntil) {
    return new Map();
  }

  try {
    return await fetchOptions(senseIds);
  } catch (error) {
    console.warn(
      '[QuestionBank] Could not read options:',
      error instanceof Error ? error.message.split('\n').pop() : error
    );
    return new Map();
  }
}

async function fetchOptions(senseIds: number[]): Promise<Map<number, BankOption>> {
  const rows = await prisma.$queryRawUnsafe<OptionRow[]>(
    `SELECT senseid, payload FROM wordigo_question_options WHERE senseid = ANY($1::int[])`,
    Array.from(new Set(senseIds))
  );
  // Syllables are worked out afresh from the word each time, so a fix to the
  // syllable rules shows without the bank being rebuilt
  return new Map(rows.map(row => [
    row.senseid,
    { ...row.payload, pronunciation: rebuildPronunciationData(row.payload.word, row.payload.pronunciation) },
  ]));
}

/**
 * The WHERE conditions for a request, appending their values to `params`.
 *
 * Names of people and places are questions like any other: they belong to a
 * lexical domain, so a player's Word Categories include or exclude them the
 * same way they do ordinary words.
 */
function buildFilters(request: BankQuestionRequest, params: unknown[], excludeSenseIds: number[]): string {
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  let sql = `question_type = ${add(request.questionType || QUESTION_TYPE_DEFINITION)} AND is_active`;

  if (request.band !== undefined) {
    sql += ` AND difficulty_band = ${add(request.band)}`;
  }

  if (request.onlySenseIds) {
    sql += ` AND senseid = ANY(${add(request.onlySenseIds)}::int[])`;
  }

  if (excludeSenseIds.length > 0) {
    sql += ` AND senseid <> ALL(${add(excludeSenseIds)}::int[])`;
  }

  if (request.lexdomainIds && request.lexdomainIds.length > 0) {
    sql += ` AND lexdomainid = ANY(${add(request.lexdomainIds)}::int[])`;
  }

  if (request.maxWordLength) {
    sql += ` AND word_length <= ${add(request.maxWordLength)}`;
  }

  return sql;
}

const QUESTION_COLUMNS = 'senseid, difficulty_band, distractor_sense_ids, distractor_strategies, answer_sense_ids';

/**
 * One question per random point: for each point, the first matching row at or
 * after it in rand_key order.
 *
 * The table's index leads with `collection` (a label for how a question was
 * built, which nothing here cares about), so the seek is done once per
 * collection and the nearest of the results is kept. Each seek uses the
 * index, so the cost does not grow with the size of the bank.
 */
async function pickAtRandomPoints(request: BankQuestionRequest, points: number): Promise<QuestionRow[]> {
  const params: unknown[] = [
    Array.from({ length: points }, () => Math.random()),
    ALL_COLLECTIONS,
  ];
  const filters = buildFilters(request, params, request.excludeSenseIds || []);

  return prisma.$queryRawUnsafe<QuestionRow[]>(
    `SELECT DISTINCT ON (point.n) ${QUESTION_COLUMNS}
     FROM unnest($1::float8[]) WITH ORDINALITY AS point(r, n)
     CROSS JOIN unnest($2::text[]) AS built(collection)
     CROSS JOIN LATERAL (
       SELECT ${QUESTION_COLUMNS}, rand_key
       FROM wordigo_questions
       WHERE ${filters} AND collection = built.collection AND rand_key >= point.r
       ORDER BY rand_key
       LIMIT 1
     ) q
     ORDER BY point.n, q.rand_key`,
    ...params
  );
}

/**
 * Matching questions from the start of rand_key order, skipping ones already chosen.
 */
async function pickInOrder(request: BankQuestionRequest, alreadyChosen: number[], limit: number): Promise<QuestionRow[]> {
  const params: unknown[] = [];
  const filters = buildFilters(request, params, [...(request.excludeSenseIds || []), ...alreadyChosen]);
  params.push(limit);

  return prisma.$queryRawUnsafe<QuestionRow[]>(
    `SELECT ${QUESTION_COLUMNS}
     FROM wordigo_questions
     WHERE ${filters}
     ORDER BY rand_key
     LIMIT $${params.length}`,
    ...params
  );
}

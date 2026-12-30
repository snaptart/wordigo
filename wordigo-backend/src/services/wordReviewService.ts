/**
 * Word Review Service
 *
 * The admin's word review: the words waiting on a decision, deciding them,
 * and looking up what the game does with any word.
 *
 * A decision is about a word in one meaning (a row of word_decisions), and is
 * one of three: keep it, retire that meaning, or retire the word in every
 * sense. Those are the two kinds of retirement questionBank/retiredWords.ts
 * has always had; a decision is one more entry of that kind, kept in the
 * database rather than in the code.
 *
 *   retire the meaning   every word that carries the meaning goes with it,
 *                        as with a built-in retired meaning. So a row can be
 *                        retired through another row's decision; the list
 *                        says so (`retiredBy`).
 *   retire the word      the word in all its senses, and a phrase with the
 *                        word in it, as with a built-in retired word.
 *
 * WHAT DECIDING DOES. The decision is stored with the senses it covers; this
 * copy of the server takes it into account at once (retirementService); and
 * the questions of every sense affected are switched off or back on, by
 * asking, sense by sense, whether it is retired now. That is the one write
 * the admin makes to the question bank, and undoing the decision undoes it.
 * Everything else a retirement means is done when a question is drawn (see
 * retirementService.ts).
 *
 * Words retired in the code are "built in": shown here as retired, and not
 * changeable here.
 */

import prisma from '../utils/prisma';
import { posName } from '../utils/words';
import { QUESTION_TYPES, QUESTION_TYPE_NOT_MEANING, TRUE_MEANINGS_SHOWN } from '../questionBank/questionTypes';
import { mostDrawable, poolInPlay, DISTRACTORS_PER_QUESTION } from '../questionBank/draw';
import {
  RETIRED_GROUPS,
  RetiredMeaning,
  RetiredWord,
  isRetiredSense,
  retirement,
  sameMeaning,
  wordCovers,
} from '../questionBank/retiredWords';
import {
  DECISIONS,
  DECISION_RETIRE_MEANING,
  DECISION_RETIRE_WORD,
  Decision,
  retirementsUpToDate,
} from './retirementService';
import { ALL_PACKS } from '../packs';
import { getPackSenseIds } from './packService';

/** Something asked for that cannot be done. The endpoint answers with the status and message. */
export class WordReviewError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'WordReviewError';
  }
}

/** The most rows one request may decide. A whole group is sent in several requests. */
export const MOST_AT_ONCE = 25;

export function cleanDecision(value: unknown): Decision | null | undefined {
  if (value === null || value === '' || value === 'undecided') return null;
  return typeof value === 'string' && (DECISIONS as readonly string[]).includes(value) ? (value as Decision) : undefined;
}

// ---------------------------------------------------------------- the dictionary

interface SenseRow {
  senseid: number;
  lemma: string;
  cased: string | null;
  pos: string;
  definition: string;
}

const SENSE_SELECT = `SELECT s.senseid, w.lemma, cw.cased, sy.pos, sy.definition
       FROM senses s
       JOIN words w ON w.wordid = s.wordid
       JOIN synsets sy ON sy.synsetid = s.synsetid
       LEFT JOIN casedwords cw ON cw.casedwordid = s.casedwordid AND s.casedwordid > 0`;

async function sensesById(senseIds: number[]): Promise<SenseRow[]> {
  if (senseIds.length === 0) return [];
  return prisma.$queryRawUnsafe<SenseRow[]>(`${SENSE_SELECT} WHERE s.senseid = ANY($1::int[])`, senseIds);
}

const escapeForRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Both kinds of adjective, for either; otherwise the part of speech itself. */
const posFamily = (pos: string): string[] => (pos === 'a' || pos === 's' ? ['a', 's'] : [pos]);

/**
 * Every sense a decision would retire: for a word, its own senses and those
 * of any phrase that has it; for a meaning, every word that carries it.
 */
async function sensesCovered(row: { word: string; pos: string; definition: string }, decision: Decision): Promise<number[]> {
  if (decision === DECISION_RETIRE_WORD) {
    const word = row.word.toLowerCase();
    const candidates = await prisma.$queryRawUnsafe<SenseRow[]>(
      `${SENSE_SELECT} WHERE w.lemma = $1 OR w.lemma ~ $2`,
      word, `(^|[^a-z])${escapeForRegex(word)}([^a-z]|$)`
    );
    return candidates.filter(sense => wordCovers(word, sense.lemma, sense.cased)).map(sense => sense.senseid);
  }

  if (decision === DECISION_RETIRE_MEANING) {
    const candidates = await prisma.$queryRawUnsafe<SenseRow[]>(
      `${SENSE_SELECT} WHERE lower(btrim(sy.definition)) = lower(btrim($1)) AND sy.pos = ANY($2::text[])`,
      row.definition, posFamily(row.pos)
    );
    return candidates.filter(sense => sameMeaning(row.pos, row.definition, sense.pos, sense.definition)).map(sense => sense.senseid);
  }

  return [];
}

const isRetiredNow = (sense: SenseRow) => retirement({ lemma: sense.lemma, cased: sense.cased, pos: sense.pos, definition: sense.definition });

/**
 * Switch the questions of these senses off or on, to agree with whether each
 * sense is retired now. Returns how many questions changed each way.
 */
async function switchQuestions(senseIds: number[]): Promise<{ off: number; on: number }> {
  const senses = await sensesById(Array.from(new Set(senseIds)));
  const retired = senses.filter(sense => isRetiredNow(sense)).map(sense => sense.senseid);
  const inUse = senses.filter(sense => !isRetiredNow(sense)).map(sense => sense.senseid);

  // question_type is named so that the table's index (question_type, senseid, variant) is used
  const flip = (ids: number[], active: boolean) => (ids.length === 0 ? Promise.resolve(0) : prisma.$executeRawUnsafe(
    `UPDATE wordigo_questions SET is_active = $3
      WHERE question_type = ANY($1::text[]) AND senseid = ANY($2::int[]) AND is_active <> $3`,
    QUESTION_TYPES, ids, active
  ));

  const [off, on] = await Promise.all([flip(retired, false), flip(inUse, true)]);
  return { off, on };
}

// ---------------------------------------------------------------- the review list

interface DecisionRow {
  id: number;
  senseid: number;
  word: string;
  pos: string;
  definition: string;
  group_name: string;
  why: string;
  in_bank: string;
  source: string;
  decision: string | null;
  retired_sense_ids: number[];
  decided_by: number | null;
  decided_at: Date | null;
  username?: string | null;
}

/** What retires a word, when it is not the row's own decision. */
export interface RetiredBy {
  /** In the code, or a decision made in the admin */
  source: 'built in' | 'decision';
  /** The word in every sense, or one meaning */
  kind: 'word' | 'meaning';
  group: string;
  /** For a decision: the word whose row it is */
  through?: string;
}

export interface ReviewRow {
  id: number;
  senseId: number;
  word: string;
  pos: string;
  posName: string;
  definition: string;
  group: string;
  why: string;
  /** Where the row came from: the review file, or the admin's word inspector */
  source: string;
  /** What the review file said of it: asked, or a wrong answer only */
  inBank: string;
  decision: Decision | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** Whether the word is out of the game now, by this row's decision or anything else */
  retired: boolean;
  /** Set when something other than this row's own decision retires it */
  retiredBy: RetiredBy | null;
  /** The questions the bank has for this word in this meaning, and how many of them are on */
  questions: number;
  questionsOn: number;
}

function describeRetirement(entry: RetiredWord | RetiredMeaning, ownId: number, wordOfDecision: Map<number, string>): RetiredBy | null {
  if (entry.decision === ownId) return null;
  return {
    source: entry.decision === undefined ? 'built in' : 'decision',
    kind: 'word' in entry ? 'word' : 'meaning',
    group: entry.group,
    ...(entry.decision !== undefined ? { through: wordOfDecision.get(entry.decision) } : {}),
  };
}

async function toReviewRows(rows: DecisionRow[], wordOfDecision: Map<number, string>): Promise<ReviewRow[]> {
  const counts = rows.length === 0 ? [] : await prisma.$queryRawUnsafe<Array<{ senseid: number; total: number; active: number }>>(
    `SELECT senseid, count(*)::int AS total, (count(*) FILTER (WHERE is_active))::int AS active
       FROM wordigo_questions
      WHERE question_type = ANY($1::text[]) AND senseid = ANY($2::int[])
      GROUP BY senseid`,
    QUESTION_TYPES, rows.map(row => row.senseid)
  );
  const countOf = new Map(counts.map(count => [count.senseid, count]));

  return rows.map(row => {
    const entry = retirement({ lemma: row.word, pos: row.pos, definition: row.definition });
    return {
      id: row.id,
      senseId: row.senseid,
      word: row.word,
      pos: row.pos,
      posName: posName(row.pos) ?? row.pos,
      definition: row.definition,
      group: row.group_name,
      why: row.why,
      source: row.source,
      inBank: row.in_bank,
      decision: (cleanDecision(row.decision) ?? null) as Decision | null,
      decidedBy: row.username ?? null,
      decidedAt: row.decided_at ? row.decided_at.toISOString() : null,
      retired: entry !== null,
      retiredBy: entry ? describeRetirement(entry, row.id, wordOfDecision) : null,
      questions: countOf.get(row.senseid)?.total ?? 0,
      questionsOn: countOf.get(row.senseid)?.active ?? 0,
    };
  });
}

const DECISION_SELECT = `SELECT d.*, u.username FROM word_decisions d LEFT JOIN users u ON u.id = d.decided_by`;

async function wordsOfRetiringDecisions(): Promise<Map<number, string>> {
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number; word: string }>>(
    `SELECT id, word FROM word_decisions WHERE decision IN ('${DECISION_RETIRE_WORD}', '${DECISION_RETIRE_MEANING}')`
  );
  return new Map(rows.map(row => [row.id, row.word]));
}

export interface Review {
  rows: ReviewRow[];
  /** Every group a word can be put in: the review's, and the built-in list's */
  groups: string[];
  /** How long a decision can take to reach every player, in seconds */
  takesEffectWithin: number;
  mostAtOnce: number;
}

/** Every word put up for a decision, with what has been decided and what the game does with it now. */
export async function listReview(): Promise<Review> {
  await retirementsUpToDate({ now: true });

  const rows = await prisma.$queryRawUnsafe<DecisionRow[]>(`${DECISION_SELECT} ORDER BY d.group_name, d.word, d.pos, d.id`);
  const reviewRows = await toReviewRows(rows, new Map(rows.map(row => [row.id, row.word])));

  return {
    rows: reviewRows,
    groups: knownGroups(rows.map(row => row.group_name)),
    takesEffectWithin: 60,
    mostAtOnce: MOST_AT_ONCE,
  };
}

function knownGroups(inUse: string[]): string[] {
  return Array.from(new Set([...inUse, ...RETIRED_GROUPS])).sort();
}

/** How many words are waiting on a decision, and how many have been put up in all. For the overview. */
export async function reviewCounts(): Promise<{ waiting: number; total: number; retired: number; kept: number }> {
  const [row] = await prisma.$queryRawUnsafe<Array<{ waiting: number; total: number; retired: number; kept: number }>>(
    `SELECT (count(*) FILTER (WHERE decision IS NULL))::int AS waiting,
            count(*)::int AS total,
            (count(*) FILTER (WHERE decision IN ('${DECISION_RETIRE_WORD}', '${DECISION_RETIRE_MEANING}')))::int AS retired,
            (count(*) FILTER (WHERE decision = 'keep'))::int AS kept
       FROM word_decisions`
  );
  return row;
}

// ---------------------------------------------------------------- deciding

export interface Decided {
  row: ReviewRow;
  /** False when the row already had that decision: nothing was written */
  changed: boolean;
  before: Decision | null;
  after: Decision | null;
  /** Questions switched off and back on by this decision */
  questionsOff: number;
  questionsOn: number;
  /** How many senses the decision covers (a word's other entries; the other words with a meaning) */
  sensesCovered: number;
}

/** What goes in the record of changes for a decision. */
export function changeOf(decided: Decided) {
  const { row } = decided;
  return {
    action: 'word.decide',
    target: `${row.word} (${row.posName}): ${row.definition}`.slice(0, 200),
    before: { decision: decided.before ?? 'undecided' },
    after: {
      decision: decided.after ?? 'undecided',
      sensesCovered: decided.sensesCovered,
      questionsSwitchedOff: decided.questionsOff,
      questionsSwitchedOn: decided.questionsOn,
    },
  };
}

async function loadDecisionRow(id: number): Promise<DecisionRow> {
  const [row] = await prisma.$queryRawUnsafe<DecisionRow[]>(`${DECISION_SELECT} WHERE d.id = $1`, id);
  if (!row) throw new WordReviewError(404, 'There is no such row in the review.');
  return row;
}

/**
 * Decide a row: keep, retire the meaning, retire the word, or (null) put it
 * back to undecided. Takes effect in the bank before it returns.
 */
export async function decide(adminId: number, rowId: number, decision: Decision | null): Promise<Decided> {
  if (!Number.isInteger(rowId) || rowId <= 0) throw new WordReviewError(400, 'Say which row.');

  const before = await loadDecisionRow(rowId);
  const was = (cleanDecision(before.decision) ?? null) as Decision | null;

  if (was === decision) {
    const [row] = await toReviewRows([before], await wordsOfRetiringDecisions());
    return { row, changed: false, before: was, after: decision, questionsOff: 0, questionsOn: 0, sensesCovered: before.retired_sense_ids.length };
  }

  const covered = decision ? await sensesCovered(before, decision) : [];

  await prisma.$executeRawUnsafe(
    `UPDATE word_decisions
        SET decision = $2::varchar,
            retired_sense_ids = $3::int[],
            decided_by = $4::int,
            decided_at = CASE WHEN $5::boolean THEN now() ELSE NULL END
      WHERE id = $1`,
    // Put back to undecided, a row says nothing of who or when: the record of changes has that
    rowId, decision, covered, decision ? adminId : null, decision !== null
  );

  // This copy of the server knows at once; the others within a minute
  await retirementsUpToDate({ now: true });

  // Whatever the old decision covered and whatever the new one does: each is
  // asked afresh whether it is retired, and its questions set to agree
  const { off, on } = await switchQuestions([...before.retired_sense_ids, ...covered]);

  const after = await loadDecisionRow(rowId);
  const [row] = await toReviewRows([after], await wordsOfRetiringDecisions());
  return { row, changed: true, before: was, after: decision, questionsOff: off, questionsOn: on, sensesCovered: covered.length };
}

/**
 * Retire a word that was never put up for review, from the word inspector:
 * the word in one meaning (by its sense), which kind of retirement, and the
 * group and reason to file it under. If the word and meaning is already in
 * the review, that row is decided and keeps its own group and reason.
 */
export async function retireSense(
  adminId: number,
  senseId: number,
  decision: Decision,
  group: unknown,
  why: unknown
): Promise<Decided> {
  if (!Number.isInteger(senseId) || senseId <= 0) throw new WordReviewError(400, 'Say which word and meaning.');
  if (decision !== DECISION_RETIRE_MEANING && decision !== DECISION_RETIRE_WORD) {
    throw new WordReviewError(400, 'Say whether to retire the meaning or the word.');
  }

  const [existing] = await prisma.$queryRawUnsafe<Array<{ id: number }>>(`SELECT id FROM word_decisions WHERE senseid = $1`, senseId);
  if (existing) return decide(adminId, existing.id, decision);

  const groupName = typeof group === 'string' ? group.trim() : '';
  const reason = typeof why === 'string' ? why.trim() : '';
  if (!groupName || groupName.length > 80) throw new WordReviewError(400, 'Give the group to file it under (up to 80 letters).');
  if (!reason || reason.length > 500) throw new WordReviewError(400, 'Give the reason, in a line (up to 500 letters).');

  const [sense] = await sensesById([senseId]);
  if (!sense) throw new WordReviewError(404, 'The dictionary has no such word and meaning.');

  await retirementsUpToDate({ now: true });
  if (isRetiredNow(sense)?.decision === undefined && isRetiredNow(sense)) {
    throw new WordReviewError(409, 'That is already retired, in the built-in list.');
  }

  await prisma.$executeRawUnsafe(
    `INSERT INTO word_decisions (senseid, word, pos, definition, group_name, why, in_bank, source)
     VALUES ($1, $2, $3, $4, $5, $6, '', 'admin')
     ON CONFLICT (senseid) DO NOTHING`,
    senseId, sense.lemma, sense.pos, sense.definition, groupName, reason
  );
  const [made] = await prisma.$queryRawUnsafe<Array<{ id: number }>>(`SELECT id FROM word_decisions WHERE senseid = $1`, senseId);
  return decide(adminId, made.id, decision);
}

// ---------------------------------------------------------------- the word inspector

export interface PoolEntry {
  senseId: number;
  word: string;
  definition: string;
  /** The rule that put it in the pool (distractor_strategies), or what it is to the question */
  rule: string;
  /** Retired since the bank was built: still stored, never drawn */
  retired: boolean;
}

export interface InspectedQuestion {
  id: number;
  type: string;
  band: number;
  on: boolean;
  /** The wrong answers it can draw from */
  pool: PoolEntry[];
  /** The right picks, for the kinds where that is not the word itself */
  answers: PoolEntry[];
  /** How many wrong answers it can still draw; below `needs`, it is skipped when it comes up */
  canDraw: number;
  needs: number;
}

export interface InspectedSense {
  senseId: number;
  word: string;
  pos: string;
  posName: string;
  definition: string;
  /** What retires it, if anything */
  retired: (RetiredBy & { own?: boolean }) | null;
  /** Its row in the review, if it has one */
  review: { id: number; decision: Decision | null; group: string; why: string } | null;
  questions: InspectedQuestion[];
  /** How many other questions have it in their pool of wrong answers */
  wrongAnswerIn: number;
  /** The themed runs that ask it */
  themes: string[];
}

export interface Inspection {
  word: string;
  senses: InspectedSense[];
  groups: string[];
}

interface QuestionRow {
  id: number;
  question_type: string;
  senseid: number;
  difficulty_band: number;
  is_active: boolean;
  distractor_sense_ids: number[];
  distractor_strategies: string[];
  answer_sense_ids: number[] | null;
}

/** Everything the game does with a word: its questions, their pools, its themed runs, whether it is retired and by what. */
export async function inspectWord(raw: unknown): Promise<Inspection> {
  const word = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!word || word.length > 80) throw new WordReviewError(400, 'Give a word to look up.');

  await retirementsUpToDate({ now: true });

  const senses = await prisma.$queryRawUnsafe<Array<SenseRow & { sensenum: number | null }>>(
    `SELECT s.senseid, w.lemma, cw.cased, sy.pos, sy.definition, s.sensenum
       FROM senses s
       JOIN words w ON w.wordid = s.wordid
       JOIN synsets sy ON sy.synsetid = s.synsetid
       LEFT JOIN casedwords cw ON cw.casedwordid = s.casedwordid AND s.casedwordid > 0
      WHERE w.lemma = $1
      ORDER BY sy.pos, s.sensenum, s.senseid`,
    word
  );
  if (senses.length === 0) throw new WordReviewError(404, `The dictionary has no word "${word}".`);
  const senseIds = senses.map(sense => sense.senseid);

  const [questions, reviewRows, usedBy, packs] = await Promise.all([
    prisma.$queryRawUnsafe<QuestionRow[]>(
      `SELECT id, question_type, senseid, difficulty_band::int AS difficulty_band, is_active,
              distractor_sense_ids, distractor_strategies, answer_sense_ids
         FROM wordigo_questions
        WHERE question_type = ANY($1::text[]) AND senseid = ANY($2::int[])
        ORDER BY senseid, question_type, variant`,
      QUESTION_TYPES, senseIds
    ),
    prisma.$queryRawUnsafe<DecisionRow[]>(`SELECT * FROM word_decisions WHERE senseid = ANY($1::int[])`, senseIds).catch(() => [] as DecisionRow[]),
    // Which of these senses other questions keep as a wrong answer (or a right pick)
    prisma.$queryRawUnsafe<Array<{ senseid: number; used: number }>>(
      `SELECT pooled.senseid, count(*)::int AS used
         FROM wordigo_questions q
        CROSS JOIN LATERAL unnest(q.distractor_sense_ids || q.answer_sense_ids) AS pooled(senseid)
        WHERE q.is_active AND pooled.senseid = ANY($1::int[])
        GROUP BY pooled.senseid`,
      senseIds
    ),
    Promise.all(ALL_PACKS.map(async pack => ({ pack, senseIds: new Set(await getPackSenseIds(pack.key).catch(() => [] as number[])) }))),
  ]);

  const pooled = Array.from(new Set(questions.flatMap(question => [...question.distractor_sense_ids, ...(question.answer_sense_ids ?? [])])));
  const pooledSense = new Map((await sensesById(pooled)).map(sense => [sense.senseid, sense]));
  const wordOfDecision = await wordsOfRetiringDecisions().catch(() => new Map<number, string>());

  const entry = (senseId: number, rule: string): PoolEntry => {
    const sense = pooledSense.get(senseId);
    return {
      senseId,
      word: sense ? (sense.cased || sense.lemma) : `sense ${senseId}`,
      definition: sense?.definition ?? '',
      rule,
      retired: isRetiredSense(senseId) || (!!sense && isRetiredNow(sense) !== null),
    };
  };

  return {
    word,
    groups: knownGroups(await prisma.$queryRawUnsafe<Array<{ group_name: string }>>(`SELECT DISTINCT group_name FROM word_decisions`)
      .then(rows => rows.map(row => row.group_name)).catch(() => [])),
    senses: senses.map(sense => {
      const retired = isRetiredNow(sense);
      const review = reviewRows.find(row => row.senseid === sense.senseid);

      return {
        senseId: sense.senseid,
        word: sense.cased || sense.lemma,
        pos: sense.pos,
        posName: posName(sense.pos) ?? sense.pos,
        definition: sense.definition,
        retired: retired
          ? {
              source: retired.decision === undefined ? 'built in' : 'decision',
              kind: 'word' in retired ? 'word' : 'meaning',
              group: retired.group,
              ...(retired.decision !== undefined ? { through: wordOfDecision.get(retired.decision), own: retired.decision === review?.id } : {}),
            }
          : null,
        review: review
          ? { id: review.id, decision: (cleanDecision(review.decision) ?? null) as Decision | null, group: review.group_name, why: review.why }
          : null,
        questions: questions.filter(question => question.senseid === sense.senseid).map(question => {
          const pool = question.distractor_sense_ids.map((senseId, i) => entry(senseId, question.distractor_strategies[i] ?? ''));
          const inPlay = poolInPlay(pool, item => item.senseId, senseId => pool.find(item => item.senseId === senseId)?.retired ?? false);
          // "Which is not a meaning" shows two more true meanings from its pool; the others show three wrong answers
          const needs = question.question_type === QUESTION_TYPE_NOT_MEANING ? TRUE_MEANINGS_SHOWN - 1 : DISTRACTORS_PER_QUESTION;
          return {
            id: question.id,
            type: question.question_type,
            band: question.difficulty_band,
            on: question.is_active,
            pool,
            answers: (question.answer_sense_ids ?? []).map(senseId => entry(senseId, 'right pick')),
            canDraw: question.question_type === QUESTION_TYPE_NOT_MEANING
              ? Math.min(inPlay.length, needs)
              : mostDrawable(inPlay.map(item => item.rule), needs),
            needs,
          };
        }),
        wrongAnswerIn: usedBy.find(row => row.senseid === sense.senseid)?.used ?? 0,
        themes: packs.filter(({ senseIds: inPack }) => inPack.has(sense.senseid)).map(({ pack }) => pack.headword),
      };
    }),
  };
}

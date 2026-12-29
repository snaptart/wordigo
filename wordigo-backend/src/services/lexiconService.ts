/**
 * Lexicon Service
 *
 * A player's personal lexicon: every word they have met in a game, with
 * whether they got it right. For an account it is read from the server's own
 * record of their answers (wordigo_history), so nothing extra is stored; a
 * guest's is kept on their device.
 *
 * Also here: how a player has done at each difficulty band, and the
 * "estimated vocabulary" figure worked out from it (game/vocabulary.ts).
 */

import prisma from '../utils/prisma';
import { CORRECT_RESULT } from '../game/rules';
import { posName } from '../utils/words';
import { BandRecord, VocabularyEstimate, estimateVocabulary, vocabularyShareText } from '../game/vocabulary';
import { appUrl } from '../config/features';

export type LexiconFilter = 'all' | 'missed' | 'known';

export function isLexiconFilter(value: unknown): value is LexiconFilter {
  return value === 'all' || value === 'missed' || value === 'known';
}

export interface LexiconWord {
  senseId: number;
  word: string;
  posName?: string;
  definition: string;
  band: number | null;
  /** Times the word has come up, and times it was answered right */
  seen: number;
  right: number;
  /** Whether the last answer was right: a word is "known" when it was */
  lastRight: boolean;
  lastSeen: string;
}

export interface LexiconPage {
  words: LexiconWord[];
  /** Counts over the whole lexicon, whatever the filter */
  summary: { met: number; known: number; missed: number };
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

interface WordRow {
  senseid: number;
  seen: bigint;
  right_count: bigint;
  last_result: number | null;
  last_seen: Date;
  band: number | null;
  word: string;
  definition: string;
  pos: string;
}

/**
 * The words an account has met, one row per word (in the meaning it was
 * asked about), with its latest result. `met` is the common table the
 * queries below share.
 */
const MET = `
  WITH answers AS (
    SELECT COALESCE(h.prompt_senseid, h.senseid) AS senseid,
           h."wordigo_history_ID" AS id,
           h.wordigo_result AS result
      FROM wordigo_history h
     WHERE h."user_ID" = $1 AND h.senseid_selected IS NOT NULL AND h.wordigo_result IS NOT NULL
  ), met AS (
    SELECT senseid,
           count(*) AS seen,
           count(*) FILTER (WHERE result = ${CORRECT_RESULT}) AS right_count,
           max(id) AS last_id
      FROM answers
     GROUP BY senseid
  )`;

const FILTER_SQL: Record<LexiconFilter, string> = {
  all: 'TRUE',
  missed: `last.wordigo_result <> ${CORRECT_RESULT}`,
  known: `last.wordigo_result = ${CORRECT_RESULT}`,
};

/** A page of an account's lexicon, most recently met first. */
export async function getLexicon(
  userId: number,
  options: { page?: number; limit?: number; filter?: LexiconFilter } = {}
): Promise<LexiconPage> {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(100, Math.max(1, options.limit ?? 30));
  const filter = options.filter ?? 'all';

  const [rows, counts] = await Promise.all([
    prisma.$queryRawUnsafe<WordRow[]>(
      `${MET}
       SELECT met.senseid, met.seen, met.right_count,
              last.wordigo_result AS last_result,
              COALESCE(last.answered_at, last.create_ts) AS last_seen,
              last.band,
              COALESCE(cw.cased, w.lemma) AS word, sy.definition, sy.pos
         FROM met
         JOIN wordigo_history last ON last."wordigo_history_ID" = met.last_id
         JOIN senses s ON s.senseid = met.senseid
         JOIN words w ON w.wordid = s.wordid
         JOIN synsets sy ON sy.synsetid = s.synsetid
         LEFT JOIN casedwords cw ON cw.casedwordid = s.casedwordid AND s.casedwordid > 0
        WHERE ${FILTER_SQL[filter]}
        ORDER BY met.last_id DESC
        LIMIT $2 OFFSET $3`,
      userId, limit, (page - 1) * limit
    ),
    prisma.$queryRawUnsafe<Array<{ met: bigint; known: bigint }>>(
      `${MET}
       SELECT count(*) AS met,
              count(*) FILTER (WHERE last.wordigo_result = ${CORRECT_RESULT}) AS known
         FROM met
         JOIN wordigo_history last ON last."wordigo_history_ID" = met.last_id`,
      userId
    ),
  ]);

  const met = Number(counts[0]?.met ?? 0);
  const known = Number(counts[0]?.known ?? 0);
  const total = filter === 'all' ? met : filter === 'known' ? known : met - known;

  return {
    words: rows.map(row => ({
      senseId: row.senseid,
      word: row.word,
      posName: posName(row.pos),
      definition: row.definition,
      band: row.band,
      seen: Number(row.seen),
      right: Number(row.right_count),
      lastRight: row.last_result === CORRECT_RESULT,
      lastSeen: row.last_seen.toISOString(),
    })),
    summary: { met, known, missed: met - known },
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

/**
 * What an account's lexicon says of some words: 'known' if its last answer to
 * the word was right, 'missed' if it was wrong. A word it has not met is not
 * in the map. This is the lexicon page's own reckoning (the `met` table
 * above), asked about particular words: it is how a themed run knows which
 * of its words a player has had, with nothing stored for the run itself.
 */
export async function getWordStatuses(userId: number, senseIds: number[]): Promise<Map<number, 'known' | 'missed'>> {
  if (senseIds.length === 0) return new Map();

  const rows = await prisma.$queryRawUnsafe<Array<{ senseid: number; last_result: number | null }>>(
    `${MET}
     SELECT met.senseid, last.wordigo_result AS last_result
       FROM met
       JOIN wordigo_history last ON last."wordigo_history_ID" = met.last_id
      WHERE met.senseid = ANY($2::int[])`,
    userId, senseIds
  );

  return new Map(rows.map(row => [row.senseid, row.last_result === CORRECT_RESULT ? 'known' as const : 'missed' as const]));
}

/** How an account has done at each band: answers given, and how many right. Divulged words are left out. */
export async function getBandRecords(userId: number): Promise<BandRecord[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{ band: number; answered: bigint; right_count: bigint }>>(
    `SELECT h.band, count(*) AS answered, count(*) FILTER (WHERE h.wordigo_result = ${CORRECT_RESULT}) AS right_count
       FROM wordigo_history h
      WHERE h."user_ID" = $1 AND h.senseid_selected IS NOT NULL AND h.wordigo_result IS NOT NULL
        AND h.band IS NOT NULL AND h.divulged = false
      GROUP BY h.band`,
    userId
  );

  return rows.map(row => ({ band: row.band, answered: Number(row.answered), right: Number(row.right_count) }));
}

const BAND_SIZES_FOR_MS = 60 * 60 * 1000;
let bandSizes: { at: number; sizes: number[] } | null = null;

/** How many words the game has at each band (index 0 is band 1): the classic questions in the bank. */
export async function getWordsByBand(): Promise<number[]> {
  if (bandSizes && Date.now() - bandSizes.at < BAND_SIZES_FOR_MS) return bandSizes.sizes;

  const rows = await prisma.$queryRawUnsafe<Array<{ band: number; words: bigint }>>(
    `SELECT difficulty_band AS band, count(*) AS words
       FROM wordigo_questions
      WHERE question_type = 'definition' AND is_active
      GROUP BY difficulty_band`
  );

  const sizes = [1, 2, 3, 4, 5].map(band => Number(rows.find(row => row.band === band)?.words ?? 0));
  bandSizes = { at: Date.now(), sizes };
  return sizes;
}

/** A band record as a guest's device sends it. Anything malformed is dropped. */
export function cleanBandRecords(raw: unknown): BandRecord[] {
  if (!Array.isArray(raw)) return [];

  const records: BandRecord[] = [];
  for (const item of raw.slice(0, 5)) {
    const band = Number(item?.band);
    const answered = Number(item?.answered);
    const right = Number(item?.right);
    if (!Number.isInteger(band) || band < 1 || band > 5) continue;
    if (!Number.isInteger(answered) || answered < 0 || answered > 1_000_000) continue;
    if (!Number.isInteger(right) || right < 0 || right > answered) continue;
    if (!records.some(record => record.band === band)) records.push({ band, answered, right });
  }
  return records;
}

export interface VocabularyReport extends VocabularyEstimate {
  /** A line to share, once there is a figure */
  shareText?: string;
}

/**
 * The estimated vocabulary for an account (from the server's record) or for
 * a guest (from the counts their device keeps).
 */
export async function getVocabularyReport(userId: number | undefined, deviceRecords: unknown): Promise<VocabularyReport> {
  const [records, wordsByBand] = await Promise.all([
    userId ? getBandRecords(userId) : Promise.resolve(cleanBandRecords(deviceRecords)),
    getWordsByBand(),
  ]);

  const estimate = estimateVocabulary(records, wordsByBand);
  return {
    ...estimate,
    shareText: estimate.ready ? vocabularyShareText(estimate, appUrl()) : undefined,
  };
}

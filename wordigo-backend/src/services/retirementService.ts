/**
 * Retirement Service
 *
 * Brings the decisions made in the admin (the word_decisions table) to the
 * one place that says whether a word is retired, questionBank/retiredWords.ts.
 *
 * HOW A DECISION REACHES THE GAME, WITHOUT A REBUILD
 *
 *   It is not asked.            The word's questions are switched off
 *                               (wordigo_questions.is_active), which every way
 *                               of drawing a question already honours. Done at
 *                               the moment of the decision (wordReviewService).
 *   It is not a wrong answer.   The stored pools still hold it, so it is taken
 *                               out when a question is drawn (questionBank/draw.ts,
 *                               used by questionBankService and dailyService).
 *   It is not in the reveal,    These already ask retiredWords.ts, which now
 *   nor in the live fallback.   knows the decisions.
 *   It is not in a themed run.  packService leaves it out, and forgets what it
 *                               had worked out when the decisions change.
 *
 * For all but the first, the server needs to know the decisions. It reads
 * them here and remembers them for a minute, so the table is not read for
 * every question. A decision therefore reaches every running copy of the
 * server within a minute; the copy that took the decision knows at once.
 *
 * The table comes from migrations/add_word_decisions.sql. Until that has been
 * run there are no decisions, and the built-in list stands alone.
 */

import prisma from '../utils/prisma';
import { RetiredMeaning, RetiredWord, RetirementDecisions, useRetirementDecisions } from '../questionBank/retiredWords';

/** How long the decisions are remembered before the table is read again. */
export const REMEMBER_DECISIONS_MS = 60_000;

export const DECISION_KEEP = 'keep';
export const DECISION_RETIRE_MEANING = 'retire_meaning';
export const DECISION_RETIRE_WORD = 'retire_word';

/** What can be decided about a word in one meaning. Not decided is null. */
export const DECISIONS = [DECISION_KEEP, DECISION_RETIRE_MEANING, DECISION_RETIRE_WORD] as const;
export type Decision = typeof DECISIONS[number];

/** A row of word_decisions that retires something. */
export interface RetiringRow {
  id: number;
  word: string;
  pos: string;
  definition: string;
  decision: string;
  group_name: string;
  why: string;
  retired_sense_ids: number[];
}

/** Turn the rows that retire something into what retiredWords.ts takes. Pure. */
export function decisionsFromRows(rows: RetiringRow[]): RetirementDecisions {
  const words: RetiredWord[] = [];
  const meanings: RetiredMeaning[] = [];
  const senseIds = new Set<number>();

  for (const row of rows) {
    if (row.decision === DECISION_RETIRE_WORD) {
      words.push({ word: row.word.toLowerCase(), group: row.group_name, reason: row.why, decision: row.id });
    } else if (row.decision === DECISION_RETIRE_MEANING) {
      const pos = (row.pos === 's' ? 'a' : row.pos) as RetiredMeaning['pos'];
      meanings.push({ definition: row.definition, pos, group: row.group_name, reason: row.why, words: [row.word], decision: row.id });
    } else {
      continue;
    }
    for (const senseId of row.retired_sense_ids ?? []) senseIds.add(senseId);
  }

  const stamp = rows
    .filter(row => row.decision === DECISION_RETIRE_WORD || row.decision === DECISION_RETIRE_MEANING)
    .map(row => `${row.id}:${row.decision}`)
    .sort()
    .join(',');

  return { words, meanings, senseIds: Array.from(senseIds), stamp };
}

let readAt = 0;
let reading: Promise<void> | null = null;

async function read(): Promise<void> {
  try {
    const rows = await prisma.$queryRawUnsafe<RetiringRow[]>(
      `SELECT id, word, pos, definition, decision, group_name, why, retired_sense_ids
         FROM word_decisions
        WHERE decision IN ('${DECISION_RETIRE_WORD}', '${DECISION_RETIRE_MEANING}')`
    );
    useRetirementDecisions(decisionsFromRows(rows));
  } catch {
    // No table yet (or the database cannot be reached): the built-in list
    // stands alone, as it did before there were decisions
    useRetirementDecisions();
  } finally {
    readAt = Date.now();
  }
}

/**
 * Make sure the decisions in force are no more than a minute old. Cheap when
 * they are: nothing is read. Never fails.
 *
 * Called before anything that is about to ask whether a word is retired on a
 * player's behalf. `now: true` reads them whatever their age (a decision has
 * just been made; a script is about to rebuild or check the bank).
 */
export async function retirementsUpToDate(options: { now?: boolean } = {}): Promise<void> {
  if (!options.now && Date.now() - readAt < REMEMBER_DECISIONS_MS) return;

  // A read already under way may have begun before the change that prompted
  // this call: let it finish, then read again
  if (options.now && reading) await reading;

  if (!reading) {
    reading = read().finally(() => {
      reading = null;
    });
  }
  await reading;
}

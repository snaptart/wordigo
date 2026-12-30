/**
 * Admin endpoints: the word review and the word inspector.
 *
 * Reading needs the viewer level; deciding needs the editor level. Every
 * decision is written to the record of changes, one entry for each row.
 */

import { adminRead, adminWrite, AdminError } from '../router';
import {
  MOST_AT_ONCE,
  WordReviewError,
  changeOf,
  cleanDecision,
  decide,
  inspectWord,
  listReview,
  retireSense,
} from '../../services/wordReviewService';
import type { Decision } from '../../services/retirementService';

/** Run something from the review service, turning what it refuses into the endpoint's own refusal. */
async function reviewing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof WordReviewError) throw new AdminError(error.status, error.message);
    throw error;
  }
}

function decisionFrom(body: unknown): Decision | null {
  const decision = cleanDecision((body as { decision?: unknown } | undefined)?.decision);
  if (decision === undefined) {
    throw new AdminError(400, 'Say what was decided: keep, retire_meaning, retire_word, or null for undecided.');
  }
  return decision;
}

adminRead('/words/review', 'viewer', 'Every word put up for a decision, with what was decided and what the game does with it now', () =>
  reviewing(() => listReview()));

adminRead('/words/lookup', 'viewer', 'What the game does with a word: its questions, their pools, its themed runs, whether it is retired: ?word=', req =>
  reviewing(() => inspectWord(req.query.word)));

adminWrite('POST', '/words/decisions/:id', 'editor', 'Decide one row of the review: { decision }', async (req, record) => {
  const decision = decisionFrom(req.body);
  const decided = await reviewing(() => decide(req.admin.userId, Number(req.params.id), decision));

  if (decided.changed) await record(changeOf(decided));
  else record.nothingChanged();
  return decided;
});

adminWrite('POST', '/words/decisions', 'editor', `Decide several rows at once, up to ${MOST_AT_ONCE}: { ids, decision }`, async (req, record) => {
  const decision = decisionFrom(req.body);
  const ids: unknown = req.body?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every(id => Number.isInteger(id) && id > 0)) {
    throw new AdminError(400, 'Say which rows: ids, a list of row numbers.');
  }
  if (ids.length > MOST_AT_ONCE) {
    throw new AdminError(400, `At most ${MOST_AT_ONCE} rows in one request.`);
  }

  const decided = [];
  for (const id of Array.from(new Set(ids as number[]))) {
    const one = await reviewing(() => decide(req.admin.userId, id, decision));
    if (one.changed) await record(changeOf(one));
    decided.push(one);
  }
  if (!decided.some(one => one.changed)) record.nothingChanged();

  return { decided, changed: decided.filter(one => one.changed).length };
});

adminWrite('POST', '/words/retire', 'editor', 'Retire a word that was never in the review: { senseId, decision, group, why }', async (req, record) => {
  const decision = decisionFrom(req.body);
  if (decision !== 'retire_meaning' && decision !== 'retire_word') {
    throw new AdminError(400, 'Say whether to retire the meaning (retire_meaning) or the word (retire_word).');
  }

  const decided = await reviewing(() => retireSense(req.admin.userId, Number(req.body?.senseId), decision, req.body?.group, req.body?.why));

  if (decided.changed) await record(changeOf(decided));
  else record.nothingChanged();
  return decided;
});

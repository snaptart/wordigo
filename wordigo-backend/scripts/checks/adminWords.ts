/**
 * The word-review part of `npm run check:admin` (see adminRules.ts, which
 * runs it).
 *
 * It retires words through the admin, as an editor would, and proves each
 * thing a retirement is meant to do in the running game:
 *
 *   1. the word is not asked, in any kind of question;
 *   2. its definition is not offered as a wrong answer for another word;
 *   3. it is not listed as a synonym in the reveal, and the live fallback
 *      will not show it;
 *   4. a themed run does not ask it;
 *   5. a daily challenge chosen afterwards does not hold it, and one already
 *      chosen is left as it was.
 *
 * Then it undoes each decision and proves the word is back. Every decision
 * it makes is undone before it finishes, and the rows it added are removed.
 *
 * What is asked "in the running game" is asked of the API over HTTP. What
 * needs a look inside (which wrong answers a question drew) is asked of the
 * same code in this process, after reading the decisions afresh, against the
 * same database.
 */

import { prisma, section, check, note } from './support';
import { getBankQuestions } from '../../src/services/questionBankService';
import { loadOptionDetails } from '../../src/services/optionDetailService';
import { isFitToShow } from '../../src/services/liveQuestionService';
import { getPackSenseIds } from '../../src/services/packService';
import { getOrCreateChallenge } from '../../src/services/dailyService';
import { retirementsUpToDate } from '../../src/services/retirementService';
import { isRetired } from '../../src/questionBank/retiredWords';
import { RETIRED_WORDS } from '../../src/questionBank/retiredWords';
import { MOST_AT_ONCE } from '../../src/services/wordReviewService';
import { countChanges } from '../../src/services/adminService';
import { ALL_PACKS } from '../../src/packs';
import { QUESTION_TYPES } from '../../src/questionBank/questionTypes';

interface Reply {
  status: number;
  json: any;
  text: string;
}

export interface WordCheckContext {
  base: string;
  call: (method: string, path: string, token?: string, body?: unknown) => Promise<Reply>;
  tokens: { owner: string; editor: string; viewer: string; ordinary: string };
}

const MADE_BY_CHECK = 'made by check:admin';
/** A day nobody will play: the check chooses its challenge, and removes it again */
const FAR_DAY = '2031-03-03';

interface Sense {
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

const senseOf = async (senseId: number): Promise<Sense> =>
  (await prisma.$queryRawUnsafe<Sense[]>(`${SENSE_SELECT} WHERE s.senseid = $1`, senseId))[0];

const questionsOn = async (senseIds: number[]): Promise<number> =>
  (await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM wordigo_questions WHERE question_type = ANY($1::text[]) AND senseid = ANY($2::int[]) AND is_active`,
    QUESTION_TYPES, senseIds
  ))[0].n;

const questionsOf = async (senseIds: number[]): Promise<number> =>
  (await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM wordigo_questions WHERE question_type = ANY($1::text[]) AND senseid = ANY($2::int[])`,
    QUESTION_TYPES, senseIds
  ))[0].n;

const coveredBy = async (rowId: number): Promise<number[]> =>
  (await prisma.$queryRawUnsafe<Array<{ retired_sense_ids: number[] }>>(`SELECT retired_sense_ids FROM word_decisions WHERE id = $1`, rowId))[0]?.retired_sense_ids ?? [];

/** Draw a question many times, in this process, and count how often each sense is one of its wrong answers. */
async function drawnFor(questionSenseId: number, times: number): Promise<Map<number, number>> {
  await retirementsUpToDate({ now: true });
  const seen = new Map<number, number>();
  for (let i = 0; i < times; i++) {
    const [question] = await getBankQuestions({ count: 1, onlySenseIds: [questionSenseId] });
    for (const wrong of question?.wrongWords ?? []) seen.set(wrong.senseid, (seen.get(wrong.senseid) ?? 0) + 1);
  }
  return seen;
}

export async function checkWordReview({ base, call, tokens }: WordCheckContext): Promise<void> {
  const decide = (rowId: number, decision: string | null, token = tokens.editor) =>
    call('POST', `/admin/words/decisions/${rowId}`, token, { decision });
  const retire = (senseId: number, decision: string, token = tokens.editor) =>
    call('POST', '/admin/words/retire', token, { senseId, decision, group: 'check', why: MADE_BY_CHECK });

  /** Rows this check has decided, to be put back whatever happens */
  const touched = new Set<number>();
  const decided = async (reply: Reply): Promise<Reply> => {
    if (reply.json?.data?.row?.id) touched.add(reply.json.data.row.id);
    return reply;
  };

  try {
    // ------------------------------------------------------------ the list

    section('Word review: the list');
    const [{ n: inTable }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM word_decisions`);
    if (inTable === 0) {
      check('the review file has been loaded into this database (npm run review:import -- --apply)', false);
      return;
    }

    const review = await call('GET', '/admin/words/review', tokens.viewer);
    const rows: any[] = review.json.data?.rows ?? [];
    check('a viewer can read the review, and it has every row of the table', review.status === 200 && rows.length === inTable, { rows: rows.length, inTable });
    check('every row says what it is, why it was flagged and whether the game asks it',
      rows.every(row => row.word && row.posName && row.definition && row.group && typeof row.questionsOn === 'number' && typeof row.retired === 'boolean'));
    const undecidedAtStart = rows.filter(row => row.decision === null).length;
    note(`${rows.length} rows: ${undecidedAtStart} undecided, ${rows.filter(row => row.decision === 'keep').length} kept, ${rows.filter(row => (row.decision ?? '').startsWith('retire')).length} retired`);

    const overview = (await call('GET', '/admin/overview', tokens.viewer)).json.data;
    check('the overview gives the number waiting on a decision', overview?.review?.waiting === undecidedAtStart && overview.review.total === rows.length, overview?.review);

    // ------------------------------------------------------------ choosing what to retire

    // A row of the review whose word is asked, and whose meaning another question keeps as a wrong answer
    const candidates = await prisma.$queryRawUnsafe<Array<{ id: number; senseid: number; holder: number }>>(
      `SELECT d.id, d.senseid, holder.senseid AS holder
         FROM word_decisions d
         JOIN wordigo_questions own ON own.senseid = d.senseid AND own.question_type = 'definition' AND own.is_active
         JOIN LATERAL (
           SELECT q.senseid FROM wordigo_questions q
            WHERE q.question_type = 'definition' AND q.is_active AND q.distractor_sense_ids @> ARRAY[d.senseid]
            LIMIT 3
         ) holder ON true
        WHERE d.decision IS NULL AND d.source = 'review file'
        ORDER BY d.id
        LIMIT 60`
    );

    // ...and where that wrong answer is really drawn (a low tier is only reached when the closer ones run out)
    let subject: { id: number; senseid: number; holder: number } | undefined;
    for (const candidate of candidates) {
      const seen = await drawnFor(candidate.holder, 12);
      if ((seen.get(candidate.senseid) ?? 0) >= 2) {
        subject = candidate;
        break;
      }
    }
    if (!subject) {
      check('there is an undecided word that is asked and is drawn as another word\'s wrong answer, to test with', false, { candidates: candidates.length });
      return;
    }

    const sense = await senseOf(subject.senseid);
    const holder = await senseOf(subject.holder);
    note(`testing with "${sense.lemma}" (${sense.pos}), which "${holder.lemma}" keeps as a wrong answer`);

    // ------------------------------------------------------------ who may decide

    section('Word review: who may decide');
    const changesAtStart = await countChanges();
    let reply = await decide(subject.id, 'retire_word', tokens.viewer);
    check('a viewer is refused (403), and nothing changes', reply.status === 403 && (await questionsOn([subject.senseid])) > 0, reply);
    reply = await decide(subject.id, 'retire_word', tokens.ordinary);
    check('an ordinary account is told there is no such address', reply.status === 404, reply);
    reply = await decide(subject.id, 'banish');
    check('a decision that is not one of the three is refused (400)', reply.status === 400, reply);
    reply = await decide(99999999, 'keep');
    check('a row that does not exist is refused (404)', reply.status === 404, reply);
    reply = await call('POST', '/admin/words/decisions', tokens.editor, { ids: Array.from({ length: MOST_AT_ONCE + 1 }, (_, i) => i + 1), decision: 'keep' });
    check(`more than ${MOST_AT_ONCE} rows at once is refused (400)`, reply.status === 400, reply);
    check('none of that was recorded as a change', (await countChanges()) === changesAtStart);

    // ------------------------------------------------------------ before

    const today = await call('GET', '/daily', undefined);
    const todayStored = async () => JSON.stringify(await prisma.$queryRawUnsafe(
      `SELECT sense_ids, questions FROM daily_challenges WHERE date = (now() AT TIME ZONE 'UTC')::date`));
    const todayBefore = await todayStored();

    const drawnBefore = await drawnFor(subject.holder, 30);
    const questionsBefore = await questionsOn([subject.senseid]);
    const [revealBefore] = await loadOptionDetails(subject.holder, [subject.holder]);

    // ------------------------------------------------------------ retire

    section('Word review: retiring a word');
    reply = await decided(await decide(subject.id, 'retire_word'));
    check('an editor can retire the word', reply.status === 200 && reply.json.data?.changed === true && reply.json.data.row.retired === true, reply);
    check('the reply says how many senses it covers and how many questions it switched off',
      reply.json.data?.sensesCovered >= 1 && reply.json.data?.questionsOff >= questionsBefore, reply.json.data);
    check('it is recorded as one change', (await countChanges()) === changesAtStart + 1);

    const latest = (await call('GET', '/admin/changes?limit=1', tokens.viewer)).json.data?.changes?.[0];
    check('the record says which admin, what, and the decision before and after',
      latest?.action === 'word.decide' && latest.target.startsWith(sense.lemma) && latest.before?.decision === 'undecided' && latest.after?.decision === 'retire_word' && !!latest.admin, latest);

    const covered = await coveredBy(subject.id);

    // 1. Not asked
    check('1. none of its questions, of any kind, is still on', (await questionsOn(covered)) === 0, { stillOn: await questionsOn(covered) });
    const asRetired = await call('POST', '/game/start', undefined, { mode: 'review', sessionId: `session_adminwords_${Date.now()}`, senseIds: covered.slice(0, 200) });
    const askedWords = (asRetired.json.data?.words ?? []).map((word: any) => word.word);
    check('1. a game asked for exactly those words is given none of them', asRetired.status !== 200 || askedWords.length === 0, { status: asRetired.status, askedWords });

    // 2. Not a wrong answer
    const drawnAfter = await drawnFor(subject.holder, 40);
    check(`2. "${holder.lemma}" drew it as a wrong answer before (${drawnBefore.get(subject.senseid) ?? 0} of 30 draws) and never after (40 draws)`,
      (drawnBefore.get(subject.senseid) ?? 0) > 0 && !drawnAfter.has(subject.senseid), { before: drawnBefore.get(subject.senseid), after: drawnAfter.get(subject.senseid) });
    check('2. and still draws three wrong answers', Array.from(drawnAfter.values()).reduce((sum, n) => sum + n, 0) === 40 * 3);

    let shown = 0;
    let games = 0;
    for (let i = 0; i < 10; i++) {
      const game = await call('POST', '/game/start', undefined, { mode: 'review', sessionId: `session_adminwords_${Date.now()}_${i}`, senseIds: [subject.holder] });
      for (const word of game.json.data?.words ?? []) {
        games++;
        if ((word.definitions ?? []).includes(sense.definition)) shown++;
      }
    }
    check(`2. over HTTP: "${holder.lemma}" was asked ${games} times and its definition was never among the options`, games > 0 && shown === 0, { games, shown });

    // 3. The reveal and the live fallback
    await retirementsUpToDate({ now: true });
    const [revealAfter] = await loadOptionDetails(subject.holder, [subject.holder]);
    const entryMates = await prisma.$queryRawUnsafe<Array<{ senseid: number }>>(
      `SELECT q.senseid FROM senses mine
         JOIN senses mate ON mate.synsetid = mine.synsetid AND mate.senseid <> mine.senseid
         JOIN wordigo_questions q ON q.senseid = mate.senseid AND q.question_type = 'definition' AND q.is_active
        WHERE mine.senseid = $1 LIMIT 1`, subject.senseid);
    if (entryMates.length > 0) {
      const [mateReveal] = await loadOptionDetails(entryMates[0].senseid, [entryMates[0].senseid]);
      check('3. the reveal of a word with the same meaning does not list it as a synonym', !(mateReveal?.synonyms ?? []).includes(sense.lemma), mateReveal?.synonyms);
    } else {
      check('3. the reveal lists no retired word as a synonym', !(revealAfter?.synonyms ?? []).some(word => isRetired({ lemma: word, cased: word })), revealAfter?.synonyms);
      note(`(no other word with the same meaning is asked; the reveal of "${holder.lemma}" was read instead; before: ${JSON.stringify(revealBefore?.synonyms ?? [])})`);
    }
    check('3. the live fallback will not show it', !isFitToShow({ lemma: sense.lemma, cased: sense.cased, pos: sense.pos, definition: sense.definition }));

    // 5. Today's daily challenge
    check('5. today\'s daily challenge, already chosen, is left as it was', today.status === 200 && (await todayStored()) === todayBefore);

    // ------------------------------------------------------------ the same decision again, and undoing

    section('Word review: undoing');
    reply = await decide(subject.id, 'retire_word');
    check('making the same decision again changes nothing and records nothing',
      reply.status === 200 && reply.json.data?.changed === false && (await countChanges()) === changesAtStart + 1, reply.json.data);

    reply = await decide(subject.id, 'keep');
    check('changing it to "keep" brings the word back at once: its questions are on again',
      reply.status === 200 && (await questionsOn([subject.senseid])) === questionsBefore && reply.json.data.row.retired === false, { on: await questionsOn([subject.senseid]), before: questionsBefore });
    const drawnBack = await drawnFor(subject.holder, 40);
    check(`and "${holder.lemma}" draws it as a wrong answer again (${drawnBack.get(subject.senseid) ?? 0} of 40)`, (drawnBack.get(subject.senseid) ?? 0) > 0);
    check('the live fallback may show it again', isFitToShow({ lemma: sense.lemma, cased: sense.cased, pos: sense.pos, definition: sense.definition }));

    // ------------------------------------------------------------ a meaning

    section('Word review: retiring a meaning');
    reply = await decided(await decide(subject.id, 'retire_meaning'));
    const meaningCovered = await coveredBy(subject.id);
    const sharers = await prisma.$queryRawUnsafe<Sense[]>(`${SENSE_SELECT} WHERE s.senseid = ANY($1::int[])`, meaningCovered);
    check('retiring the meaning covers every word that carries it',
      reply.status === 200 && meaningCovered.includes(subject.senseid) && sharers.every(other => other.definition.trim().toLowerCase() === sense.definition.trim().toLowerCase()),
      sharers.map(other => other.lemma));
    note(`the meaning is carried by: ${sharers.map(other => other.lemma).join(', ')}`);
    check('none of their questions is on', (await questionsOn(meaningCovered)) === 0);

    const otherSenses = await prisma.$queryRawUnsafe<Sense[]>(
      `${SENSE_SELECT} WHERE w.lemma = $1 AND s.senseid <> ALL($2::int[])`, sense.lemma, meaningCovered);
    const otherQuestions = await questionsOf(otherSenses.map(other => other.senseid));
    if (otherQuestions > 0) {
      check(`the word's other meanings stay in the game (${otherQuestions} questions)`, (await questionsOn(otherSenses.map(other => other.senseid))) === otherQuestions);
    } else {
      note('the word has no question under another meaning, so there is nothing to show staying');
    }

    const afterMeaning = (await call('GET', '/admin/words/review', tokens.viewer)).json.data.rows as any[];
    const siblings = afterMeaning.filter(row => meaningCovered.includes(row.senseId) && row.id !== subject!.id);
    check('another row with the same meaning shows as retired, through this one', siblings.every(row => row.retired && row.retiredBy?.source === 'decision' && row.retiredBy.through === sense.lemma),
      siblings.map(row => ({ word: row.word, retired: row.retired, retiredBy: row.retiredBy })));
    if (siblings.length === 0) note('(the review has no other row with this meaning)');

    reply = await decide(subject.id, null);
    check('put back to undecided, everything it covered is on again',
      reply.status === 200 && reply.json.data.row.decision === null && (await questionsOn(meaningCovered)) === (await questionsOf(meaningCovered)));

    // ------------------------------------------------------------ several at once

    section('Word review: several at once');
    const three = rows.filter(row => row.decision === null && row.id !== subject!.id).slice(0, 3).map(row => row.id as number);
    three.forEach(id => touched.add(id));
    const beforeBulk = await countChanges();
    reply = await call('POST', '/admin/words/decisions', tokens.editor, { ids: three, decision: 'keep' });
    check('three rows are kept in one request, and each is recorded', reply.status === 200 && reply.json.data?.changed === 3 && (await countChanges()) === beforeBulk + 3, reply.json.data?.changed);
    reply = await call('POST', '/admin/words/decisions', tokens.editor, { ids: three, decision: null });
    check('and put back in one request', reply.status === 200 && reply.json.data?.changed === 3);

    // ------------------------------------------------------------ the word inspector, and a themed run

    section('Word inspector');
    const lookup = await call('GET', `/admin/words/lookup?word=${encodeURIComponent(sense.lemma)}`, tokens.viewer);
    const inspected = (lookup.json.data?.senses ?? []).find((item: any) => item.senseId === subject!.senseid);
    check('a viewer can look a word up: its questions, their pools with the rule behind each wrong answer, and where it is a wrong answer itself',
      lookup.status === 200 && inspected?.questions?.length > 0
      && inspected.questions.every((question: any) => question.pool.every((entry: any) => entry.word && entry.rule) && typeof question.canDraw === 'number')
      && inspected.wrongAnswerIn > 0, inspected && { questions: inspected.questions.length, wrongAnswerIn: inspected.wrongAnswerIn });
    check('it shows the word\'s row in the review', inspected?.review?.id === subject.id, inspected?.review);
    reply = await call('GET', '/admin/words/lookup?word=qqzzxxnotaword', tokens.viewer);
    check('a word the dictionary does not have is a plain 404', reply.status === 404 && /no word/.test(reply.json.error ?? ''), reply);

    const builtIn = await prisma.$queryRawUnsafe<Sense[]>(`${SENSE_SELECT} WHERE w.lemma = $1 LIMIT 1`, RETIRED_WORDS[0].word);
    const builtInLookup = await call('GET', `/admin/words/lookup?word=${encodeURIComponent(RETIRED_WORDS[0].word)}`, tokens.viewer);
    check(`a word retired in the code ("${RETIRED_WORDS[0].word}") shows as retired, built in`,
      (builtInLookup.json.data?.senses ?? []).every((item: any) => item.retired?.source === 'built in'), builtInLookup.json.data?.senses?.map((item: any) => item.retired));
    reply = await retire(builtIn[0].senseid, 'retire_word');
    check('and cannot be decided from the admin (409)', reply.status === 409, reply);
    reply = await call('POST', '/admin/words/retire', tokens.editor, { senseId: subject.senseid, decision: 'retire_word' });
    check('retiring a word that is already in the review decides its row', (await decided(reply)).status === 200 && reply.json.data?.row?.id === subject.id, reply.json.data?.row?.id);
    await decide(subject.id, null);

    // 4. A themed run
    let themeWord: { key: string; headword: string; senseId: number } | undefined;
    for (const pack of ALL_PACKS) {
      const senseIds = await getPackSenseIds(pack.key);
      const notInReview = await prisma.$queryRawUnsafe<Array<{ senseid: number }>>(
        `SELECT q.senseid FROM wordigo_questions q
          WHERE q.question_type = 'definition' AND q.senseid = ANY($1::int[])
            AND NOT EXISTS (SELECT 1 FROM word_decisions d WHERE d.senseid = q.senseid)
          ORDER BY q.senseid LIMIT 1`, senseIds);
      if (notInReview.length > 0) {
        themeWord = { key: pack.key, headword: pack.headword, senseId: notInReview[0].senseid };
        break;
      }
    }

    if (!themeWord) {
      check('there is a themed run with a word to test with', false);
    } else {
      const themeSense = await senseOf(themeWord.senseId);
      const sizeBefore = (await getPackSenseIds(themeWord.key)).length;
      const missing = await call('POST', '/admin/words/retire', tokens.editor, { senseId: themeWord.senseId, decision: 'retire_meaning' });
      check('retiring a word that was never in the review needs a group and a reason (400)', missing.status === 400, missing);

      const changesBefore = await countChanges();
      reply = await decided(await retire(themeWord.senseId, 'retire_meaning'));
      check(`from the inspector, an editor retires "${themeSense.lemma}", a word of the themed run "${themeWord.headword}"`,
        reply.status === 200 && reply.json.data?.row?.source === 'admin' && (await countChanges()) === changesBefore + 1, reply);
      const themeCovered = await coveredBy(reply.json.data.row.id);

      await retirementsUpToDate({ now: true });
      const after = await getPackSenseIds(themeWord.key);
      check(`4. the themed run no longer asks it (${sizeBefore} words before, ${after.length} now)`,
        !after.some(senseId => themeCovered.includes(senseId)) && after.length < sizeBefore, { sizeBefore, after: after.length });
      const themeLookup = await call('GET', `/admin/words/lookup?word=${encodeURIComponent(themeSense.lemma)}`, tokens.viewer);
      const themeInspected = (themeLookup.json.data?.senses ?? []).find((item: any) => item.senseId === themeWord!.senseId);
      check('4. and the running server agrees: the inspector lists no themed run for it', themeInspected?.themes?.length === 0 && themeInspected?.retired?.own === true, themeInspected && { themes: themeInspected.themes, retired: themeInspected.retired });

      const packs = await call('GET', '/packs', undefined);
      const listed = (packs.json.data?.packs ?? []).find((pack: any) => pack.key === themeWord!.key);
      check('4. the themes page counts the theme without it, and does not send the word to a guest\'s device',
        packs.status === 200 && listed?.words === after.length && !listed.senseIds.some((senseId: number) => themeCovered.includes(senseId)),
        listed && { words: listed.words });

      reply = await decide(reply.json.data.row.id, null);
      await retirementsUpToDate({ now: true });
      check('brought back, it is in the themed run again', reply.status === 200 && (await getPackSenseIds(themeWord.key)).length === sizeBefore, { now: (await getPackSenseIds(themeWord.key)).length, sizeBefore });
    }

    // ------------------------------------------------------------ 5. a daily challenge chosen afterwards

    section('Word review: a daily challenge chosen after a retirement');
    await prisma.$executeRawUnsafe(`DELETE FROM daily_challenges WHERE date = $1::date`, FAR_DAY);
    await retirementsUpToDate({ now: true });
    const first = await getOrCreateChallenge(FAR_DAY);
    await prisma.$executeRawUnsafe(`DELETE FROM daily_challenges WHERE date = $1::date`, FAR_DAY);

    const wrongOne = first.questions[0].wrongSenseIds[0];
    const headOne = first.questions[1].senseId;
    const a = await decided(await retire(wrongOne, 'retire_meaning'));
    const b = await decided(await retire(headOne, 'retire_meaning'));
    check('one of the day\'s wrong answers and one of its words are retired', a.status === 200 && b.status === 200, { a: a.status, b: b.status, aError: a.json.error, bError: b.json.error });
    const gone = new Set([...(a.json.data?.row ? await coveredBy(a.json.data.row.id) : []), ...(b.json.data?.row ? await coveredBy(b.json.data.row.id) : [])]);

    await retirementsUpToDate({ now: true });
    const second = await getOrCreateChallenge(FAR_DAY);
    await prisma.$executeRawUnsafe(`DELETE FROM daily_challenges WHERE date = $1::date`, FAR_DAY);

    const held = second.questions.flatMap(question => [question.senseId, ...question.wrongSenseIds]).filter(senseId => gone.has(senseId));
    check('5. the same day chosen again holds neither, as a word or as a wrong answer', held.length === 0 && second.questions.length === first.questions.length, held);
    check('5. and every question still has three wrong answers', second.questions.every(question => question.wrongSenseIds.length === 3));
    const kept = second.questions.filter((question, i) => question.senseId === first.questions[i].senseId).length;
    note(`${kept} of ${first.questions.length} of the day's words are the ones it had before`);

    if (a.json.data?.row) await decide(a.json.data.row.id, null);
    if (b.json.data?.row) await decide(b.json.data.row.id, null);
    await retirementsUpToDate({ now: true });
    const third = await getOrCreateChallenge(FAR_DAY);
    check('with both brought back, the day is chosen exactly as it was at first', JSON.stringify(third.questions) === JSON.stringify(first.questions));

    // ------------------------------------------------------------ a lowered editor

    section('Word review: as left');
    const end = (await call('GET', '/admin/words/review', tokens.viewer)).json.data.rows as any[];
    const fromFile = end.filter(row => row.source === 'review file');
    check('every decision the check made has been undone', fromFile.filter(row => row.decision === null).length === undecidedAtStart, { undecided: fromFile.filter(row => row.decision === null).length, atStart: undecidedAtStart });
  } finally {
    // Whatever happened above: undo every decision this check made, through the admin so the bank follows
    await prisma.$executeRawUnsafe(`DELETE FROM daily_challenges WHERE date = $1::date`, FAR_DAY).catch(() => undefined);
    const mine = await prisma.$queryRawUnsafe<Array<{ id: number; decision: string | null }>>(
      `SELECT id, decision FROM word_decisions WHERE id = ANY($1::int[]) OR why = $2`, Array.from(touched), MADE_BY_CHECK).catch(() => []);
    for (const row of mine) {
      if (row.decision !== null) await decide(row.id, null).catch(() => undefined);
    }
    await prisma.$executeRawUnsafe(`DELETE FROM word_decisions WHERE why = $1 AND source = 'admin' AND decision IS NULL`, MADE_BY_CHECK).catch(() => undefined);
    await retirementsUpToDate({ now: true });

    const [{ n: off }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM wordigo_questions WHERE NOT is_active`);
    const [{ n: stillRetiring }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM word_decisions WHERE decision LIKE 'retire%'`).catch(() => [{ n: 0 }]);
    check(`no question is left switched off that a decision does not account for (${off} off, ${stillRetiring} retiring decisions)`, off === 0 || stillRetiring > 0, { off, stillRetiring });
    void base;
  }
}

/**
 * Rule checks for the retired words (src/questionBank/retiredWords.ts): that
 * the question bank in the database holds none of them, anywhere a player
 * could meet one.
 *
 *   npm run check:retired                              the bank, the packs, the reveal, the daily challenge
 *   npm run check:retired -- http://localhost:3000/api also a guest's review, played over HTTP against a running API
 *
 * It fails if
 *   - an active question, of any type or collection, has a retired headword;
 *   - a stored pool (the wrong answers, or the right picks of "pick the
 *     opposite" and "which is not a meaning") holds a retired word or meaning;
 *   - a stored answer option is one;
 *   - a question or an option has a definition the "offensive" check refuses;
 *   - a pack lists a retired word, or a themed run draws one;
 *   - the reveal lists a retired word as a synonym;
 *   - today's stored daily challenge holds one (see the note it prints);
 *   - the bank was not built under the current curation rules.
 *
 * Without the URL it only reads: it is safe to run against the live database,
 * and that is how to confirm a rebuild (docs/retire-words-runbook.md). With
 * the URL it also tries to start one guest review of retired words, which the
 * API should refuse; the script and the API must use the same database.
 *
 * Before the bank is rebuilt under rules version 3 this check fails: that is
 * the point of it.
 *
 * TWO SOURCES. A word is retired by the built-in list, or by a decision made
 * in the admin (the word_decisions table). Both are checked, but not in the
 * same way everywhere, because they reach the game differently:
 *
 *   built in      the bank is built without it, so it must be nowhere in the
 *                 stored bank: not a question, not in a pool, not an option.
 *   a decision    takes effect without a rebuild. Its questions are switched
 *                 off, which is checked as for the built-in list. It stays in
 *                 the stored pools until the next rebuild and is left out
 *                 each time a question is drawn, so what is checked is that
 *                 it is never drawn.
 */

import { prisma, section, check, note, run } from './support';
import { CURATION_RULES_VERSION, isOffensiveDefinition } from '../../src/questionBank/curation';
import { RETIRED_WORDS, RETIRED_MEANINGS, retirement, retiredWordIn, isRetiredSense, retirementStamp } from '../../src/questionBank/retiredWords';
import { retirementsUpToDate } from '../../src/services/retirementService';
import { getBankQuestions } from '../../src/services/questionBankService';
import { ALL_PACKS } from '../../src/packs';
import { getPackSenseIds } from '../../src/services/packService';
import { loadOptionDetails } from '../../src/services/optionDetailService';
import { buildLiveQuestion } from '../../src/services/liveQuestionService';

const base = process.argv.slice(2).find(arg => arg.startsWith('http'));

interface SenseRow {
  senseid: number;
  lemma: string;
  cased: string | null;
  pos: string;
  definition: string;
}

const SENSE_COLUMNS = `s.senseid, w.lemma, cw.cased, sy.pos, sy.definition`;
const SENSE_JOINS = `JOIN words w ON w.wordid = s.wordid
       JOIN synsets sy ON sy.synsetid = s.synsetid
       LEFT JOIN casedwords cw ON cw.casedwordid = s.casedwordid AND s.casedwordid > 0`;

const entryFor = (row: SenseRow) => retirement({ lemma: row.lemma, cased: row.cased, pos: row.pos, definition: row.definition });
/** Retired by anything: the built-in list or a decision made in the admin */
const isRetiredRow = (row: SenseRow) => entryFor(row) !== null;
/** Retired by the built-in list (an entry with no decision behind it) */
const isBuiltInRow = (row: SenseRow) => { const entry = entryFor(row); return entry !== null && entry.decision === undefined; };
const label = (row: SenseRow) => `${row.cased || row.lemma} (${row.pos}): ${row.definition.slice(0, 60)}`;
const sample = (rows: SenseRow[], most = 12) => rows.slice(0, most).map(label);

run(async () => {
  // The decisions made in the admin, as they stand now (none, if the table is not there)
  await retirementsUpToDate({ now: true });
  const decisions = retirementStamp() ? retirementStamp().split(',').length : 0;

  // ------------------------------------------------------------ the list against the dictionary

  section('The retired list');
  note(`${decisions} decision(s) made in the admin retire a word or a meaning, besides the built-in list`);
  // Every sense in the dictionary that the list retires: a retired word in any meaning, or a retired meaning under any word
  const words = RETIRED_WORDS.map(entry => entry.word);
  const candidates = await prisma.$queryRawUnsafe<SenseRow[]>(
    `SELECT ${SENSE_COLUMNS}
       FROM senses s ${SENSE_JOINS}
      WHERE w.lemma = ANY($1::text[])
         OR w.lemma ~ ('(^|[^a-z])(' || array_to_string($1::text[], '|') || ')([^a-z]|$)')
         OR sy.definition = ANY($2::text[])`,
    words,
    RETIRED_MEANINGS.map(entry => entry.definition)
  );
  const retiredSenses = candidates.filter(isRetiredRow);
  const retiredSenseIds = new Set(retiredSenses.map(row => row.senseid));
  note(`${RETIRED_WORDS.length} words and ${RETIRED_MEANINGS.length} meanings are retired; the dictionary has ${retiredSenses.length} senses of them`);

  const unknownWords = words.filter(word => !candidates.some(row => row.lemma === word));
  check('every retired word is a word the dictionary has', unknownWords.length === 0, unknownWords);
  const unknownMeanings = RETIRED_MEANINGS.filter(entry => !candidates.some(row => row.definition === entry.definition && (row.pos === entry.pos || (entry.pos === 'a' && row.pos === 's'))));
  check('every retired meaning is a definition the dictionary has, word for word', unknownMeanings.length === 0, unknownMeanings.map(entry => entry.definition));

  // ------------------------------------------------------------ as a question

  section('As a question');
  const questions = await prisma.$queryRawUnsafe<Array<SenseRow & { question_type: string; collection: string; rules_version: number }>>(
    `SELECT q.question_type, q.collection, q.rules_version, ${SENSE_COLUMNS}
       FROM wordigo_questions q
       JOIN senses s ON s.senseid = q.senseid ${SENSE_JOINS}
      WHERE q.is_active`
  );
  note(`${questions.length.toLocaleString()} active questions`);
  check('the bank has questions', questions.length > 0);

  const types = Array.from(new Set(questions.map(row => row.question_type))).sort();
  for (const type of types) {
    const retired = questions.filter(row => row.question_type === type && isRetiredRow(row));
    check(`no ${type} question has a retired headword`, retired.length === 0, { count: retired.length, some: sample(retired) });
  }

  const offensiveAsked = questions.filter(row => isOffensiveDefinition(row.definition));
  check('no question asks a definition the "offensive" check refuses', offensiveAsked.length === 0, { count: offensiveAsked.length, some: sample(offensiveAsked) });

  const oldRules = questions.filter(row => row.rules_version !== CURATION_RULES_VERSION);
  check(
    `every active question was built under curation rules v${CURATION_RULES_VERSION}`,
    oldRules.length === 0,
    { builtUnderOlderRules: oldRules.length, versions: Array.from(new Set(oldRules.map(row => row.rules_version))) }
  );

  // ------------------------------------------------------------ as a wrong answer, or the right pick of another type

  section('In the stored pools');
  const pooled = await prisma.$queryRawUnsafe<Array<SenseRow & { used_by: number }>>(
    `WITH pool AS (
       SELECT unnest(distractor_sense_ids || answer_sense_ids) AS senseid, senseid AS question_sense
         FROM wordigo_questions
        WHERE is_active
     ), used AS (
       SELECT senseid, count(*)::int AS used_by FROM pool GROUP BY senseid
     )
     SELECT used.used_by, ${SENSE_COLUMNS}
       FROM used
       JOIN senses s ON s.senseid = used.senseid ${SENSE_JOINS}`
  );
  note(`${pooled.length.toLocaleString()} different senses are stored in pools`);
  const retiredPooled = pooled.filter(isBuiltInRow);
  check('no stored pool holds a word or meaning of the built-in list', retiredPooled.length === 0, {
    count: retiredPooled.length,
    questionsAffected: retiredPooled.reduce((sum, row) => sum + row.used_by, 0),
    some: sample(retiredPooled),
  });

  // Retired by a decision: still stored, until the next rebuild, and left out whenever a question is drawn
  const decidedPooled = pooled.filter(row => isRetiredRow(row) && !isBuiltInRow(row));
  const unknownToTheDraw = decidedPooled.filter(row => !isRetiredSense(row.senseid));
  check(`every pooled sense a decision retires is one the draw knows to leave out (${decidedPooled.length} such)`, unknownToTheDraw.length === 0, sample(unknownToTheDraw));
  if (decidedPooled.length > 0) {
    const holders = await prisma.$queryRawUnsafe<Array<{ senseid: number; question_type: string }>>(
      `SELECT senseid, question_type FROM wordigo_questions
        WHERE is_active AND (distractor_sense_ids || answer_sense_ids) && $1::int[]
        ORDER BY senseid LIMIT 25`,
      decidedPooled.map(row => row.senseid)
    );
    const drawn: string[] = [];
    let draws = 0;
    for (const holder of holders) {
      for (let i = 0; i < 8; i++) {
        const [question] = await getBankQuestions({ count: 1, onlySenseIds: [holder.senseid], questionType: holder.question_type });
        if (!question) continue;
        draws++;
        for (const option of [question.correctWord, ...question.wrongWords]) {
          if (isRetiredSense(option.senseid)) drawn.push(`${option.word} (for sense ${holder.senseid})`);
        }
      }
    }
    check(`questions whose stored pool holds one never draw it (${holders.length} questions, ${draws} draws)`, drawn.length === 0, drawn.slice(0, 12));
  }
  const offensivePooled = pooled.filter(row => isOffensiveDefinition(row.definition));
  check('no stored pool holds a definition the "offensive" check refuses', offensivePooled.length === 0, { count: offensivePooled.length, some: sample(offensivePooled) });

  // The options as stored: what the game actually shows
  const options = await prisma.$queryRawUnsafe<Array<{ senseid: number; word: string; pos: string; definition: string }>>(
    `SELECT senseid, payload->>'word' AS word, payload->>'pos' AS pos, payload->>'definition' AS definition
       FROM wordigo_question_options`
  );
  // (An option a decision retires stays stored until the next rebuild; it is the draw that leaves it out, as above)
  const retiredOptions = options.filter(option => {
    if (retiredSenseIds.has(option.senseid)) return true;
    const entry = retirement({ lemma: option.word.toLowerCase(), cased: option.word, pos: option.pos, definition: option.definition });
    return entry !== null && entry.decision === undefined;
  });
  check('no stored answer option is a word or meaning of the built-in list', retiredOptions.length === 0, {
    count: retiredOptions.length,
    some: retiredOptions.slice(0, 12).map(option => `${option.word} (${option.pos})`),
  });

  // ------------------------------------------------------------ packs and themed runs

  section('Packs and themed runs');
  for (const pack of ALL_PACKS) {
    const listed = (pack.words ?? []).filter(word => retiredWordIn(word));
    check(`${pack.key}: lists no retired word`, listed.length === 0, listed);

    const senseIds = await getPackSenseIds(pack.key);
    const drawn = senseIds.filter(senseId => retiredSenseIds.has(senseId) || isRetiredSense(senseId));
    check(`${pack.key}: draws no retired word (${senseIds.length} words)`, drawn.length === 0, sample(retiredSenses.filter(row => drawn.includes(row.senseid))));
  }

  // ------------------------------------------------------------ the reveal

  section('The reveal');
  // Words the bank asks whose dictionary entry lists a retired word beside them ("dwarf" beside "midget")
  const beside = await prisma.$queryRawUnsafe<Array<{ senseid: number; lemma: string; other: string }>>(
    `SELECT DISTINCT ON (q.senseid) q.senseid, w.lemma, ow.lemma AS other
       FROM wordigo_questions q
       JOIN senses s ON s.senseid = q.senseid
       JOIN words w ON w.wordid = s.wordid
       JOIN senses os ON os.synsetid = s.synsetid AND os.senseid <> s.senseid
       JOIN words ow ON ow.wordid = os.wordid
      WHERE q.is_active AND q.question_type = 'definition' AND ow.lemma = ANY($1::text[])
      ORDER BY q.senseid`,
    words
  );
  note(`${beside.length} words that are asked have a retired word in the same dictionary entry`);
  let listed: string[] = [];
  for (const row of beside.slice(0, 15)) {
    const [detail] = await loadOptionDetails(row.senseid, [row.senseid]);
    const shown = (detail?.synonyms ?? []).filter(word => retiredWordIn(word, word));
    if (shown.length > 0) listed.push(`${row.lemma}: ${shown.join(', ')}`);
  }
  check('the reveal lists no retired word as a synonym', listed.length === 0, listed);

  // ------------------------------------------------------------ the live fallback

  section('The live fallback');
  let liveShown: string[] = [];
  let built = 0;
  for (let i = 0; i < 6; i++) {
    const question = await buildLiveQuestion({ difficultyBand: (i % 5) + 1, wordLengthFilter: 'all', allowObscureWords: true }).catch(() => null);
    if (!question) continue;
    built++;
    for (const word of [question.correctWord, ...question.wrongWords]) {
      const definition = 'goodDefinition' in word ? word.goodDefinition : word.badDefinition;
      if (isOffensiveDefinition(definition) || retirement({ lemma: word.lemma, cased: word.cased, pos: word.pos, definition })) {
        liveShown.push(`${word.word}: ${definition.slice(0, 50)}`);
      }
    }
  }
  check(`questions built live show no retired word or offensive definition (${built} built)`, built > 0 && liveShown.length === 0, liveShown);

  // ------------------------------------------------------------ the daily challenge

  section('The daily challenge');
  // A day's questions are chosen from the bank's active questions the first time the day is asked for, and then kept
  // as they were chosen so that everyone gets the same game. So every day chosen after a rebuild is clean; the one
  // day that may not be is the day the rebuild was done on, if its challenge had already been chosen.
  const stored = await prisma.$queryRawUnsafe<Array<{ day: string; questions: Array<{ senseId: number; wrongSenseIds: number[] }> | null }>>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS day, questions
       FROM daily_challenges
      WHERE date >= (now() AT TIME ZONE 'utc')::date
      ORDER BY date`
  );
  if (stored.length === 0) note('no challenge is stored for today or later: the next one will be chosen from the bank as it is now');
  for (const row of stored) {
    const ids = (row.questions ?? []).flatMap(question => [question.senseId, ...(question.wrongSenseIds ?? [])]);
    const held = ids.filter(senseId => retiredSenseIds.has(senseId));
    check(`the challenge stored for ${row.day} holds no retired word`, held.length === 0, sample(retiredSenses.filter(sense => held.includes(sense.senseid))));
    // A day already chosen is left as it was when a word is retired in the admin, so that everyone gets the same game
    const decided = ids.filter(senseId => isRetiredSense(senseId)).length;
    if (decided > 0) note(`the challenge stored for ${row.day} holds ${decided} sense(s) retired in the admin after it was chosen: left as it is, by design`);
    if (held.length > 0) {
      note('It was chosen before the bank was rebuilt, and is kept as chosen so the day stays the same game for everyone.');
      note('It is gone at the next UTC midnight. To change it sooner, see "Today\'s daily challenge" in docs/retire-words-runbook.md.');
    }
  }

  // ------------------------------------------------------------ a review of missed words (over HTTP)

  if (base) {
    section('A review of missed words');
    // A player who met a retired word before it was retired still has it in their lexicon. A review of
    // their missed words must not bring it back: the server only asks words that have an active question.
    const sessionId = `session_retired_${Date.now()}`;
    const response = await fetch(`${base}/game/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId },
      body: JSON.stringify({ mode: 'review', sessionId, senseIds: Array.from(retiredSenseIds).slice(0, 200) }),
    });
    const json: any = await response.json().catch(() => ({}));
    const asked: string[] = (json.data?.words ?? []).map((word: any) => word.word);
    check('a review made up of retired words asks none of them', response.status === 400 && asked.length === 0, { status: response.status, asked });

    if (json.data?.gameId) {
      // It started (the bank still asks them): end it, so nothing is left open
      await fetch(`${base}/game/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId },
        body: JSON.stringify({ gameId: json.data.gameId, reason: 'quit' }),
      }).catch(() => undefined);
    }
  } else {
    note('');
    note('The review of missed words was not played (it needs a running API: pass its URL).');
  }
});

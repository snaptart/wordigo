/**
 * Question-type rule checks: the kinds of question beyond the classic one,
 * played over HTTP against a running API as a guest.
 *
 *   npm run check:types                              (http://localhost:3000/api)
 *   npm run check:types -- http://localhost:3000/api
 *
 * Starts games until it has met each type the bank holds, and checks each
 * against the dictionary: what the browser was sent, that the server's
 * record of the right answer is right, that the reveal says what it should,
 * and that the mix keeps the classic question the majority.
 *
 * Needs a bank that holds the other types (npm run generate:questions). If
 * it holds none, the check says so and only verifies that games still work.
 *
 * The script and the API must use the same database.
 */

import { prisma, section, check, note, run, questionRecord } from './support';
import { displayOrder } from '../../src/utils/optionOrder';

const base = process.argv[2] || 'http://localhost:3000/api';

async function post(path: string, body: unknown, sessionId: string) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId },
    body: JSON.stringify(body),
  });
  const json: any = await response.json().catch(() => ({}));
  return { status: response.status, data: json.data, error: json.error, text: JSON.stringify(json) };
}

interface Met {
  session: string;
  gameId: number;
  word: any;
}

const LEAKY_KEYS = ['senseid', 'correctWord', 'wrongWords', 'defOrder', 'strategy', 'goodDefinition', 'badDefinition', 'subject', 'correctIndex', 'answer_sense_ids'];

run(async () => {
  const stamp = Date.now();

  const inBank = await prisma.$queryRawUnsafe<Array<{ question_type: string; n: bigint }>>(
    `SELECT question_type, count(*) AS n FROM wordigo_questions WHERE is_active GROUP BY 1`
  );
  const available = new Set(inBank.map(row => row.question_type));
  note(`the bank holds: ${inBank.map(row => `${row.question_type} ${row.n}`).join(', ')}`);

  // ------------------------------------------------------------ the mix

  section('The mix');
  const met = new Map<string, Met>();
  const sharePerBatch: number[] = [];
  let firstAlwaysClassic = true;
  let typeBelowBand = false;
  let leaked: string[] = [];
  let gamesStarted = 0;

  // Hard games can hold every type; play until each has been met (or give up)
  const wanted = ['word', 'antonym', 'not_meaning'].filter(type => available.has(type));
  for (let attempt = 0; attempt < 40 && wanted.some(type => !met.has(type)); attempt++) {
    const session = `session_types_${stamp}_${attempt}`;
    const started = await post('/game/start', { difficulty: 'hard', mode: 'endless', sessionId: session }, session);
    if (started.status !== 200) {
      check('a hard game starts', false, started.text);
      break;
    }
    gamesStarted++;

    const words: any[] = started.data.words;
    sharePerBatch.push(words.filter(word => word.type !== 'definition').length / words.length);
    if (words[0].type !== 'definition') firstAlwaysClassic = false;
    leaked = leaked.concat(LEAKY_KEYS.filter(key => started.text.includes(`"${key}"`)));

    // One type is examined per game: ending a game drops its unanswered questions
    const fresh = words.find(word => word.type !== 'definition' && !met.has(word.type));
    if (fresh) met.set(fresh.type, { session, gameId: started.data.gameId, word: fresh });
    const kept = !!fresh;
    if (!kept) await post('/game/complete', { gameId: started.data.gameId, reason: 'quit' }, session);
  }

  // An easy game: "not a meaning" is for band 4 and above
  for (let attempt = 0; attempt < 5; attempt++) {
    const session = `session_types_easy_${stamp}_${attempt}`;
    const started = await post('/game/start', { difficulty: 'easy', mode: 'endless', sessionId: session }, session);
    if (started.data.words.some((word: any) => word.type === 'not_meaning')) typeBelowBand = true;
    await post('/game/complete', { gameId: started.data.gameId, reason: 'quit' }, session);
  }

  if (wanted.length === 0) {
    note('The bank holds only the classic type: nothing to mix in. Games must still be all classic.');
    check('every question is classic', sharePerBatch.every(share => share === 0), sharePerBatch);
    return;
  }

  note(`${gamesStarted} hard games started; met: ${Array.from(met.keys()).join(', ')}`);
  check('every type the bank holds was met', wanted.every(type => met.has(type)), wanted.filter(type => !met.has(type)));
  check('the classic question is always the majority', sharePerBatch.every(share => share < 0.5), sharePerBatch);
  check('the other types do come up (about three in ten)', sharePerBatch.reduce((sum, share) => sum + share, 0) / sharePerBatch.length > 0.15, sharePerBatch);
  check('a game always opens with a classic question', firstAlwaysClassic);
  check('"not a meaning" is not asked in an easy game', !typeBelowBand);
  check('nothing sent with a question says which option is right', leaked.length === 0, Array.from(new Set(leaked)));

  // The daily challenge is classic throughout
  const dailySession = `session_types_daily_${stamp}`;
  const daily = await post('/game/start', { mode: 'daily', sessionId: dailySession }, dailySession);
  check('the daily challenge is classic throughout', daily.status === 200 && daily.data.words.every((word: any) => word.type === 'definition'), daily.text.slice(0, 120));

  // ------------------------------------------------------------ each type

  const describe = async (senseId: number) => {
    const sense = await prisma.senses.findUniqueOrThrow({ where: { senseid: senseId }, include: { words: true, synsets: true, casedwords: true } });
    return {
      senseId,
      wordId: sense.wordid,
      synsetId: sense.synsetid,
      word: sense.casedwordid && sense.casedwordid > 0 && sense.casedwords?.cased ? sense.casedwords.cased : sense.words.lemma,
      definition: sense.synsets.definition,
    };
  };

  for (const type of wanted) {
    const found = met.get(type);
    if (!found) continue;

    const { session, gameId, word } = found;
    const row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: word.historyId } });
    const wrongIds = row.wrongSenseIds as number[];
    const order = displayOrder(row.senseid, wrongIds, row.defOrder);
    const correct = await describe(row.senseid);
    const wrong = await Promise.all(wrongIds.map(describe));
    const subject = await describe(row.promptSenseId ?? row.senseid);
    const record = await questionRecord(word.historyId);

    section(`Type: ${type}`);
    note(`${word.word || `"${word.prompt}"`} -> ${word.definitions.map((text: string) => text.slice(0, 40)).join(' | ')}`);
    check('the server recorded the type with the question', row.questionType === type, row.questionType);
    check('four options', word.definitions.length === 4 && word.definitions.every((text: string) => typeof text === 'string' && text.length > 0), word.definitions);

    const shown = order.map(senseId => [correct, ...wrong].find(option => option.senseId === senseId)!);

    if (type === 'word') {
      check('the question is the definition; the word itself is not sent as the headword', word.word === '' && word.prompt === correct.definition, { word: word.word, prompt: word.prompt });
      check('the options are words, in the recorded order', JSON.stringify(word.definitions) === JSON.stringify(shown.map(option => option.word)), word.definitions);
      check('no pronunciation is sent (it would give the word away)', word.pronunciation === undefined);
      const alsoRight = [];
      for (const option of wrong) {
        const shares = await prisma.senses.count({ where: { wordid: option.wordId, synsetid: correct.synsetId } });
        if (shares > 0) alsoRight.push(option.word);
      }
      check('no wrong word is another word for the same meaning', alsoRight.length === 0, alsoRight);
      check('the word it is about is the right answer itself', row.promptSenseId === null, row.promptSenseId);
    }

    if (type === 'antonym') {
      check('the question shows the word it is about', word.word === subject.word && row.promptSenseId !== null, { word: word.word, subject: subject.word });
      check('the options are words, in the recorded order', JSON.stringify(word.definitions) === JSON.stringify(shown.map(option => option.word)), word.definitions);
      const linked = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM lexlinks ll JOIN linktypes lt ON lt.linkid = ll.linkid
          WHERE lt.link = 'antonym' AND ll.word1id = $1 AND ll.synset1id = $2 AND ll.word2id = $3 AND ll.synset2id = $4`,
        subject.wordId, subject.synsetId, correct.wordId, correct.synsetId
      );
      check('the right answer is the dictionary\'s antonym of the word in that meaning', Number(linked[0].n) > 0, { word: subject.word, answer: correct.word });
      const alsoOpposite = [];
      for (const option of wrong) {
        const opposite = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
          `SELECT count(*) AS n FROM lexlinks ll JOIN linktypes lt ON lt.linkid = ll.linkid
            WHERE lt.link = 'antonym' AND ll.word1id = $1 AND ll.word2id = $2`,
          subject.wordId, option.wordId
        );
        if (Number(opposite[0].n) > 0) alsoOpposite.push(option.word);
      }
      check('no wrong option is itself an antonym of the word', alsoOpposite.length === 0, alsoOpposite);
    }

    if (type === 'not_meaning') {
      check('the question shows the word it is about', word.word === subject.word && row.promptSenseId !== null, { word: word.word, subject: subject.word });
      check('the options are definitions, in the recorded order', JSON.stringify(word.definitions) === JSON.stringify(shown.map(option => option.definition)), word.definitions);
      check('three options are real meanings of the word', wrong.length === 3 && wrong.every(option => option.wordId === subject.wordId), wrong.map(option => option.word));
      check('one of them is the meaning the word was chosen for', wrongIds.includes(subject.senseId));
      const isMeaning = await prisma.senses.count({ where: { wordid: subject.wordId, synsetid: correct.synsetId } });
      check('the right answer is not a meaning of the word', correct.wordId !== subject.wordId && isMeaning === 0, correct.word);
      check('it is a band 4 or 5 word', word.band >= 4, word.band);
    }

    // The reveal, before answering, costs the word's points; here it is used after
    let r = await post('/game/submit-word', { gameId, historyId: word.historyId, selectedIndex: record.correctIndex }, session);
    check('the right pick is judged right and scored at the word\'s band', r.status === 200 && r.data.correct === true && r.data.correctIndex === record.correctIndex && r.data.pointsEarned >= 10 * word.band, r.text.slice(0, 200));

    r = await post('/game/divulge', { gameId, historyId: word.historyId }, session);
    const options: any[] = r.data?.options ?? [];
    check('the reveal names the word behind each option, and what it means', r.status === 200 && options.length === 4
      && options.every((option, i) => option.word === shown[i].word && option.definition === shown[i].definition), options.map(option => option.word));
    check('the reveal marks the right pick', options.filter(option => option.strategy === 'correct').length === 1 && options[record.correctIndex]?.strategy === 'correct', options.map(option => option.strategy));

    // A second question of the game answered wrongly, to see the results
    const others: any[] = (await prisma.wordigo_history.findMany({ where: { wordigoGameID: gameId, senseidSelected: null }, orderBy: { wordigoHistoryID: 'asc' }, take: 1 }));
    if (others.length > 0) {
      const other = await questionRecord(others[0].wordigoHistoryID);
      await post('/game/submit-word', { gameId, historyId: others[0].wordigoHistoryID, selectedIndex: (other.correctIndex + 1) % 4 }, session);
    }
    const results = await post('/game/complete', { gameId, reason: 'quit' }, session);
    check('the game ends with results', results.status === 200 && results.data.correctWords >= 1, results.text.slice(0, 160));
    check('a missed word says what kind of question it was', (results.data.missedWords ?? []).every((missed: any) => typeof missed.questionType === 'string' && missed.word.length > 0), results.data.missedWords);
  }
});

/**
 * Guest rule checks, played over HTTP against a running API.
 *
 *   npm run check:guest                              (http://localhost:3000/api)
 *   npm run check:guest -- http://localhost:3000/api
 *
 * The API never says which definition is right before a word is answered, so
 * this reads the server's own record of each question from the database to
 * know. Covers: what a question may contain, who may touch a game, scoring
 * (word band x streak, minus hints), strikes, the reveal, and game over.
 */

import { prisma, section, check, note, run, questionRecord } from './support';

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

// Field names that would give a question away if they reached the browser
const LEAKY_KEYS = [
  'senseid', 'correctWord', 'wrongWords', 'defOrder', 'strategy', 'goodDefinition',
  'badDefinition', 'difficulty_band', 'synsetid', 'correctIndex', 'overall_difficulty_score',
  'examples', 'synonyms',
];

// 'prompt' is only sent with a "which word is this?" question
const EXPECTED_WORD_KEYS = ['band', 'definitions', 'historyId', 'pos', 'posName', 'prompt', 'pronunciation', 'timer', 'type', 'word'];

run(async () => {
  const session = `session_check_${Date.now()}`;
  const stranger = `session_stranger_${Date.now()}`;
  // A player has one open run per mode, so games started on the side need a session of their own
  const side = `session_side_${Date.now()}`;
  const get = async (path: string, sessionId: string) => {
    const response = await fetch(`${base}${path}`, { headers: { 'X-Session-Id': sessionId } });
    const json: any = await response.json().catch(() => ({}));
    return { status: response.status, data: json.data, text: JSON.stringify(json) };
  };
  const answer = (gameId: number, historyId: number, selectedIndex: unknown, as: string = session) =>
    post('/game/submit-word', { gameId, historyId, selectedIndex }, as);

  section('Start');
  // The checks below walk through a game word by word, so they want one without a
  // risk word in it (an endless run offers one in about half its batches;
  // check:extras covers those)
  let start = await post('/game/start', { difficulty: 'medium', sessionId: session, timerEnabled: false }, session);
  for (let attempt = 0; attempt < 12 && start.data?.words?.some((w: any) => w.risk); attempt++) {
    await post('/game/complete', { gameId: start.data.gameId, reason: 'quit' }, session);
    start = await post('/game/start', { difficulty: 'medium', sessionId: session, timerEnabled: false }, session);
  }
  check('game starts', start.status === 200, start.error);
  const { gameId, words } = start.data;
  check('ten words', words.length === 10, words.length);
  check('guest has no hints', start.data.hintsRemaining === 0, start.data.hintsRemaining);
  check('medium is band 3, not adaptive', start.data.band === 3 && start.data.adaptive === false, { band: start.data.band, adaptive: start.data.adaptive });

  const strayKeys = new Set<string>();
  for (const word of words) {
    for (const key of Object.keys(word)) {
      if (!EXPECTED_WORD_KEYS.includes(key)) strayKeys.add(key);
    }
  }
  check('words carry only the expected fields', strayKeys.size === 0, Array.from(strayKeys));
  check('every word has four definitions', words.every((w: any) => Array.isArray(w.definitions) && w.definitions.length === 4 && w.definitions.every((d: any) => typeof d === 'string' && d.length > 0)));
  const leaked = LEAKY_KEYS.filter(key => start.text.includes(`"${key}"`));
  check('start response has no answer-revealing field names', leaked.length === 0, leaked);

  const records = await Promise.all(words.map((w: any) => questionRecord(w.historyId)));
  const positions = records.map(r => r.correctIndex);
  const bands = records.map(r => r.band);
  check('right answer is not always in the same position', new Set(positions).size > 1, positions);
  check("each word's band is sent with it and matches the server's record", words.every((w: any, i: number) => w.band === bands[i]), { sent: words.map((w: any) => w.band), bands });
  check('a band 3 game draws band 3 words', bands.every(band => band === 3), bands);

  const syllableProblems = words
    .map((w: any) => w.pronunciation?.formattedSyllables as string | undefined)
    .filter((s: string | undefined) => s && (/[^\x00-\x7F·]/.test(s.replace(/[·]/g, '')) || /·[-\s]|[-\s]·/.test(s)));
  check('syllables are spelling, with no break beside a hyphen or space', syllableProblems.length === 0, syllableProblems);

  section('Bad submissions');
  const [w0, w1, w2, w3, w4, w5, w6] = words;
  let r = await post('/game/submit-word', { gameId, historyId: w0.historyId, selectedSenseId: 12345 }, session);
  check('old-style answer (sense id) is refused', r.status === 400, r.status);
  for (const bad of [4, -1, 1.5, '1', null]) {
    r = await answer(gameId, w0.historyId, bad);
    check(`position ${JSON.stringify(bad)} is refused`, r.status === 400, r.status);
  }
  r = await answer(gameId, w0.historyId, positions[0], stranger);
  check("another session cannot answer this game's word", r.status === 403, r.status);
  r = await post('/game/winnow', { gameId, historyId: w0.historyId }, stranger);
  check('another session cannot use a hint on it', r.status === 403, r.status);
  r = await post('/game/divulge', { gameId, historyId: w0.historyId }, stranger);
  check('another session cannot divulge it', r.status === 403, r.status);

  const row0 = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: w0.historyId } });
  check('refused requests left the word untouched', row0.senseidSelected === null && row0.divulged === false && row0.hints_used === 0);

  section('Right answers and the streak');
  r = await answer(gameId, w0.historyId, positions[0]);
  check('right answer accepted', r.status === 200 && r.data.correct === true, r.text);
  check('reply says where the right definition was', r.data.correctIndex === positions[0] && r.data.selectedIndex === positions[0], r.data);
  check('first right answer scores 10 x band, streak 1, no strike', r.data.pointsEarned === 10 * bands[0] && r.data.streak === 1 && r.data.strikes === 0 && r.data.sessionScore === 10 * bands[0], r.data);
  const first = r.data;

  r = await answer(gameId, w0.historyId, positions[0]);
  check('same answer again returns the same result', r.status === 200 && r.data.correct === first.correct && r.data.sessionScore === first.sessionScore && r.data.pointsEarned === first.pointsEarned, r.text);
  r = await answer(gameId, w0.historyId, (positions[0] + 1) % 4);
  check('a different answer does not replace the first', r.status === 200 && r.data.correct === true && r.data.selectedIndex === positions[0], r.text);
  let game = await prisma.wordigo_games.findUniqueOrThrow({ where: { id: gameId } });
  check('the word was counted once', game.wordsCompleted === 1 && game.correctWords === 1 && game.session_score === first.sessionScore, { done: game.wordsCompleted, score: game.session_score });

  r = await answer(gameId, w1.historyId, positions[1]);
  check('second right answer in a row scores 11 x band, streak 2', r.data.pointsEarned === 11 * bands[1] && r.data.streak === 2, r.data);
  let expectedScore = 10 * bands[0] + 11 * bands[1];
  check('running score adds up', r.data.sessionScore === expectedScore, { got: r.data.sessionScore, expectedScore });

  section('Wrong answer');
  r = await answer(gameId, w2.historyId, (positions[2] + 1) % 4);
  check('wrong answer is a strike, scores nothing, ends the streak', r.status === 200 && r.data.correct === false && r.data.strikes === 1 && r.data.pointsEarned === 0 && r.data.streak === 0, r.text);
  check('reply reveals the right definition', r.data.correctIndex === positions[2] && r.data.selectedIndex === (positions[2] + 1) % 4, r.data);
  check('a fixed-difficulty game does not change band', r.data.band === 3 && r.data.bandChanged === false, r.data);

  section('Divulge and the reveal');
  r = await post('/game/winnow', { gameId, historyId: w3.historyId }, session);
  check('guest cannot winnow', r.status === 409, { status: r.status, error: r.error });
  r = await post('/game/divulge', { gameId, historyId: w3.historyId }, session);
  check('divulge returns four entries', r.status === 200 && r.data.options.length === 4, r.text);
  const entries = r.data.options;
  const answerEntry = entries[positions[3]];
  // The right pick is the word itself in a classic question, the word the definition belongs to in
  // "which word is this?", and another word altogether in "opposite" and "not a meaning"
  const rightPickFits = w3.type === 'word'
    ? answerEntry.definition === w3.prompt
    : w3.type === 'definition'
      ? String(answerEntry.word).toLowerCase() === String(w3.word).toLowerCase()
      : String(answerEntry.word).toLowerCase() !== String(w3.word).toLowerCase();
  check('the entry at the right position is the right pick', rightPickFits && answerEntry.strategy === 'correct', { entry: answerEntry, word: w3.word, type: w3.type });
  check('only one entry is marked correct', entries.filter((e: any) => e.strategy === 'correct').length === 1);
  check('every entry names a word', entries.every((e: any) => typeof e.word === 'string' && e.word.length > 0), entries.map((e: any) => e.word));
  check('the answer carries example and synonym lists; the others do not', Array.isArray(answerEntry.examples) && Array.isArray(answerEntry.synonyms) && entries.every((e: any, i: number) => i === positions[3] || (e.examples === undefined && e.synonyms === undefined)), entries.map((e: any) => [e.word, e.examples?.length, e.synonyms?.length]));
  note(`entries: ${entries.map((e: any) => `${e.word} [${e.strategy ?? '-'}]`).join(' | ')}`);
  note(`examples: ${JSON.stringify(answerEntry.examples)} synonyms: ${JSON.stringify(answerEntry.synonyms)}`);
  r = await answer(gameId, w3.historyId, positions[3]);
  check('a divulged word scores nothing and does not start a streak', r.status === 200 && r.data.correct === true && r.data.pointsEarned === 0 && r.data.sessionScore === expectedScore && r.data.streak === 0 && r.data.strikes === 1, r.data);

  r = await post('/game/divulge', { gameId, historyId: w0.historyId }, session);
  check('the entries of an answered word can be read', r.status === 200 && r.data.options.length === 4 && r.data.options[positions[0]].strategy === 'correct', r.status);
  const row0After = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: w0.historyId } });
  check('...for free (its points stand, not marked divulged)', row0After.points_earned === 10 * bands[0] && row0After.divulged === false, { points: row0After.points_earned, divulged: row0After.divulged });
  check('the answer time is on record', row0After.answeredAt instanceof Date);

  r = await answer(gameId, w4.historyId, positions[4]);
  check('the next right answer starts a new streak at 10 x band', r.data.pointsEarned === 10 * bands[4] && r.data.streak === 1, r.data);
  expectedScore += 10 * bands[4];

  section('Carrying on a run');
  let open = await get('/game/current?mode=endless', session);
  check('the open run can be asked for', open.status === 200 && open.data.game?.gameId === gameId, open.text.slice(0, 200));
  const resumed = open.data.game;
  check('it carries the score, streak and strikes so far', resumed.sessionScore === expectedScore && resumed.streak === 1 && resumed.strikes === 1 && resumed.wordsCompleted === 5 && resumed.correctWords === 4, { score: resumed.sessionScore, streak: resumed.streak, strikes: resumed.strikes, done: resumed.wordsCompleted });
  check('it holds the words not yet answered, in order', JSON.stringify(resumed.words.map((w: any) => w.historyId)) === JSON.stringify(words.slice(5).map((w: any) => w.historyId)), resumed.words.map((w: any) => w.historyId));
  check('each is the same question as before: same kind, same word, same options in the same order', resumed.words.every((w: any, i: number) =>
    w.type === words[5 + i].type && w.word === words[5 + i].word && w.prompt === words[5 + i].prompt
    && JSON.stringify(w.definitions) === JSON.stringify(words[5 + i].definitions)));
  const resumeLeaks = LEAKY_KEYS.filter(key => open.text.includes(`"${key}"`));
  check('and gives no answer away', resumeLeaks.length === 0, resumeLeaks);
  open = await get('/game/current?mode=endless', stranger);
  check('another session has no run to carry on', open.status === 200 && open.data.game === null, open.text);

  const earlier = await post('/game/start', { difficulty: 'medium', sessionId: side, timerEnabled: false }, side);
  const firstWord = earlier.data.words[0];
  r = await answer(earlier.data.gameId, firstWord.historyId, (await questionRecord(firstWord.historyId)).correctIndex, side);
  const second = await post('/game/start', { difficulty: 'medium', sessionId: side, timerEnabled: false }, side);
  const closed = await prisma.wordigo_games.findUniqueOrThrow({ where: { id: earlier.data.gameId } });
  check('starting another run closes the earlier one and banks its score', closed.gameStatus === 'completed' && closed.failReason === 'quit' && closed.finalScore === 30, { status: closed.gameStatus, reason: closed.failReason, score: closed.finalScore });
  open = await get('/game/current?mode=endless', side);
  check('the run to carry on is now the new one', open.data.game?.gameId === second.data.gameId && open.data.game.wordsCompleted === 0 && open.data.game.words.length === 10, open.data.game?.gameId);
  // A run fetched ahead of the click and never played is only handed over while fresh
  await prisma.wordigo_games.update({ where: { id: second.data.gameId }, data: { createdAt: new Date(Date.now() - 31 * 60 * 1000) } });
  open = await get('/game/current?mode=endless', side);
  check('an unplayed run older than half an hour is not offered', open.data.game === null, open.data.game?.gameId);
  await prisma.wordigo_games.update({ where: { id: second.data.gameId }, data: { createdAt: new Date() } });
  open = await get('/game/current?mode=endless', side);
  check('...but a fresh one is', open.data.game?.gameId === second.data.gameId, open.data.game?.gameId);
  r = await answer(earlier.data.gameId, earlier.data.words[1].historyId, 0, side);
  check('the closed run takes no more answers', r.status === 409, r.status);
  await post('/game/complete', { gameId: second.data.gameId, timeRemaining: 0, reason: 'quit' }, side);
  open = await get('/game/current?mode=endless', side);
  check('an ended run is not offered again', open.data.game === null, open.text);
  open = await get('/game/current?mode=endless', session);
  check('none of that touched the main run', open.data.game?.gameId === gameId, open.data.game?.gameId);

  section('Other games');
  const other = await post('/game/start', { difficulty: 'medium', sessionId: side, timerEnabled: false }, side);
  r = await answer(gameId, other.data.words[0].historyId, 0);
  check('a word from another game is refused', r.status === 404, r.status);
  r = await post('/game/divulge', { gameId, historyId: other.data.words[0].historyId }, session);
  check('...also for divulge', r.status === 404, r.status);
  await post('/game/complete', { gameId: other.data.gameId, timeRemaining: 0, reason: 'quit' }, side);

  section('Other difficulties');
  const hard = await post('/game/start', { difficulty: 'hardest', sessionId: side, timerEnabled: false }, side);
  const hardBands = (await Promise.all(hard.data.words.map((w: any) => questionRecord(w.historyId)))).map(q => q.band);
  check('hardest is band 5 words, with no risk word (nothing is harder)', hard.status === 200 && hard.data.band === 5 && hardBands.every(band => band === 5) && hard.data.words.every((w: any) => !w.risk), hardBands);
  const hardFirst = hard.data.words[0];
  r = await answer(hard.data.gameId, hardFirst.historyId, (await questionRecord(hardFirst.historyId)).correctIndex, side);
  check('a band 5 word scores 50: guests are scored like everyone else', r.data.pointsEarned === 50, r.data.pointsEarned);
  r = await post('/game/complete', { gameId: hard.data.gameId, timeRemaining: 0, reason: 'quit' }, side);
  check('ending a run banks it: reason quit, score 50, nothing missed', r.status === 200 && r.data.reason === 'quit' && r.data.finalScore === 50 && r.data.missedWords.length === 0 && r.data.bestStreak === 1, r.data);
  r = await post('/game/complete', { gameId: hard.data.gameId, timeRemaining: 0, reason: 'quit' }, side);
  check('ending it twice changes nothing', r.status === 200 && r.data.finalScore === 50, r.data);

  section('Guest settings from the device');
  const placeDomains: Array<{ lexdomain_id: number }> = await prisma.$queryRawUnsafe(
    `SELECT m.lexdomain_id FROM category_group_mappings m JOIN category_groups g ON g.id = m.group_id WHERE g.group_key = 'places_locations'`);
  const placeDomainIds = new Set(placeDomains.map(row => row.lexdomain_id));
  // The category and length of the word each question is about (not always its right answer)
  const subjectsOf = async (historyIds: number[]) => {
    const rows: Array<{ lexdomainid: number; letters: number }> = await prisma.$queryRawUnsafe(
      `SELECT sy.lexdomainid, length(w.lemma)::int AS letters
         FROM wordigo_history h
         JOIN senses s ON s.senseid = COALESCE(h.prompt_senseid, h.senseid)
         JOIN synsets sy ON sy.synsetid = s.synsetid
         JOIN words w ON w.wordid = s.wordid
        WHERE h."wordigo_history_ID" = ANY($1::int[])`, historyIds);
    return rows;
  };
  const domainsOf = async (historyIds: number[]) => (await subjectsOf(historyIds)).map(row => row.lexdomainid);
  const lengthsOf = async (historyIds: number[]) => (await subjectsOf(historyIds)).map(row => row.letters);

  const filtered = await post('/game/start', {
    difficulty: 'medium', sessionId: side, timerEnabled: false,
    settings: { categories: ['places_locations'], wordLengthFilter: 'short' },
  }, side);
  let filteredDomains = await domainsOf(filtered.data.words.map((w: any) => w.historyId));
  check('Word Categories from the device are honoured', filtered.status === 200 && filtered.data.words.length === 10 && filteredDomains.every(id => placeDomainIds.has(id)), filteredDomains);
  let filteredLengths = await lengthsOf(filtered.data.words.map((w: any) => w.historyId));
  check('...and so is the word length', filteredLengths.length === 10 && filteredLengths.every(letters => letters <= 7), filteredLengths);
  const filteredBatch = await post('/game/fetch-next-batch', { gameId: filtered.data.gameId, batchSize: 5 }, side);
  filteredDomains = await domainsOf(filteredBatch.data.words.map((w: any) => w.historyId));
  filteredLengths = await lengthsOf(filteredBatch.data.words.map((w: any) => w.historyId));
  check('later batches keep the same filters', filteredBatch.data.words.length === 5 && filteredDomains.every(id => placeDomainIds.has(id)) && filteredLengths.every(letters => letters <= 7), filteredLengths);
  await post('/game/complete', { gameId: filtered.data.gameId, timeRemaining: 0, reason: 'quit' }, side);

  const junk = await post('/game/start', {
    difficulty: 'medium', sessionId: side, timerEnabled: false,
    settings: { categories: ['no_such_group', 42, null], wordLengthFilter: 'enormous' }, startBand: 'high',
  }, side);
  check('nonsense settings are ignored, the game starts unfiltered', junk.status === 200 && junk.data.words.length === 10 && junk.data.band === 3, { status: junk.status, band: junk.data?.band });
  await post('/game/complete', { gameId: junk.data.gameId, timeRemaining: 0, reason: 'quit' }, side);

  const guestAdaptive = await post('/game/start', { difficulty: 'adaptive', sessionId: side, timerEnabled: false, startBand: 4 }, side);
  const guestAdaptiveBands = (await Promise.all(guestAdaptive.data.words.map((w: any) => questionRecord(w.historyId)))).map(q => q.band);
  check('a guest can play adaptive, starting at the band their device remembers', guestAdaptive.status === 200 && guestAdaptive.data.adaptive === true && guestAdaptive.data.band === 4 && guestAdaptive.data.words.every((w: any, i: number) => guestAdaptiveBands[i] === (w.risk ? 5 : 4)), { band: guestAdaptive.data.band, guestAdaptiveBands });
  const outOfRange = await post('/game/start', { difficulty: 'adaptive', sessionId: side, timerEnabled: false, startBand: 99 }, side);
  check('an out-of-range start band is clamped', outOfRange.data.band === 5, outOfRange.data.band);
  const fixedIgnoresBand = await post('/game/start', { difficulty: 'easy', sessionId: side, timerEnabled: false, startBand: 5 }, side);
  check('a start band does not override a fixed difficulty', fixedIgnoresBand.data.band === 1 && fixedIgnoresBand.data.adaptive === false, fixedIgnoresBand.data.band);
  for (const started of [guestAdaptive, outOfRange, fixedIgnoresBand]) {
    await post('/game/complete', { gameId: started.data.gameId, timeRemaining: 0, reason: 'quit' }, side);
  }

  section('More words');
  const batch = await post('/game/fetch-next-batch', { gameId, batchSize: 5 }, session);
  const batchLeaks = LEAKY_KEYS.filter(key => batch.text.includes(`"${key}"`));
  check('next batch has the same answer-free shape', batch.status === 200 && batch.data.words.length === 5 && batchLeaks.length === 0 && batch.data.words.every((w: any) => w.risk
    // A risk word is only an offer: a band above, and nothing of the question
    ? w.definitions.length === 0 && w.band === 4
    : w.definitions.length === 4 && w.band === 3), { status: batch.status, batchLeaks });

  section('Strike out');
  r = await answer(gameId, w5.historyId, (positions[5] + 2) % 4);
  check('second strike', r.status === 200 && r.data.strikes === 2 && r.data.gameOver === false, r.data);
  r = await answer(gameId, w6.historyId, (positions[6] + 3) % 4);
  check('third strike ends the game with results', r.status === 200 && r.data.strikes === 3 && r.data.gameOver === true && !!r.data.gameResults, r.text);
  check('...and still says which definition was right, so it can be shown first', r.data.correctIndex === positions[6], r.data.correctIndex);
  const final = r.data.gameResults;
  check('results: 4 right of 7 answered, the banked score, best streak 2', final.correctWords === 4 && final.wordsCompleted === 7 && final.finalScore === expectedScore && final.reason === 'strikes' && final.bestStreak === 2, final);
  // The list names the word each question was about. For "which word is this?" the browser was
  // never sent that word, so it is recognised by the definition that was the question.
  const missedQuestions = [w2, w5, w6];
  check('results list the three missed words, in order', final.missedWords.length === 3 && final.missedWords.every((m: any, i: number) => {
    const word = missedQuestions[i];
    if (m.questionType !== word.type) return false;
    return word.type === 'word' ? m.definition === word.prompt : String(m.word).toLowerCase() === String(word.word).toLowerCase();
  }), final.missedWords.map((m: any) => m.word));
  check('each missed word has its definition, and what was picked instead', final.missedWords.every((m: any, i: number) => {
    const word = missedQuestions[i];
    const offered = (text: unknown) => typeof text === 'string' && word.definitions.includes(text);
    if (typeof m.definition !== 'string' || m.definition.length === 0) return false;
    switch (word.type) {
      // Options were words: the right word and the one picked are both among them
      case 'word': return offered(m.word) && offered(m.chosenWord) && m.word !== m.chosenWord;
      case 'antonym': return offered(m.answerWord) && offered(m.chosenWord) && m.answerWord !== m.chosenWord;
      // Options were definitions: the one that is not a meaning, and the real meaning picked instead
      case 'not_meaning': return offered(m.answerDefinition) && offered(m.chosenDefinition) && m.answerDefinition !== m.chosenDefinition;
      default: return offered(m.definition) && offered(m.chosenDefinition) && m.definition !== m.chosenDefinition && typeof m.chosenWord === 'string' && m.chosenWord.length > 0;
    }
  }), final.missedWords);

  r = await answer(gameId, w6.historyId, (positions[6] + 3) % 4);
  check('repeating the last answer returns the game-over result again', r.status === 200 && r.data.gameOver === true && r.data.gameResults?.finalScore === expectedScore && r.data.correctIndex === positions[6], r.text);
  r = await answer(gameId, words[7].historyId, 0);
  check('no more answers after the game is over', r.status === 409, r.status);
  r = await post('/game/winnow', { gameId, historyId: words[7].historyId }, session);
  check('no hints after the game is over', r.status === 409, r.status);
  r = await post('/game/divulge', { gameId, historyId: w6.historyId }, session);
  check('the last word can still be revealed after game over', r.status === 200 && r.data.options.length === 4, r.status);
  game = await prisma.wordigo_games.findUniqueOrThrow({ where: { id: gameId } });
  check('game closed once: failed, score banked', game.gameStatus === 'failed' && game.finalScore === expectedScore, { status: game.gameStatus, score: game.finalScore });

  section('Old clients');
  const old = await post('/game/start', { difficulty: 'medium', sessionId: session, timerEnabled: false, collections: ['people', 'places'] }, session);
  check('a leftover "collections" field is ignored, the game starts normally', old.status === 200 && old.data.words.length === 10, old.status);
  await post('/game/complete', { gameId: old.data.gameId, timeRemaining: 0, reason: 'quit' }, session);
});

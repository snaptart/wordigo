/**
 * Rule checks for placement, risk words, packs, the lexicon and the
 * vocabulary estimate.
 *
 *   npm run check:extras                               guests only, http://localhost:3000/api
 *   npm run check:extras -- claudetest1                also the account side
 *   npm run check:extras -- claudetest1 http://localhost:3000/api
 *
 * Guests are played over HTTP against a running API. The account part is
 * played through the services directly (no login) and only ever as
 * `testuser` or an account whose name starts `claudetest` or `localtest`; it
 * adds a few games to that account and restores its adaptive level.
 *
 * The script and the API must use the same database.
 */

import { prisma, section, check, note, run, questionRecord } from './support';
import { startGame, submitWordAnswer, completeGame } from '../../src/services/gameService';
import { getLexicon } from '../../src/services/lexiconService';
import { getPackSenseIds } from '../../src/services/packService';
import { getUserPreferences, saveAdaptiveBand } from '../../src/services/userPreferencesService';
import { PLACEMENT_BANDS } from '../../src/game/placement';
import { streakBonus } from '../../src/game/scoring';

const args = process.argv.slice(2);
const base = args.find(arg => arg.startsWith('http')) || 'http://localhost:3000/api';
const username = args.find(arg => !arg.startsWith('http'));

async function call(method: 'GET' | 'POST', path: string, sessionId: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: any = await response.json().catch(() => ({}));
  return { status: response.status, data: json.data, error: json.error as string | undefined, text: JSON.stringify(json) };
}

const post = (path: string, body: unknown, sessionId: string) => call('POST', path, sessionId, body);
const get = (path: string, sessionId: string) => call('GET', path, sessionId);
const answer = (gameId: number, historyId: number, selectedIndex: number, sessionId: string) =>
  post('/game/submit-word', { gameId, historyId, selectedIndex }, sessionId);

run(async () => {
  const stamp = Date.now();

  // ------------------------------------------------------------ placement

  section('Placement');
  const placing = `session_placement_${stamp}`;
  const placement = await post('/game/start', { mode: 'placement', sessionId: placing }, placing);
  check('placement starts with no difficulty needed', placement.status === 200 && placement.data.mode === 'placement', placement.text.slice(0, 160));
  const placementWords: any[] = placement.data.words;
  check('five words, one from each band, easiest first', JSON.stringify(placementWords.map(word => word.band)) === JSON.stringify(PLACEMENT_BANDS), placementWords.map(word => word.band));
  check('all the classic kind, with no hints and no clock', placementWords.every(word => word.type === 'definition' && !word.risk) && placement.data.hintsRemaining === 0 && placement.data.endsAt === null);

  let r = await post('/game/winnow', { gameId: placement.data.gameId, historyId: placementWords[0].historyId }, placing);
  check('no hints in placement', r.status === 409, r.status);
  r = await post('/game/divulge', { gameId: placement.data.gameId, historyId: placementWords[0].historyId }, placing);
  check('no looking first', r.status === 409, r.status);
  r = await post('/game/fetch-next-batch', { gameId: placement.data.gameId }, placing);
  check('no extra words', r.status === 409, r.status);

  const placementRecords = await Promise.all(placementWords.map(word => questionRecord(word.historyId)));
  // Right, wrong, wrong, wrong, right: three misses must not end it
  const plan = [true, false, false, false, true];
  let endedEarly = false;
  for (let i = 0; i < 5; i++) {
    const index = plan[i] ? placementRecords[i].correctIndex : (placementRecords[i].correctIndex + 1) % 4;
    r = await answer(placement.data.gameId, placementWords[i].historyId, index, placing);
    if (i < 4 && r.data?.gameOver) endedEarly = true;
  }
  check('three wrong answers do not end placement', !endedEarly);
  check('the fifth answer ends it, with the results', r.status === 200 && r.data.gameOver === true && r.data.reason === 'completed' && !!r.data.gameResults, r.text.slice(0, 200));
  check('the level is one per right answer: two right starts at 2', r.data.gameResults?.placement?.band === 2, r.data.gameResults?.placement);

  const skipping = `session_placement_skip_${stamp}`;
  const skipped = await post('/game/start', { mode: 'placement', sessionId: skipping }, skipping);
  r = await post('/game/complete', { gameId: skipped.data.gameId, reason: 'quit' }, skipping);
  check('placement left unfinished finds no level', r.status === 200 && r.data.placement === undefined, r.data?.placement);

  r = await get('/placement', placing);
  check('a guest\'s device decides for itself whether placement is needed', r.status === 200 && r.data.needed === null, r.data);

  // ------------------------------------------------------------ risk words

  section('Risk words');
  let offer: any = null;
  let riskGame: any = null;
  let riskSession = '';
  let endlessStarts = 0;
  for (let attempt = 0; attempt < 30 && !offer; attempt++) {
    const session = `session_risk_${stamp}_${attempt}`;
    const started = await post('/game/start', { difficulty: 'medium', mode: 'endless', sessionId: session }, session);
    endlessStarts++;
    const found = started.data.words.find((word: any) => word.risk);
    if (found) {
      offer = found;
      riskGame = started.data;
      riskSession = session;
    } else {
      await post('/game/complete', { gameId: started.data.gameId, reason: 'quit' }, session);
    }
  }
  note(`a risk word came up after ${endlessStarts} endless game(s)`);
  check('an endless run sometimes offers a risk word', !!offer);

  if (offer) {
    const position = riskGame.words.indexOf(offer);
    check('the offer says only what is at stake: no word, no options', offer.word === '' && offer.definitions.length === 0 && offer.prompt === undefined && offer.pronunciation === undefined && offer.risk.multiplier === 3 && offer.risk.taken === false, offer);
    check('it is a word from the band above the game\'s', offer.band === riskGame.band + 1, { word: offer.band, game: riskGame.band });
    check('it does not come among the first three words', position >= 3, position);
    check('a batch holds at most one', riskGame.words.filter((word: any) => word.risk).length === 1);

    let row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: offer.historyId } });
    check('the server holds it as offered, at triple points', row.riskState === 'offered' && row.multiplier === 3, { state: row.riskState, multiplier: row.multiplier });

    r = await answer(riskGame.gameId, offer.historyId, 0, riskSession);
    check('it cannot be answered before it is taken', r.status === 409, r.status);
    r = await post('/game/divulge', { gameId: riskGame.gameId, historyId: offer.historyId }, riskSession);
    check('...nor looked at', r.status === 409, r.status);

    r = await get('/game/current?mode=endless', riskSession);
    const resumedOffer = r.data.game?.words.find((word: any) => word.historyId === offer.historyId);
    check('after a refresh it is still only an offer', !!resumedOffer && resumedOffer.word === '' && resumedOffer.definitions.length === 0 && resumedOffer.risk?.taken === false, resumedOffer);

    r = await post('/game/risk', { gameId: riskGame.gameId, historyId: offer.historyId, accept: true }, `session_stranger_${stamp}`);
    check('another session cannot take it', r.status === 403, r.status);
    r = await post('/game/risk', { gameId: riskGame.gameId, historyId: offer.historyId }, riskSession);
    check('taking or passing must be said outright', r.status === 400, r.status);

    r = await post('/game/risk', { gameId: riskGame.gameId, historyId: offer.historyId, accept: true }, riskSession);
    const taken = r.data?.word;
    check('taking it sends the question', r.status === 200 && !!taken && taken.word.length > 0 && taken.definitions.length === 4 && taken.risk?.taken === true && taken.historyId === offer.historyId, r.text.slice(0, 200));
    r = await post('/game/risk', { gameId: riskGame.gameId, historyId: offer.historyId, accept: false }, riskSession);
    check('once taken it cannot be passed on', r.status === 409, r.status);

    const riskRecord = await questionRecord(offer.historyId);
    r = await answer(riskGame.gameId, offer.historyId, riskRecord.correctIndex, riskSession);
    const expected = 3 * riskRecord.band * (10 + streakBonus(r.data.streak));
    check('a right answer scores three times the word\'s points', r.status === 200 && r.data.correct === true && r.data.pointsEarned === expected, { got: r.data.pointsEarned, expected });
    await post('/game/complete', { gameId: riskGame.gameId, reason: 'quit' }, riskSession);
  }

  // Passing on one
  let passed = false;
  for (let attempt = 0; attempt < 30 && !passed; attempt++) {
    const session = `session_risk_pass_${stamp}_${attempt}`;
    const started = await post('/game/start', { difficulty: 'easy', mode: 'endless', sessionId: session }, session);
    const found = started.data.words.find((word: any) => word.risk);
    if (found) {
      const before = await prisma.wordigo_games.findUniqueOrThrow({ where: { id: started.data.gameId } });
      r = await post('/game/risk', { gameId: started.data.gameId, historyId: found.historyId, accept: false }, session);
      const after = await prisma.wordigo_games.findUniqueOrThrow({ where: { id: started.data.gameId } });
      const gone = await prisma.wordigo_history.findUnique({ where: { wordigoHistoryID: found.historyId } });
      check('passing on it removes the word at no cost', r.status === 200 && r.data.word === null && gone === null && after.totalWords === before.totalWords - 1 && after.wordsCompleted === 0, { status: r.status, total: [before.totalWords, after.totalWords] });
      r = await post('/game/risk', { gameId: started.data.gameId, historyId: found.historyId, accept: true }, session);
      check('a word passed on cannot be taken after all', r.status === 404 || r.status === 409, r.status);
      passed = true;
    }
    await post('/game/complete', { gameId: started.data.gameId, reason: 'quit' }, session);
  }
  check('a risk word was passed on', passed);

  // Not in a sprint, where there is no time to weigh it, nor at the top band
  let riskElsewhere = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const session = `session_risk_none_${stamp}_${attempt}`;
    const sprint = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: 60, sessionId: session }, session);
    riskElsewhere += sprint.data.words.filter((word: any) => word.risk).length;
    await post('/game/complete', { gameId: sprint.data.gameId, reason: 'quit' }, session);
    const hardest = await post('/game/start', { difficulty: 'hardest', mode: 'endless', sessionId: session }, session);
    riskElsewhere += hardest.data.words.filter((word: any) => word.risk).length;
    await post('/game/complete', { gameId: hardest.data.gameId, reason: 'quit' }, session);
  }
  check('no risk words in a sprint, or at the hardest band (nothing is harder)', riskElsewhere === 0, riskElsewhere);

  // ------------------------------------------------------------ packs

  section('Packs and themed runs');
  const packSession = `session_pack_${stamp}`;
  r = await get('/packs', packSession);
  const packs: any[] = r.data?.packs ?? [];
  note(packs.map(pack => `${pack.key} ${pack.words}`).join(', '));
  check('there are at least three themed runs, each with enough words', r.status === 200 && packs.filter(pack => pack.kind === 'theme' && pack.words >= 10).length >= 3, packs.length);
  check('none is locked', packs.every(pack => pack.premium === false));

  const chosen = packs[0];
  const pack = await post('/game/start', { mode: 'pack', packKey: chosen.key, sessionId: packSession }, packSession);
  check('a pack starts like a mode, with no difficulty needed', pack.status === 200 && pack.data.mode === 'pack', pack.text.slice(0, 160));
  const packWords: any[] = pack.data.words;
  check('it asks up to twenty of its words, all at once', packWords.length === chosen.runLength && packWords.length <= 20, packWords.length);
  check('easiest first', packWords.every((word, i) => i === 0 || packWords[i - 1].band <= word.band), packWords.map(word => word.band));
  check('all the classic kind, with no risk words', packWords.every(word => word.type === 'definition' && !word.risk));

  const packSenses = new Set(await getPackSenseIds(chosen.key));
  const packRows = await prisma.wordigo_history.findMany({ where: { wordigoGameID: pack.data.gameId } });
  check('every word it asks is on the pack\'s list', packRows.length === packWords.length && packRows.every(row => packSenses.has(row.senseid)), packRows.filter(row => !packSenses.has(row.senseid)).length);
  const packGame = await prisma.wordigo_games.findUniqueOrThrow({ where: { id: pack.data.gameId } });
  check('the game records which pack it is', packGame.pack_key === chosen.key, packGame.pack_key);

  r = await post('/game/fetch-next-batch', { gameId: pack.data.gameId }, packSession);
  check('a pack\'s words are fixed', r.status === 409, r.status);
  r = await get('/game/current?mode=pack', packSession);
  check('a refresh finds the run, and says which pack', r.data.game?.gameId === pack.data.gameId && r.data.game.packKey === chosen.key, r.text.slice(0, 120));
  r = await post('/game/start', { mode: 'pack', packKey: 'no-such-pack', sessionId: packSession }, packSession);
  check('an unknown pack is refused', r.status === 400, r.status);
  r = await post('/game/complete', { gameId: pack.data.gameId, reason: 'quit' }, packSession);

  // ------------------------------------------------------------ lexicon (guest)

  section('Lexicon and vocabulary');
  const reader = `session_lexicon_${stamp}`;
  const reading = await post('/game/start', { difficulty: 'medium', mode: 'endless', sessionId: reader }, reader);
  const firstWord = reading.data.words[0];
  const firstRecord = await questionRecord(firstWord.historyId);
  r = await answer(reading.data.gameId, firstWord.historyId, firstRecord.correctIndex, reader);
  const entry = r.data?.entry;
  check('a guest\'s answer comes back with the word for their lexicon', !!entry && entry.word.toLowerCase() === firstWord.word.toLowerCase() && firstWord.definitions.includes(entry.definition) && Number.isInteger(entry.senseId), entry);
  await post('/game/complete', { gameId: reading.data.gameId, reason: 'quit' }, reader);

  r = await post('/vocabulary/estimate', { bands: [{ band: 1, answered: 4, right: 4 }] }, reader);
  check('too few answers: no figure yet, and it says how many more are needed', r.status === 200 && r.data.ready === false && r.data.estimate === 0 && r.data.answersNeeded === 26 && r.data.shareText === undefined, r.data);
  r = await post('/vocabulary/estimate', { bands: [1, 2, 3, 4, 5].map(band => ({ band, answered: 20, right: band <= 3 ? 20 : 5 })) }, reader);
  check('with enough answers there is a rounded figure, short of the whole', r.status === 200 && r.data.ready === true && r.data.estimate > 0 && r.data.estimate < r.data.outOf && r.data.estimate % 500 === 0, { estimate: r.data.estimate, outOf: r.data.outOf });
  check('the text to share calls it a rough estimate', typeof r.data.shareText === 'string' && /rough estimate/.test(r.data.shareText), r.data.shareText);
  r = await post('/vocabulary/estimate', { bands: [{ band: 9, answered: 50, right: 50 }, { band: 2, answered: 5, right: 50 }, 'nonsense'] }, reader);
  check('malformed counts are ignored, not trusted', r.status === 200 && r.data.ready === false && r.data.answered === 0, r.data);
  r = await get('/lexicon', reader);
  check('the server-side lexicon needs an account', r.status === 401, r.status);

  r = await get('/ranks', reader);
  const ladder: any[] = r.data?.ranks ?? [];
  check('the ladder of ranks starts at nothing and climbs', r.status === 200 && ladder.length >= 5 && ladder[0].from === 0 && ladder.every((rank, i) => i === 0 || rank.from > ladder[i - 1].from), ladder.map(rank => rank.from));

  // ------------------------------------------------------------ the account side

  if (!username) {
    note('No test account given: the account checks were not run.');
    return;
  }

  if (!/^(testuser$|claudetest|localtest)/.test(username)) {
    console.log(`"${username}" is not a test account; not running the account checks.`);
    process.exit(3);
  }

  const user = await prisma.users.findUnique({ where: { username } });
  if (!user) {
    console.log(`No account called "${username}"; not running the account checks.`);
    process.exit(3);
  }

  section(`Signed in as ${username}`);
  const me = { userId: user.id, sessionId: `session_extras_account_${stamp}` };
  const bandBefore = (await getUserPreferences(user.id)).adaptiveDifficultyData?.currentBand ?? 1;
  const pointsBefore = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;

  // Placement: everything right puts the account at the top, and earns nothing
  const placed = await startGame({ difficulty: 'placement', mode: 'placement', userId: user.id, sessionId: me.sessionId });
  let last: any;
  for (const word of placed.words) {
    const record = await questionRecord(word.historyId);
    last = await submitWordAnswer({ gameId: placed.gameId, historyId: word.historyId, selectedIndex: record.correctIndex }, me);
  }
  check('placement ends on its fifth word with the level it found', last.gameOver === true && last.gameResults?.placement?.band === 5, last.gameResults?.placement);
  const bandAfter = (await getUserPreferences(user.id)).adaptiveDifficultyData?.currentBand;
  check('the account\'s adaptive games now start at that level', bandAfter === 5, bandAfter);
  const pointsAfterPlacement = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;
  check('placement adds nothing to the all-time total', pointsAfterPlacement === pointsBefore, pointsAfterPlacement - pointsBefore);
  check('the words answered had no hints to earn', last.hintsRemaining === 0, last.hintsRemaining);
  await saveAdaptiveBand(user.id, bandBefore);

  // The lexicon: two right and one wrong
  const game = await startGame({ difficulty: 'medium', mode: 'endless', userId: user.id, sessionId: me.sessionId });
  const ordinary = game.words.filter(word => !word.risk).slice(0, 3);
  const subjects: number[] = [];
  for (let i = 0; i < ordinary.length; i++) {
    const record = await questionRecord(ordinary[i].historyId);
    const row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: ordinary[i].historyId } });
    subjects.push(row.promptSenseId ?? row.senseid);
    const answered = await submitWordAnswer({
      gameId: game.gameId,
      historyId: ordinary[i].historyId,
      selectedIndex: i < 2 ? record.correctIndex : (record.correctIndex + 1) % 4,
    }, me);
    if (i === 0) check('an account\'s answer carries no lexicon entry: the server already has it', answered.entry === undefined, answered.entry);
  }
  await completeGame({ gameId: game.gameId, reason: 'quit' }, me);

  const lexicon = await getLexicon(user.id, { limit: 100 });
  const mine = subjects.map(senseId => lexicon.words.find(word => word.senseId === senseId));
  check('the words just met are in the lexicon, latest first', mine.every(Boolean) && lexicon.words[0].senseId === subjects[2], mine.map(word => word?.word));
  check('each says whether the last answer was right', mine[0]?.lastRight === true && mine[1]?.lastRight === true && mine[2]?.lastRight === false, mine.map(word => word?.lastRight));
  check('the counts add up', lexicon.summary.met === lexicon.summary.known + lexicon.summary.missed && lexicon.summary.met >= 3, lexicon.summary);
  const missedOnly = await getLexicon(user.id, { filter: 'missed', limit: 100 });
  check('"missed" lists only words last answered wrong', missedOnly.words.every(word => !word.lastRight) && missedOnly.words.some(word => word.senseId === subjects[2]) && missedOnly.pagination.total === lexicon.summary.missed, missedOnly.pagination);
  const knownOnly = await getLexicon(user.id, { filter: 'known', limit: 100 });
  check('"known" lists only words last answered right', knownOnly.words.every(word => word.lastRight) && knownOnly.pagination.total === lexicon.summary.known, knownOnly.pagination);
});

/**
 * Timed-mode rule checks: sprint and the daily challenge.
 *
 *   npm run check:timed                               guests only, http://localhost:3000/api
 *   npm run check:timed -- claudetest1                also the leaderboard, as a test account
 *   npm run check:timed -- claudetest1 http://localhost:3000/api
 *
 * Guests are played over HTTP against a running API. The clock is the
 * server's, so "time is up" is tested by moving a game's deadline into the
 * past in the database. The account part is played through the game service
 * directly (no login) and only ever as `testuser` or an account whose name
 * starts `claudetest` or `localtest`; it first deletes that account's own
 * daily game for today, so the check can be run more than once a day.
 *
 * The script and the API must use the same database.
 */

import { prisma, section, check, note, run, questionRecord } from './support';
import { startGame, submitWordAnswer, winnowWord, completeGame, GameError } from '../../src/services/gameService';
import { getLeaderboard, getDailyStatus } from '../../src/services/dailyService';
import { DAILY_BAND_PLAN, utcDateKey, dateFromKey } from '../../src/game/daily';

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

/** Move a game's deadline: negative is in the past. */
async function setTimeLeft(gameId: number, milliseconds: number) {
  await prisma.wordigo_games.update({
    where: { id: gameId },
    data: { ends_at: new Date(Date.now() + milliseconds) },
  });
}

const gameRow = (gameId: number) => prisma.wordigo_games.findUniqueOrThrow({ where: { id: gameId } });

run(async () => {
  const stamp = Date.now();
  const sprinter = `session_sprint_${stamp}`;
  const side = `session_sprint_side_${stamp}`;
  const striker = `session_sprint_strikes_${stamp}`;

  // ---------------------------------------------------------------- sprint

  section('Sprint: starting');
  let r = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: 90, sessionId: sprinter }, sprinter);
  check('a length that is not on offer is refused', r.status === 400, r.text);
  r = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: '60', sessionId: sprinter }, sprinter);
  check('a length sent as text is refused', r.status === 400, r.status);

  const started = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: 60, sessionId: sprinter }, sprinter);
  check('a one-minute sprint starts', started.status === 200 && started.data.mode === 'sprint', started.text.slice(0, 200));
  const sprint = started.data;
  const clock = (new Date(sprint.endsAt).getTime() - new Date(sprint.serverNow).getTime()) / 1000;
  check('the reply carries the deadline and the server time, a minute apart', clock > 58 && clock <= 60, clock);
  check('ten words, band 3, not adaptive', sprint.words.length === 10 && sprint.band === 3 && sprint.adaptive === false, { words: sprint.words.length, band: sprint.band });
  let row = await gameRow(sprint.gameId);
  check('the server recorded when the clock started and when it ends', !!row.started_at && !!row.ends_at && row.ends_at.getTime() - row.started_at.getTime() === 60000, { started: row.started_at, ends: row.ends_at });

  const defaulted = await post('/game/start', { difficulty: 'adaptive', mode: 'sprint', sessionId: side, startBand: 4 }, side);
  const defaultClock = (new Date(defaulted.data.endsAt).getTime() - new Date(defaulted.data.serverNow).getTime()) / 1000;
  check('with no length given a sprint is two minutes', defaulted.status === 200 && defaultClock > 118 && defaultClock <= 120, defaultClock);
  check('a sprint can be adaptive, from the band the device remembers', defaulted.data.adaptive === true && defaulted.data.band === 4, { adaptive: defaulted.data.adaptive, band: defaulted.data.band });

  section('Sprint: playing against the clock');
  const q = await Promise.all(sprint.words.map((w: any) => questionRecord(w.historyId)));
  r = await answer(sprint.gameId, sprint.words[0].historyId, q[0].correctIndex, sprinter);
  check('an answer in time is scored', r.status === 200 && r.data.correct === true && r.data.pointsEarned === 10 * q[0].band && !r.data.expired, r.text);
  const scoreInTime = r.data.sessionScore;

  r = await post('/game/fetch-next-batch', { gameId: sprint.gameId, batchSize: 5 }, sprinter);
  check('more words can be fetched while the clock runs', r.status === 200 && r.data.words.length === 5, r.text.slice(0, 120));

  r = await get('/game/current?mode=sprint', sprinter);
  check('a refresh finds the sprint, with its deadline unchanged', r.status === 200 && r.data.game?.gameId === sprint.gameId && r.data.game.endsAt === sprint.endsAt && typeof r.data.game.serverNow === 'string', r.text.slice(0, 200));
  r = await get('/game/current?mode=endless', sprinter);
  check('it is not offered as an endless run', r.status === 200 && r.data.game === null, r.text.slice(0, 120));

  await setTimeLeft(sprint.gameId, -500);
  r = await answer(sprint.gameId, sprint.words[1].historyId, q[1].correctIndex, sprinter);
  check('an answer half a second late is still taken (it was on its way)', r.status === 200 && r.data.correct === true && !r.data.expired && r.data.gameOver === false, r.text.slice(0, 200));
  const scoreAtTheBell = r.data.sessionScore;
  check('...and scored', scoreAtTheBell > scoreInTime, { scoreInTime, scoreAtTheBell });

  r = await post('/game/winnow', { gameId: sprint.gameId, historyId: sprint.words[2].historyId }, sprinter);
  check('no hint once time is up', r.status === 409 && r.error === 'Time is up', r.text);
  r = await post('/game/divulge', { gameId: sprint.gameId, historyId: sprint.words[2].historyId }, sprinter);
  check('no looking at an unanswered word once time is up', r.status === 409 && r.error === 'Time is up', r.text);
  r = await post('/game/fetch-next-batch', { gameId: sprint.gameId }, sprinter);
  check('no more words once time is up', r.status === 409 && r.error === 'Time is up', r.text);

  await setTimeLeft(sprint.gameId, -5000);
  r = await answer(sprint.gameId, sprint.words[2].historyId, q[2].correctIndex, sprinter);
  check('an answer five seconds late is not counted', r.status === 200 && r.data.expired === true && r.data.correct === false && r.data.pointsEarned === 0, r.text.slice(0, 200));
  check('the reply ends the game on time, with the results', r.data.gameOver === true && r.data.reason === 'timeout' && r.data.gameResults?.reason === 'timeout', { reason: r.data.reason, results: r.data.gameResults?.reason });
  check('the late answer gave nothing away', r.data.correctIndex === -1, r.data.correctIndex);
  check('the score is what it was when time ran out', r.data.sessionScore === scoreAtTheBell && r.data.gameResults.finalScore === scoreAtTheBell && r.data.gameResults.wordsCompleted === 2, { score: r.data.sessionScore, final: r.data.gameResults?.finalScore });
  row = await gameRow(sprint.gameId);
  check('the game is closed as completed, on time, with nothing left on the clock', row.gameStatus === 'completed' && row.failReason === 'timeout' && row.timeRemaining === 0 && row.finalScore === scoreAtTheBell, { status: row.gameStatus, reason: row.failReason, left: row.timeRemaining });
  r = await answer(sprint.gameId, sprint.words[3].historyId, 0, sprinter);
  check('nothing more is accepted', r.status === 409, r.status);
  r = await post('/game/complete', { gameId: sprint.gameId, reason: 'completed' }, sprinter);
  check('asking for the results again gives the same ones', r.status === 200 && r.data.reason === 'timeout' && r.data.finalScore === scoreAtTheBell && r.data.mode === 'sprint', r.text.slice(0, 200));

  section('Sprint: what a client cannot claim');
  r = await post('/game/complete', { gameId: defaulted.data.gameId, reason: 'timeout' }, side);
  check('"time ran out" while it has not is recorded as ending the run', r.status === 200 && r.data.reason === 'quit' && r.data.timeRemaining > 100, { reason: r.data?.reason, left: r.data?.timeRemaining });
  const claimed = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: 60, sessionId: side }, side);
  r = await post('/game/complete', { gameId: claimed.data.gameId, reason: 'strikes' }, side);
  check('"struck out" cannot be claimed either', r.status === 200 && r.data.reason === 'quit' && r.data.strikes === 0, { reason: r.data?.reason });

  section('Sprint: a game nobody came back to');
  const left = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: 60, sessionId: side }, side);
  const leftQ = await questionRecord(left.data.words[0].historyId);
  await answer(left.data.gameId, left.data.words[0].historyId, leftQ.correctIndex, side);
  await setTimeLeft(left.data.gameId, -60000);
  r = await get('/game/current?mode=sprint', side);
  check('there is nothing to carry on', r.status === 200 && r.data.game === null, r.text.slice(0, 120));
  row = await gameRow(left.data.gameId);
  check('looking for it closed it on time and banked the score', row.gameStatus === 'completed' && row.failReason === 'timeout' && row.finalScore === 10 * leftQ.band, { status: row.gameStatus, reason: row.failReason, score: row.finalScore });

  section('Sprint: three strikes');
  const strikes = await post('/game/start', { difficulty: 'medium', mode: 'sprint', durationSeconds: 300, sessionId: striker }, striker);
  check('a five-minute sprint starts', strikes.status === 200, strikes.error);
  for (let i = 0; i < 3; i++) {
    const record = await questionRecord(strikes.data.words[i].historyId);
    r = await answer(strikes.data.gameId, strikes.data.words[i].historyId, (record.correctIndex + 1) % 4, striker);
  }
  check('the third wrong answer ends a sprint', r.data.gameOver === true && r.data.reason === 'strikes' && r.data.strikes === 3, r.text.slice(0, 160));
  row = await gameRow(strikes.data.gameId);
  check('it is recorded as struck out, with time left on the clock', row.gameStatus === 'failed' && row.failReason === 'strikes' && (row.timeRemaining ?? 0) > 280, { status: row.gameStatus, left: row.timeRemaining });

  // ---------------------------------------------------------------- daily

  const today = utcDateKey(new Date());
  const alice = `session_daily_a_${stamp}`;
  const bob = `session_daily_b_${stamp}`;
  const carol = `session_daily_c_${stamp}`;

  section('Daily: before playing');
  r = await get('/daily', alice);
  check('today is the UTC date, with the time to the next one', r.status === 200 && r.data.date === today && r.data.secondsUntilNext > 0 && r.data.secondsUntilNext <= 86400, r.text);
  check('not played yet', r.data.state === 'none' && r.data.result === undefined, r.data);

  section('Daily: the same game for everyone');
  const a = await post('/game/start', { mode: 'daily', sessionId: alice, settings: { wordLength: 'short' }, difficulty: 'easiest', startBand: 5, durationSeconds: 300 }, alice);
  check('the daily challenge starts with no difficulty needed', a.status === 200 && a.data.mode === 'daily', a.text.slice(0, 200));
  const dailyClock = (new Date(a.data.endsAt).getTime() - new Date(a.data.serverNow).getTime()) / 1000;
  check('two minutes on the clock, whatever length was asked for', dailyClock > 118 && dailyClock <= 120, dailyClock);
  check('all the day\'s words come at once, with no hints', a.data.words.length === DAILY_BAND_PLAN.length && a.data.hintsRemaining === 0, { words: a.data.words.length, hints: a.data.hintsRemaining });
  check('the bands climb as planned', a.data.words.every((w: any, i: number) => w.band === DAILY_BAND_PLAN[i]), a.data.words.map((w: any) => w.band));
  check('no word comes twice', new Set(a.data.words.map((w: any) => w.word)).size === a.data.words.length);

  const b = await post('/game/start', { mode: 'daily', sessionId: bob }, bob);
  const shape = (words: any[]) => JSON.stringify(words.map(w => [w.word, w.definitions]));
  check('a second player gets the same words in the same order', b.status === 200 && JSON.stringify(a.data.words.map((w: any) => w.word)) === JSON.stringify(b.data.words.map((w: any) => w.word)));
  check('...with the same four definitions in the same positions', shape(a.data.words) === shape(b.data.words));
  const stored = await prisma.daily_challenges.findUnique({ where: { date: dateFromKey(today) } });
  check('the day\'s questions are stored once, words and all', !!stored && Array.isArray(stored.questions) && (stored.questions as unknown[]).length === DAILY_BAND_PLAN.length && stored.sense_ids.length === DAILY_BAND_PLAN.length);

  section('Daily: one attempt');
  r = await post('/game/start', { mode: 'daily', sessionId: alice }, alice);
  check('a second start the same day is refused', r.status === 409, r.text);
  r = await get('/game/current?mode=daily', alice);
  check('a refresh finds the game in progress, clock unchanged', r.data.game?.gameId === a.data.gameId && r.data.game.endsAt === a.data.endsAt && r.data.game.words.length === DAILY_BAND_PLAN.length, r.text.slice(0, 160));
  r = await get('/daily', alice);
  check('the status says it is being played', r.data.state === 'playing', r.data);

  section('Daily: the same terms for everyone');
  const first = a.data.words[0];
  r = await post('/game/divulge', { gameId: a.data.gameId, historyId: first.historyId }, alice);
  check('no looking at a word before answering it', r.status === 409, r.text);
  r = await post('/game/winnow', { gameId: a.data.gameId, historyId: first.historyId }, alice);
  check('no hints', r.status === 409, r.text);
  r = await post('/game/fetch-next-batch', { gameId: a.data.gameId }, alice);
  check('no extra words', r.status === 409, r.text);
  r = await answer(a.data.gameId, first.historyId, 0, bob);
  check('another device cannot answer it', r.status === 403, r.status);

  section('Daily: playing and the result');
  const aq = await Promise.all(a.data.words.slice(0, 4).map((w: any) => questionRecord(w.historyId)));
  for (let i = 0; i < 3; i++) {
    r = await answer(a.data.gameId, a.data.words[i].historyId, aq[i].correctIndex, alice);
  }
  check('right answers score band x streak as in any game', r.data.correct === true && r.data.streak === 3 && r.data.sessionScore === 10 + 11 + 12, r.data);
  r = await answer(a.data.gameId, a.data.words[3].historyId, (aq[3].correctIndex + 1) % 4, alice);
  check('a wrong answer is a strike', r.data.correct === false && r.data.strikes === 1 && r.data.gameOver === false, r.data);
  r = await post('/game/divulge', { gameId: a.data.gameId, historyId: a.data.words[3].historyId }, alice);
  check('an answered word can be looked up', r.status === 200 && r.data.options.length === 4, r.status);

  const done = await post('/game/complete', { gameId: a.data.gameId, reason: 'quit' }, alice);
  check('ending it gives the results', done.status === 200 && done.data.mode === 'daily' && done.data.finalScore === 33 && done.data.reason === 'quit', done.text.slice(0, 200));
  check('the results say how each answer went, in order', JSON.stringify(done.data.sequence) === JSON.stringify([true, true, true, false]), done.data.sequence);
  const share: string = done.data.daily?.shareText ?? '';
  const lines = share.split('\n');
  note(share.replace(/\n/g, ' | '));
  check('the result to share is the date, the score, squares and a link', lines.length === 4
    && /^de\u00B7find\u00B7able daily, \d{1,2} [A-Z][a-z]{2} \d{4}$/.test(lines[0])
    && lines[1] === '33 points \u00B7 3 of 4 right \u00B7 best streak 3'
    && lines[2] === '\u{1F7E9}\u{1F7E9}\u{1F7E9}\u{1F7E5}'
    && /^https?:\/\/\S+\/daily$/.test(lines[3]), lines);
  const spoiled = a.data.words.map((w: any) => String(w.word).toLowerCase()).filter((word: string) => share.toLowerCase().split(/[^a-z]+/).includes(word));
  check('it names none of the day\'s words', spoiled.length === 0, spoiled);
  check('a guest has no place on the leaderboard', done.data.daily.rank === undefined && done.data.totalPointsAllTime === undefined, done.data.daily);

  r = await get('/daily', alice);
  check('the status now says done, with the result', r.data.state === 'done' && r.data.result?.score === 33 && r.data.result.shareText === share && r.data.result.rank === undefined, r.text.slice(0, 200));
  r = await post('/game/start', { mode: 'daily', sessionId: alice }, alice);
  check('and there is no second go', r.status === 409, r.status);
  r = await get('/game/current?mode=daily', alice);
  check('nothing to carry on', r.data.game === null, r.text.slice(0, 100));

  section('Daily: running out of time');
  const bq = await questionRecord(b.data.words[0].historyId);
  await answer(b.data.gameId, b.data.words[0].historyId, bq.correctIndex, bob);
  await setTimeLeft(b.data.gameId, -30000);
  r = await get('/daily', bob);
  check('a game left past its time is reported done, with its score', r.data.state === 'done' && r.data.result?.score === 10 && r.data.result.wordsCompleted === 1, r.text.slice(0, 200));
  row = await gameRow(b.data.gameId);
  check('...and closed on time', row.gameStatus === 'completed' && row.failReason === 'timeout' && row.finalScore === 10, { status: row.gameStatus, reason: row.failReason });

  section('Daily: answering every word');
  const c = await post('/game/start', { mode: 'daily', sessionId: carol }, carol);
  let last: any = null;
  let endedEarly = false;
  for (let i = 0; i < c.data.words.length; i++) {
    const record = await questionRecord(c.data.words[i].historyId);
    last = await answer(c.data.gameId, c.data.words[i].historyId, record.correctIndex, carol);
    if (last.data?.gameOver && i < c.data.words.length - 1) endedEarly = true;
  }
  check('the game runs until the last word', !endedEarly);
  check('the last word ends it, with the results', last.status === 200 && last.data.gameOver === true && last.data.reason === 'completed' && last.data.gameResults?.reason === 'completed' && last.data.gameResults.correctWords === DAILY_BAND_PLAN.length, last.text.slice(0, 200));
  row = await gameRow(c.data.gameId);
  check('it is closed as completed with time to spare', row.gameStatus === 'completed' && row.failReason === null && (row.timeRemaining ?? 0) > 0, { status: row.gameStatus, reason: row.failReason, left: row.timeRemaining });

  section('Daily: the leaderboard');
  r = await get('/daily/leaderboard', alice);
  const guestGames = [a.data.gameId, b.data.gameId, c.data.gameId];
  const onBoard = await prisma.challenge_completions.count({ where: { game_id: { in: guestGames } } });
  check('the leaderboard loads for today', r.status === 200 && r.data.date === today && Array.isArray(r.data.entries), r.text.slice(0, 160));
  check('guests\' games are not on it', onBoard === 0, onBoard);
  r = await get('/daily/leaderboard?date=2026-13-45', alice);
  check('a date that is not a date is refused', r.status === 400, r.status);
  r = await get('/daily/leaderboard?date=2999-01-01', alice);
  check('a day that has not come is refused', r.status === 400, r.status);
  r = await get('/daily/leaderboard?date=2020-01-01', alice);
  check('a day nobody played is an empty board', r.status === 200 && r.data.entries.length === 0 && r.data.players === 0, r.text.slice(0, 120));

  // ------------------------------------------------------- signed-in player

  if (!username) {
    note('No test account given: the signed-in leaderboard checks were not run.');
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

  section(`Daily: signed in as ${username}`);

  // Clear this test account's own game for today, so the check can be repeated
  const earlier = await prisma.wordigo_games.findMany({
    where: { userID: user.id, mode: 'daily', challenge_date: dateFromKey(today) },
    select: { id: true },
  });
  if (earlier.length > 0) {
    const ids = earlier.map(game => game.id);
    await prisma.challenge_completions.deleteMany({ where: { user_id: user.id, game_id: { in: ids } } });
    await prisma.wordigo_history.deleteMany({ where: { wordigoGameID: { in: ids } } });
    await prisma.wordigo_games.deleteMany({ where: { id: { in: ids }, userID: user.id } });
    note(`removed ${ids.length} earlier daily game(s) of this account for today`);
  }

  const me = { userId: user.id, sessionId: `session_daily_account_${stamp}` };
  const pointsBefore = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;

  const mine = await startGame({ difficulty: 'daily', mode: 'daily', userId: user.id, sessionId: me.sessionId });
  check('an account gets the same words as the guests', JSON.stringify(mine.words.map(w => w.word)) === JSON.stringify(a.data.words.map((w: any) => w.word)));
  check('and no hints, though it is signed in', mine.hintsRemaining === 0, mine.hintsRemaining);

  let refused = 0;
  try {
    await startGame({ difficulty: 'daily', mode: 'daily', userId: user.id, sessionId: 'session_another_device' });
  } catch (error) {
    if (error instanceof GameError) refused = error.status; else throw error;
  }
  check('one attempt per account, whatever the device', refused === 409, refused);

  let hintsAfter = -1;
  for (let i = 0; i < 2; i++) {
    const record = await questionRecord(mine.words[i].historyId);
    const answered = await submitWordAnswer({ gameId: mine.gameId, historyId: mine.words[i].historyId, selectedIndex: record.correctIndex }, me);
    hintsAfter = answered.hintsRemaining;
  }
  check('right answers earn no hints in the daily challenge', hintsAfter === 0, hintsAfter);
  let winnowRefused = 0;
  try {
    await winnowWord({ gameId: mine.gameId, historyId: mine.words[2].historyId }, me);
  } catch (error) {
    if (error instanceof GameError) winnowRefused = error.status; else throw error;
  }
  check('and a signed-in player cannot winnow in it', winnowRefused === 409, winnowRefused);
  const results = await completeGame({ gameId: mine.gameId, reason: 'quit' }, me);
  check('the result carries a place on the board', results.finalScore === 21 && typeof results.daily?.rank === 'number' && results.daily.rank >= 1, results.daily);

  const board = await getLeaderboard(today, user.id);
  const entry = board.entries.find(row => row.username === username);
  check('the account is on the day\'s leaderboard with its score', !!entry && entry.score === 21 && entry.correctWords === 2 && entry.wordsCompleted === 2 && entry.isYou === true, entry);
  check('the board knows which row is the caller\'s', board.you?.rank === entry?.rank && board.you?.score === 21, board.you);
  check('entries are in order, best first', board.entries.every((row, i) => i === 0 || board.entries[i - 1].score >= row.score));
  const asStranger = await getLeaderboard(today);
  check('to anyone else no row is marked as theirs', asStranger.entries.every(row => !row.isYou) && asStranger.you === undefined);

  const completions = await prisma.challenge_completions.count({ where: { user_id: user.id, game_id: mine.gameId } });
  check('the score was written to the board once', completions === 1, completions);
  const pointsAfter = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;
  check('and added to the all-time total once', pointsAfter - pointsBefore === 21, pointsAfter - pointsBefore);

  const status = await getDailyStatus({ userId: user.id });
  check('the status is done, with the rank', status.state === 'done' && status.result?.rank === entry?.rank && status.players >= 1, status);
});

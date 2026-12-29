/**
 * Rule checks for review, personal bests, the weekly and all-time
 * leaderboards, usage counts, and the features that wait on a key (Google
 * sign-in, the daily reminder).
 *
 *   npm run check:engagement                              guests only
 *   npm run check:engagement -- claudetest1               also the account side
 *   npm run check:engagement -- claudetest1 http://localhost:3000/api
 *
 * Guests are played over HTTP against a running API; the account part goes
 * through the services directly and only ever as `testuser` or an account
 * whose name starts `claudetest` or `localtest`. It expects the API to be
 * running WITHOUT the Google and push keys, and checks that both features
 * are then switched off rather than half-working. The reminder's sending is
 * exercised in this process with a key pair made for the purpose and a
 * stand-in for the network, so nothing is sent anywhere.
 *
 * The script and the API must use the same database.
 */

import { prisma, section, check, note, run, questionRecord } from './support';
import { startGame, submitWordAnswer, completeGame, GameError } from '../../src/services/gameService';
import { getLexicon } from '../../src/services/lexiconService';
import { getProgress, getBoard } from '../../src/services/progressService';
import { generateVapidKeys, sendReminders, subscribe } from '../../src/services/pushService';

const args = process.argv.slice(2);
const base = args.find(arg => arg.startsWith('http')) || 'http://localhost:3000/api';
const username = args.find(arg => !arg.startsWith('http'));

async function call(method: 'GET' | 'POST' | 'DELETE', path: string, sessionId: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: any = await response.json().catch(() => ({}));
  return { status: response.status, data: json.data, error: json.error as string | undefined, text: JSON.stringify(json) };
}

const post = (path: string, body: unknown, sessionId: string) => call('POST', path, sessionId, body);
const get = (path: string, sessionId: string) => call('GET', path, sessionId);
const answer = (gameId: number, historyId: number, selectedIndex: number, sessionId: string) =>
  post('/game/submit-word', { gameId, historyId, selectedIndex }, sessionId);

const today = () => new Date().toISOString().slice(0, 10);

async function eventCount(event: string, detail: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ count: number }>>(
    `SELECT count FROM analytics_events WHERE day = $1::date AND event = $2 AND detail = $3`, today(), event, detail
  );
  return rows[0]?.count ?? 0;
}

run(async () => {
  const stamp = Date.now();
  const guest = `session_engagement_${stamp}`;

  // ------------------------------------------------------------ features waiting on a key

  section('Features that wait on a key');
  let r = await get('/config', guest);
  check('the app is told Google sign-in and the reminder are off', r.status === 200 && r.data.features.googleSignIn === false && r.data.features.dailyReminder === false, r.data?.features);
  check('...and is given no key for either', r.data.keys && r.data.keys.googleClientId === undefined && r.data.keys.pushPublicKey === undefined, r.data?.keys);
  r = await post('/auth/google', { credential: 'anything' }, guest);
  check('signing in with Google answers "not set up", not a sign-in', r.status === 404 && !r.data, r.text);
  r = await post('/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }, guest);
  check('the reminder cannot be switched on', r.status === 404, r.status);
  r = await call('POST', '/push/send-daily', guest, {}, { Authorization: 'Bearer guess' });
  check('...nor sent', r.status === 404, r.status);

  // ------------------------------------------------------------ usage counts

  section('Usage counts');
  const before = await eventCount('game_start', 'sprint');
  r = await post('/events', { event: 'game_start', detail: 'sprint' }, guest);
  check('an event on the list is counted', r.status === 204 && (await eventCount('game_start', 'sprint')) === before + 1, r.status);
  r = await post('/events', { event: 'game_start', detail: 'somebody@example.com' }, guest);
  r = await post('/events', { event: 'whatever', detail: 'sprint' }, guest);
  r = await post('/events', {}, guest);
  const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT count(*) AS n FROM analytics_events WHERE event = 'whatever' OR detail LIKE '%@%'`
  );
  check('anything else is dropped without complaint: no free text gets in', r.status === 204 && Number(rows[0].n) === 0, Number(rows[0].n));
  const columns = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'analytics_events' ORDER BY ordinal_position`
  );
  check('the table has room for nothing about a person', JSON.stringify(columns.map(c => c.column_name)) === JSON.stringify(['day', 'event', 'detail', 'count']), columns.map(c => c.column_name));

  // ------------------------------------------------------------ review (guest)

  section('Review, as a guest');
  r = await post('/game/start', { mode: 'review', sessionId: guest }, guest);
  check('with no missed words there is nothing to review', r.status === 400, r.text);
  r = await post('/game/start', { mode: 'review', sessionId: guest, senseIds: ['x', -1, null] }, guest);
  check('...and junk in place of words is refused', r.status === 400, r.status);

  // Miss some words in an ordinary game, as a guest's device would record them
  const playing = await post('/game/start', { difficulty: 'medium', mode: 'endless', sessionId: guest }, guest);
  const missedSenses: number[] = [];
  for (const word of playing.data.words.filter((w: any) => !w.risk).slice(0, 2)) {
    const record = await questionRecord(word.historyId);
    const reply = await answer(playing.data.gameId, word.historyId, (record.correctIndex + 1) % 4, guest);
    missedSenses.push(reply.data.entry.senseId);
  }
  await post('/game/complete', { gameId: playing.data.gameId, reason: 'quit' }, guest);

  const review = await post('/game/start', { mode: 'review', sessionId: guest, senseIds: missedSenses }, guest);
  check('a review starts from the words the device sends', review.status === 200 && review.data.mode === 'review', review.text.slice(0, 160));
  const reviewRows = await prisma.wordigo_history.findMany({ where: { wordigoGameID: review.data.gameId } });
  check('it asks those words and no others, the classic way', reviewRows.length === missedSenses.length && reviewRows.every(row => missedSenses.includes(row.senseid) && row.questionType === 'definition'), reviewRows.map(row => row.senseid));
  check('no hints, no clock, no risk words', review.data.hintsRemaining === 0 && review.data.endsAt === null && review.data.words.every((w: any) => !w.risk));
  r = await post('/game/fetch-next-batch', { gameId: review.data.gameId }, guest);
  check('its words are fixed', r.status === 409, r.status);

  let last: any;
  for (const word of review.data.words) {
    const record = await questionRecord(word.historyId);
    last = await answer(review.data.gameId, word.historyId, record.correctIndex, guest);
  }
  check('the last word ends the review, with results', last.data.gameOver === true && last.data.reason === 'completed' && last.data.gameResults?.mode === 'review', last.text.slice(0, 160));

  // Three misses do not end a review
  const longer = await post('/game/start', { difficulty: 'medium', mode: 'endless', sessionId: guest }, guest);
  const manyMissed: number[] = [];
  let strikeOut: any;
  for (const word of longer.data.words.filter((w: any) => !w.risk).slice(0, 3)) {
    const record = await questionRecord(word.historyId);
    strikeOut = await answer(longer.data.gameId, word.historyId, (record.correctIndex + 1) % 4, guest);
    manyMissed.push(strikeOut.data.entry.senseId);
  }
  check('(three misses do end an endless run)', strikeOut.data.gameOver === true && strikeOut.data.reason === 'strikes');
  const forgiving = await post('/game/start', { mode: 'review', sessionId: guest, senseIds: [...missedSenses, ...manyMissed] }, guest);
  let endedEarly = false;
  for (const [index, word] of forgiving.data.words.entries()) {
    const record = await questionRecord(word.historyId);
    last = await answer(forgiving.data.gameId, word.historyId, (record.correctIndex + 1) % 4, guest);
    if (last.data.gameOver && index < forgiving.data.words.length - 1) endedEarly = true;
  }
  check('a review has no strikes: missing every word still reaches the end', forgiving.data.words.length >= 4 && !endedEarly && last.data.gameOver === true && last.data.reason === 'completed', { words: forgiving.data.words.length, endedEarly });

  // ------------------------------------------------------------ leaderboards (guest view)

  section('Leaderboards');
  for (const board of ['weekly', 'all-time']) {
    r = await get(`/leaderboards?board=${board}`, guest);
    const entries: any[] = r.data?.entries ?? [];
    check(`the ${board} board loads, best first, with nobody marked as a guest's own`, r.status === 200 && r.data.board === board
      && entries.every((entry, i) => i === 0 || entries[i - 1].points >= entry.points) && entries.every(entry => !entry.isYou) && r.data.you === undefined, r.text.slice(0, 160));
    check(`...and holds only players with points`, entries.every(entry => entry.points > 0 && typeof entry.username === 'string'), entries.slice(0, 3));
  }
  r = await get('/leaderboards?board=nonsense', guest);
  check('an unknown board falls back to this week', r.status === 200 && r.data.board === 'weekly' && /^\d{4}-\d{2}-\d{2}$/.test(r.data.weekStart), r.data?.weekStart);
  r = await get('/progress', guest);
  check('personal bests on the server need an account', r.status === 401, r.status);

  // ------------------------------------------------------------ the reminder, sent to a stand-in

  section('The daily reminder (with a key pair made for this check)');
  const pair = generateVapidKeys();
  process.env.VAPID_PUBLIC_KEY = pair.publicKey;
  process.env.VAPID_PRIVATE_KEY = pair.privateKey;

  const endpoint = `https://fcm.googleapis.com/fcm/send/check-${stamp}`;
  await prisma.$executeRawUnsafe(`DELETE FROM push_subscriptions WHERE endpoint LIKE 'https://fcm.googleapis.com/fcm/send/check-%'`);
  await subscribe(endpoint);
  await subscribe(endpoint); // twice is still once
  const stored = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM push_subscriptions WHERE endpoint = $1`, endpoint);
  check('a browser that asks twice is remembered once', Number(stored[0].n) === 1, Number(stored[0].n));

  const sent: Array<{ endpoint: string; headers: Record<string, string> }> = [];
  let report = await sendReminders(async (to, headers) => {
    sent.push({ endpoint: to, headers });
    return 201;
  });
  const mine = sent.find(call => call.endpoint === endpoint);
  check('the reminder goes to it, signed, with nothing in it', !!mine && /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/.test(mine.headers.Authorization) && mine.headers['Content-Length'] === '0' && report.sent >= 1, report);

  report = await sendReminders(async to => (to === endpoint ? 410 : 201));
  const gone = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM push_subscriptions WHERE endpoint = $1`, endpoint);
  check('a browser the push service says is gone is forgotten', report.expired >= 1 && Number(gone[0].n) === 0, report);
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;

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
  const me = { userId: user.id, sessionId: `session_engagement_account_${stamp}` };
  const pointsBefore = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;
  const weekBefore = (await getBoard('weekly', user.id)).you?.points ?? 0;

  // A game: two right, one wrong
  let game = await startGame({ difficulty: 'medium', mode: 'endless', userId: user.id, sessionId: me.sessionId });
  const words = game.words.filter(word => !word.risk).slice(0, 3);
  let missedSense = 0;
  for (let i = 0; i < words.length; i++) {
    const record = await questionRecord(words[i].historyId);
    await submitWordAnswer({ gameId: game.gameId, historyId: words[i].historyId, selectedIndex: i < 2 ? record.correctIndex : (record.correctIndex + 1) % 4 }, me);
    if (i === 2) {
      const row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: words[i].historyId } });
      missedSense = row.promptSenseId ?? row.senseid;
    }
  }
  const results = await completeGame({ gameId: game.gameId, reason: 'quit' }, me);
  const pointsAfter = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;
  check('the game\'s points are added to the all-time total', pointsAfter - pointsBefore === results.finalScore && results.finalScore > 0, { added: pointsAfter - pointsBefore, score: results.finalScore });

  const weekly = await getBoard('weekly', user.id);
  check('they count toward this week\'s board', weekly.you?.points === weekBefore + results.finalScore, { before: weekBefore, now: weekly.you?.points });
  const myRow = weekly.entries.find(entry => entry.username === username);
  check('the caller\'s own row is marked, and matches their place', !myRow || (myRow.isYou && myRow.rank === weekly.you?.rank), myRow);
  const allTime = await getBoard('all-time', user.id);
  check('the all-time board has the account at its total', allTime.you?.points === pointsAfter, allTime.you);
  check('to anyone else no row is their own', (await getBoard('all-time')).entries.every(entry => !entry.isYou));

  const progress = await getProgress(user.id);
  const endlessBest = progress.bests.find(best => best.mode === 'endless');
  check('personal bests: the best endless score is at least this one', !!endlessBest && endlessBest.score >= results.finalScore, progress.bests);
  check('today is marked as played on the calendar, and counts toward the streak', progress.calendar[progress.calendar.length - 1]?.day === progress.today && progress.calendar[progress.calendar.length - 1].played && progress.days.current >= 1 && progress.days.longest >= progress.days.current, progress.days);
  check('the calendar is twelve weeks, Monday first', progress.calendar.length > 77 && progress.calendar.length <= 84 && new Date(`${progress.calendar[0].day}T00:00:00Z`).getUTCDay() === 1, progress.calendar.length);

  // Review: the word just missed is waiting; getting it right takes it off the list
  const review2 = await startGame({ difficulty: 'review', mode: 'review', userId: user.id, sessionId: me.sessionId });
  const reviewRows2 = await prisma.wordigo_history.findMany({ where: { wordigoGameID: review2.gameId } });
  const missedBefore = await getLexicon(user.id, { filter: 'missed', limit: 100 });
  check('an account\'s review is drawn from its own missed words', reviewRows2.length > 0 && reviewRows2.length <= 10 && reviewRows2.every(row => missedBefore.words.some(word => word.senseId === row.senseid)), reviewRows2.length);
  for (const word of review2.words) {
    const record = await questionRecord(word.historyId);
    await submitWordAnswer({ gameId: review2.gameId, historyId: word.historyId, selectedIndex: record.correctIndex }, me);
  }
  const pointsAfterReview = (await prisma.users.findUniqueOrThrow({ where: { id: user.id } })).total_points_all_time;
  check('a review earns nothing toward the all-time total', pointsAfterReview === pointsAfter, pointsAfterReview - pointsAfter);
  check('...or toward the weekly board', (await getBoard('weekly', user.id)).you?.points === weekly.you?.points);
  const missedAfter = await getLexicon(user.id, { filter: 'missed', limit: 100 });
  const reviewedSenses = reviewRows2.map(row => row.senseid);
  check('words got right in review are no longer waiting to be learned', reviewedSenses.every(senseId => !missedAfter.words.some(word => word.senseId === senseId)) && missedAfter.summary.missed === missedBefore.summary.missed - reviewedSenses.length, { before: missedBefore.summary.missed, after: missedAfter.summary.missed });
  note(`the word missed in the game (sense ${missedSense}) was ${reviewedSenses.includes(missedSense) ? 'among those reviewed' : 'not drawn this time'}`);

  let nothingLeft = 0;
  if (missedAfter.summary.missed === 0) {
    try {
      await startGame({ difficulty: 'review', mode: 'review', userId: user.id, sessionId: me.sessionId });
    } catch (error) {
      if (error instanceof GameError) nothingLeft = error.status; else throw error;
    }
    check('with nothing left to learn, there is no review', nothingLeft === 400, nothingLeft);
  }
});

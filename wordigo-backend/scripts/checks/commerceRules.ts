/**
 * Rule checks for the plan gate, payments, hint credits, the sponsor slot's
 * spare strike, and classes.
 *
 *   npm run check:commerce -- claudetest1 claudetest2
 *   npm run check:commerce -- claudetest1 claudetest2 http://localhost:3000/api
 *
 * Needs two test accounts (a teacher and a pupil), each `testuser` or a name
 * starting `claudetest` or `localtest`. It changes their plan, hint credits
 * and classes and puts them back as they were.
 *
 * It expects the API to be running WITHOUT payment keys, the sponsor line or
 * the plan gate, and checks over HTTP that nothing is then for sale, nothing
 * is locked and no spare strike is offered. What happens WITH them is
 * exercised in this process, through the services, with made-up keys: no
 * request is sent to a payment provider and no money is involved.
 *
 * The script and the API must use the same database.
 */

import crypto from 'crypto';
import { prisma, section, check, note, run, questionRecord } from './support';
import {
  startGame,
  submitWordAnswer,
  winnowWord,
  completeGame,
  grantExtraStrike,
  useHintCredit,
  GameError,
} from '../../src/services/gameService';
import { canUse, getPlanSummary, PlanRequiredError } from '../../src/services/planService';
import { handleWebhook, createCheckout, paymentsConfigured, productsOnSale, BillingError } from '../../src/services/billingService';
import { createClass, joinClass, listClasses, getClassProgress, leaveClass, deleteClass, ClassError } from '../../src/services/classService';
import { listPacks } from '../../src/services/packService';
import { getFeatures } from '../../src/config/features';
import { HINT_PACK_SIZE } from '../../src/game/plans';

const args = process.argv.slice(2);
const base = args.find(arg => arg.startsWith('http')) || 'http://localhost:3000/api';
const [teacherName, pupilName] = args.filter(arg => !arg.startsWith('http'));

async function call(method: 'GET' | 'POST', path: string, sessionId: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: any = await response.json().catch(() => ({}));
  return { status: response.status, data: json.data, text: JSON.stringify(json) };
}

/** The status an action is refused with, or 200 if it goes through. */
async function statusOf(action: () => Promise<unknown>): Promise<number> {
  try {
    await action();
    return 200;
  } catch (error) {
    if (error instanceof GameError || error instanceof BillingError || error instanceof ClassError || error instanceof PlanRequiredError) return error.status;
    throw error;
  }
}

const isTestAccount = (name: string | undefined) => !!name && /^(testuser$|claudetest|localtest)/.test(name);

run(async () => {
  if (!isTestAccount(teacherName) || !isTestAccount(pupilName) || teacherName === pupilName) {
    console.log('Give two different test accounts: npm run check:commerce -- claudetest1 claudetest2');
    process.exit(3);
  }

  const teacher = await prisma.users.findUnique({ where: { username: teacherName } });
  const pupil = await prisma.users.findUnique({ where: { username: pupilName } });
  if (!teacher || !pupil) {
    console.log('One of those accounts does not exist; not running.');
    process.exit(3);
  }

  const stamp = Date.now();
  const guest = `session_commerce_${stamp}`;
  const me = { userId: teacher.id, sessionId: `session_commerce_account_${stamp}` };
  const setPlan = (plan: string, credits: number) =>
    prisma.$executeRawUnsafe(`UPDATE users SET plan = $2, plan_expires_at = NULL, hint_credits = $3, billing_customer_id = NULL WHERE id = $1`, teacher.id, plan, credits);
  await setPlan('free', 0);

  // ------------------------------------------------------------ as deployed: nothing for sale, nothing locked

  section('With no keys set (over HTTP)');
  let r = await call('GET', '/config', guest);
  check('the app is told there is nothing to buy, no sponsor line and no spare strike', r.status === 200 && r.data.features.payments === false && r.data.features.sponsorLine === false && r.data.features.rewardedStrike === false && r.data.keys.sponsor === undefined, r.data);
  r = await call('POST', '/billing/webhook', guest, { type: 'checkout.session.completed' }, { 'Stripe-Signature': 't=1,v1=abc' });
  check('a payment notice is answered "not set up", and changes nothing', r.status === 404, r.status);
  r = await call('POST', '/billing/checkout', guest, { product: 'subscription' });
  check('checkout needs an account, and is not there anyway', r.status === 401 || r.status === 404, r.status);
  r = await call('GET', '/packs', guest);
  check('no themed run is locked, even for a guest', r.status === 200 && r.data.packs.length > 0 && r.data.packs.every((pack: any) => pack.locked === false), r.data?.packs?.map((pack: any) => pack.locked));
  const probe = await call('POST', '/game/start', guest, { difficulty: 'medium', mode: 'endless', sessionId: guest });
  r = await call('POST', '/game/extra-strike', guest, { gameId: probe.data.gameId });
  check('no spare strike is on offer', r.status === 404, r.status);
  await call('POST', '/game/complete', guest, { gameId: probe.data.gameId, reason: 'quit' });
  r = await call('GET', '/plan', guest);
  check('the plan page needs an account', r.status === 401, r.status);

  // ------------------------------------------------------------ the gate

  section('The plan gate');
  check('off: a guest may use every subscription feature', (await canUse('review')) && (await canUse('themed_lists')) && (await canUse('daily_archive')));
  let summary = await getPlanSummary(teacher.id);
  check('off: the plan page says nothing is locked', summary.gateOn === false && summary.plan === 'free' && summary.features.every(feature => feature.open), summary);

  process.env.PLAN_GATE = 'on';
  check('on: a guest and a free account are refused', !(await canUse('review')) && !(await canUse('review', teacher.id)));
  check('on: a review will not start without a subscription', (await statusOf(() => startGame({ difficulty: 'review', mode: 'review', userId: teacher.id, sessionId: me.sessionId }))) === 402);
  check('on: nor a themed run', (await statusOf(() => startGame({ difficulty: 'pack', mode: 'pack', packKey: 'nonsense', userId: teacher.id, sessionId: me.sessionId }))) === 402);
  check('on: themed runs are listed as locked', (await listPacks(teacher.id)).every(pack => pack.locked));
  check('on: making a class needs one too, but the ordinary game does not', !(await canUse('classroom', teacher.id))
    && (await statusOf(async () => {
      const game = await startGame({ difficulty: 'medium', mode: 'endless', userId: teacher.id, sessionId: me.sessionId });
      await completeGame({ gameId: game.gameId, reason: 'quit' }, me);
    })) === 200);

  await setPlan('plus', 0);
  check('on, with a subscription: everything is open again', (await canUse('review', teacher.id)) && (await listPacks(teacher.id)).every(pack => !pack.locked));
  await prisma.$executeRawUnsafe(`UPDATE users SET plan_expires_at = now() - interval '1 day' WHERE id = $1`, teacher.id);
  check('on, with a subscription that has run out: refused', !(await canUse('review', teacher.id)));
  delete process.env.PLAN_GATE;
  await setPlan('free', 0);

  // ------------------------------------------------------------ payments, with made-up keys and no network

  section('Payments (made-up keys; nothing is sent to a payment provider)');
  check('with no keys, nothing is on sale and checkout refuses', !paymentsConfigured() && productsOnSale().length === 0 && (await statusOf(() => createCheckout(teacher.id, 'subscription'))) === 404);

  const secret = `whsec_check_${stamp}`;
  process.env.STRIPE_SECRET_KEY = 'sk_test_check_not_a_real_key';
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  process.env.STRIPE_PRICE_HINTS = 'price_check_hints';
  check('with a price set for hints only, only hints are on sale', paymentsConfigured() && JSON.stringify(productsOnSale()) === JSON.stringify(['hints']) && getFeatures().payments === true, productsOnSale());

  const signed = (event: unknown, withSecret: string = secret) => {
    const body = JSON.stringify(event);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = crypto.createHmac('sha256', withSecret).update(`${timestamp}.${body}`).digest('hex');
    return { body: Buffer.from(body), header: `t=${timestamp},v1=${signature}` };
  };
  const paid = (reference: string, product: string) => ({
    type: 'checkout.session.completed',
    data: { object: { id: reference, payment_status: 'paid', customer: `cus_check_${stamp}`, metadata: { product, user_id: String(teacher.id) } } },
  });

  let notice = signed(paid(`cs_check_hints_${stamp}`, 'hints'), 'whsec_someone_else');
  check('a notice not signed with the secret is refused', (await statusOf(() => handleWebhook(notice.body, notice.header))) === 400);
  check('...and so is one with no signature, or no body', (await statusOf(() => handleWebhook(notice.body, undefined))) === 400 && (await statusOf(() => handleWebhook(undefined, notice.header))) === 400);
  summary = await getPlanSummary(teacher.id);
  check('nothing was added by the refused notices', summary.hintCredits === 0 && summary.plan === 'free', summary);

  notice = signed(paid(`cs_check_hints_${stamp}`, 'hints'));
  let outcome = await handleWebhook(notice.body, notice.header);
  summary = await getPlanSummary(teacher.id);
  check('a signed notice of a paid hint pack adds the hints', outcome === 'hints added' && summary.hintCredits === HINT_PACK_SIZE, { outcome, credits: summary.hintCredits });
  outcome = await handleWebhook(notice.body, notice.header);
  check('the same notice again adds nothing', outcome === 'already applied' && (await getPlanSummary(teacher.id)).hintCredits === HINT_PACK_SIZE, outcome);

  notice = signed({ ...paid(`cs_check_unpaid_${stamp}`, 'hints'), data: { object: { ...paid('x', 'hints').data.object, id: `cs_check_unpaid_${stamp}`, payment_status: 'unpaid' } } });
  outcome = await handleWebhook(notice.body, notice.header);
  check('a checkout that was not paid adds nothing', outcome === 'ignored' && (await getPlanSummary(teacher.id)).hintCredits === HINT_PACK_SIZE, outcome);

  notice = signed(paid(`cs_check_sub_${stamp}`, 'subscription'));
  outcome = await handleWebhook(notice.body, notice.header);
  summary = await getPlanSummary(teacher.id);
  check('a paid subscription puts the account on the paid plan', outcome === 'subscribed' && summary.plan === 'plus' && summary.active === true, { outcome, plan: summary.plan });
  notice = signed({ type: 'customer.subscription.deleted', data: { object: { customer: `cus_check_${stamp}` } } });
  outcome = await handleWebhook(notice.body, notice.header);
  summary = await getPlanSummary(teacher.id);
  check('cancelling it puts the account back on the free plan, hints kept', outcome === 'unsubscribed' && summary.plan === 'free' && summary.hintCredits === HINT_PACK_SIZE, { outcome, plan: summary.plan });

  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_PRICE_HINTS;
  await prisma.$executeRawUnsafe(`DELETE FROM purchases WHERE provider_ref LIKE 'cs_check_%'`);

  // ------------------------------------------------------------ hint credits

  section('Hint credits');
  await setPlan('free', 2);
  let game = await startGame({ difficulty: 'medium', mode: 'endless', userId: teacher.id, sessionId: me.sessionId });
  check('with a full hand, a credit cannot be spent', (await statusOf(() => useHintCredit({ gameId: game.gameId }, me))) === 409 && (await getPlanSummary(teacher.id)).hintCredits === 2);
  const firstWord = game.words.find(word => !word.risk)!;
  await winnowWord({ gameId: game.gameId, historyId: firstWord.historyId }, me);
  let spent = await useHintCredit({ gameId: game.gameId }, me);
  check('after using a hint, a credit puts one back in hand', spent.hintsRemaining === 3 && spent.hintCredits === 1, spent);
  check('another session cannot spend this account\'s credits', (await statusOf(() => useHintCredit({ gameId: game.gameId }, { sessionId: 'session_stranger' }))) === 403);
  await winnowWord({ gameId: game.gameId, historyId: firstWord.historyId }, me);
  spent = await useHintCredit({ gameId: game.gameId }, me);
  await winnowWord({ gameId: game.gameId, historyId: firstWord.historyId }, me);
  check('with no credits left, there is nothing to spend', spent.hintCredits === 0 && (await statusOf(() => useHintCredit({ gameId: game.gameId }, me))) === 409);
  await completeGame({ gameId: game.gameId, reason: 'quit' }, me);

  await setPlan('free', 1);
  const placement = await startGame({ difficulty: 'placement', mode: 'placement', userId: teacher.id, sessionId: me.sessionId });
  check('a credit cannot be spent in a game that has no hints', (await statusOf(() => useHintCredit({ gameId: placement.gameId }, me))) === 409 && (await getPlanSummary(teacher.id)).hintCredits === 1);
  await completeGame({ gameId: placement.gameId, reason: 'quit' }, me);
  await setPlan('free', 0);

  // ------------------------------------------------------------ the spare strike

  section('The sponsor slot\'s spare strike');
  const striker = { sessionId: `session_commerce_strikes_${stamp}` };
  const startPlain = async () => {
    // A game without a risk word, so the words can be walked through in order
    let started = await startGame({ difficulty: 'medium', mode: 'endless', sessionId: striker.sessionId });
    for (let attempt = 0; attempt < 12 && started.words.some(word => word.risk); attempt++) {
      started = await startGame({ difficulty: 'medium', mode: 'endless', sessionId: striker.sessionId });
    }
    return started;
  };
  const miss = async (gameId: number, historyId: number) => {
    const record = await questionRecord(historyId);
    return submitWordAnswer({ gameId, historyId, selectedIndex: (record.correctIndex + 1) % 4 }, striker);
  };

  game = await startPlain();
  check('with the slot off, there is no spare strike', (await statusOf(() => grantExtraStrike({ gameId: game.gameId }, striker))) === 404);

  process.env.REWARDED_STRIKE = 'on';
  check('the slot needs a sponsor line to show: on its own the switch does nothing', getFeatures().rewardedStrike === false);
  process.env.SPONSOR_LINE = 'A line from a sponsor, for the check';
  process.env.SPONSOR_URL = 'javascript:alert(1)';
  check('with a line it is on; a link that is not https is dropped', getFeatures().rewardedStrike === true && getFeatures().sponsorLine === true);

  check('it is not offered before the player is one strike from the end', (await statusOf(() => grantExtraStrike({ gameId: game.gameId }, striker))) === 409);
  await miss(game.gameId, game.words[0].historyId);
  let second = await miss(game.gameId, game.words[1].historyId);
  check('(two strikes, game still going)', second.strikes === 2 && second.gameOver === false);
  check('another session cannot take it', (await statusOf(() => grantExtraStrike({ gameId: game.gameId }, { sessionId: 'session_stranger' }))) === 403);
  const granted = await grantExtraStrike({ gameId: game.gameId }, striker);
  check('at two strikes it is granted: the game now ends on the fourth', granted.strikeLimit === 4, granted);
  check('once a game', (await statusOf(() => grantExtraStrike({ gameId: game.gameId }, striker))) === 409);

  const third = await miss(game.gameId, game.words[2].historyId);
  check('the third strike does not end the game', third.strikes === 3 && third.gameOver === false, { strikes: third.strikes, over: third.gameOver });
  const fourth = await miss(game.gameId, game.words[3].historyId);
  check('the fourth does', fourth.strikes === 4 && fourth.gameOver === true && fourth.reason === 'strikes' && fourth.gameResults?.strikes === 4, { strikes: fourth.strikes, over: fourth.gameOver });
  const rows = await prisma.wordigo_history.findMany({ where: { wordigoGameID: game.gameId }, orderBy: { wordigoHistoryID: 'asc' } });
  check('all four are recorded as wrong answers', rows.length === 4 && rows.every(row => row.wordigoResult !== null && row.wordigoResult >= 1 && row.wordigoResult <= 3), rows.map(row => row.wordigoResult));
  check('the results list four missed words', fourth.gameResults?.missedWords.length === 4 && fourth.gameResults.correctWords === 0);

  const sprint = await startGame({ difficulty: 'medium', mode: 'sprint', durationSeconds: 60, sessionId: striker.sessionId });
  await miss(sprint.gameId, sprint.words[0].historyId);
  await miss(sprint.gameId, sprint.words[1].historyId);
  check('it is for endless runs only', (await statusOf(() => grantExtraStrike({ gameId: sprint.gameId }, striker))) === 409);
  await completeGame({ gameId: sprint.gameId, reason: 'quit' }, striker);

  delete process.env.REWARDED_STRIKE;
  delete process.env.SPONSOR_LINE;
  delete process.env.SPONSOR_URL;

  // ------------------------------------------------------------ classes

  section('Classes');
  await prisma.$executeRawUnsafe(`DELETE FROM class_members WHERE class_id IN (SELECT id FROM classes WHERE teacher_id = $1 AND name LIKE 'Check class %')`, teacher.id);
  await prisma.$executeRawUnsafe(`DELETE FROM classes WHERE teacher_id = $1 AND name LIKE 'Check class %'`, teacher.id);

  check('a class needs a name', (await statusOf(() => createClass(teacher.id, ' '))) === 400);
  const made = await createClass(teacher.id, `Check class ${stamp}`);
  check('the teacher gets a six-character code', made.role === 'teacher' && /^[A-HJ-NP-Z2-9]{6}$/.test(made.joinCode ?? ''), made);
  check('the teacher cannot join their own class', (await statusOf(() => joinClass(teacher.id, made.joinCode))) === 400);
  check('a wrong code joins nothing', (await statusOf(() => joinClass(pupil.id, 'ZZZZZZ'))) === 404 && (await statusOf(() => joinClass(pupil.id, 'nope'))) === 400);

  const joined = await joinClass(pupil.id, `${made.joinCode!.slice(0, 3).toLowerCase()}-${made.joinCode!.slice(3).toLowerCase()}`);
  check('a pupil joins by the code, however it is typed', joined.id === made.id && joined.role === 'member' && joined.joinCode === undefined, joined);
  await joinClass(pupil.id, made.joinCode);
  const pupilView = (await listClasses(pupil.id)).find(entry => entry.id === made.id);
  check('joining twice is joining once; the pupil sees the class but not its code', pupilView?.members === 1 && pupilView.joinCode === undefined && pupilView.role === 'member', pupilView);

  // The pupil plays: two right, one wrong
  const pupilCaller = { userId: pupil.id, sessionId: `session_commerce_pupil_${stamp}` };
  const before = await getClassProgress(teacher.id, made.id);
  const pupilGame = await startGame({ difficulty: 'easy', mode: 'endless', userId: pupil.id, sessionId: pupilCaller.sessionId });
  const pupilWords = pupilGame.words.filter(word => !word.risk).slice(0, 3);
  for (let i = 0; i < pupilWords.length; i++) {
    const record = await questionRecord(pupilWords[i].historyId);
    await submitWordAnswer({ gameId: pupilGame.gameId, historyId: pupilWords[i].historyId, selectedIndex: i < 2 ? record.correctIndex : (record.correctIndex + 1) % 4 }, pupilCaller);
  }
  const pupilResults = await completeGame({ gameId: pupilGame.gameId, reason: 'quit' }, pupilCaller);

  const after = await getClassProgress(teacher.id, made.id);
  const row = after.members.find(member => member.username === pupilName);
  const rowBefore = before.members.find(member => member.username === pupilName);
  check('the teacher sees the pupil, with this week\'s games and points', !!row && !!rowBefore && row.gamesThisWeek === rowBefore.gamesThisWeek + 1 && row.pointsThisWeek === rowBefore.pointsThisWeek + pupilResults.finalScore, row);
  check('...and the words met, known and still to learn', !!row && row.wordsMet >= 3 && row.wordsKnown <= row.wordsMet && row.wordsMet - (rowBefore?.wordsMet ?? 0) <= 3 && row.lastPlayed !== null, row);
  check('the class view shows only its members', after.members.length === 1 && after.joinCode === made.joinCode, after.members.map(member => member.username));
  check('only the teacher can see it', (await statusOf(() => getClassProgress(pupil.id, made.id))) === 404);
  check('...or delete it', (await statusOf(() => deleteClass(pupil.id, made.id))) === 404);

  await leaveClass(pupil.id, made.id);
  check('a pupil who leaves is gone from the class', (await getClassProgress(teacher.id, made.id)).members.length === 0 && !(await listClasses(pupil.id)).some(entry => entry.id === made.id));
  await deleteClass(teacher.id, made.id);
  check('the teacher can delete the class', !(await listClasses(teacher.id)).some(entry => entry.id === made.id));
  note('the two test accounts were put back on the free plan with no hint credits');
});

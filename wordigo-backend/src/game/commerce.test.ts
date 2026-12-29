/**
 * Tests for the pure parts of package 9: the plan gate, checking a payment
 * webhook, the spare strike, and class codes. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

import { gateIsOn, planIsActive, hasAccess, PREMIUM_FEATURES, FREE_PLAN, PAID_PLAN } from './plans';
import { applyAnswer, GameSnapshot, MAX_STRIKES, CORRECT_RESULT } from './rules';
import { verifyStripeSignature, actionFor, checkoutFields, isProduct } from '../billing/stripe';
import { makeJoinCode, cleanJoinCode, cleanClassName } from '../services/classService';

// --- The plan gate ---

test('the gate is off unless it is switched on outright', () => {
  assert.equal(gateIsOn(undefined), false);
  assert.equal(gateIsOn(''), false);
  assert.equal(gateIsOn('off'), false);
  assert.equal(gateIsOn('true'), false, 'only "on" counts, so a guess leaves everything free');
  assert.equal(gateIsOn('1'), false);
  assert.equal(gateIsOn('on'), true);
  assert.equal(gateIsOn(' ON '), true);
});

test('with the gate off, every feature is open to everyone, guests included', () => {
  for (const feature of PREMIUM_FEATURES) {
    assert.equal(hasAccess(feature, null, false), true, `${feature} for a guest`);
    assert.equal(hasAccess(feature, { plan: FREE_PLAN, expiresAt: null }, false), true, `${feature} on the free plan`);
  }
});

test('with the gate on, a feature needs a paid plan that has not run out', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const later = new Date('2027-01-28T12:00:00Z');
  const earlier = new Date('2026-11-28T12:00:00Z');

  assert.equal(hasAccess('review', null, true, now), false, 'a guest');
  assert.equal(hasAccess('review', { plan: FREE_PLAN, expiresAt: null }, true, now), false);
  assert.equal(hasAccess('review', { plan: PAID_PLAN, expiresAt: null }, true, now), true, 'until cancelled');
  assert.equal(hasAccess('review', { plan: PAID_PLAN, expiresAt: later }, true, now), true);
  assert.equal(hasAccess('review', { plan: PAID_PLAN, expiresAt: earlier }, true, now), false, 'run out');
  assert.equal(planIsActive({ plan: '', expiresAt: null }, now), false);
});

// --- The spare strike ---

const game: GameSnapshot = {
  strikes: 2,
  hintsRemaining: 0,
  isGuest: true,
  streak: 0,
  bestStreak: 0,
  sessionScore: 0,
  band: 3,
  adaptive: false,
  windowAnswers: 0,
  windowCorrect: 0,
};
const wrong = { correct: false, divulged: false, hintsUsed: 0, wordBand: 3 };

test('three strikes end a game', () => {
  const outcome = applyAnswer(game, wrong);
  assert.equal(outcome.strikes, 3);
  assert.equal(outcome.struckOut, true);
});

test('a game with a spare strike ends on the fourth', () => {
  const third = applyAnswer({ ...game, strikeLimit: MAX_STRIKES + 1 }, wrong);
  assert.equal(third.strikes, 3);
  assert.equal(third.struckOut, false);

  const fourth = applyAnswer({ ...game, strikes: 3, strikeLimit: MAX_STRIKES + 1 }, wrong);
  assert.equal(fourth.strikes, 4);
  assert.equal(fourth.struckOut, true);
});

test('a fourth wrong answer is never recorded with the value that means right', () => {
  const fourth = applyAnswer({ ...game, strikes: 3, strikeLimit: MAX_STRIKES + 1 }, wrong);
  assert.notEqual(fourth.result, CORRECT_RESULT);
  assert.equal(fourth.result, MAX_STRIKES);
});

test('a limit below three is not honoured', () => {
  const outcome = applyAnswer({ ...game, strikes: 0, strikeLimit: 1 }, wrong);
  assert.equal(outcome.struckOut, false);
});

// --- Payments ---

const SECRET = 'whsec_made_up_for_the_test';

function sign(body: string, at: Date, secret: string = SECRET): string {
  const timestamp = Math.floor(at.getTime() / 1000);
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

test('a webhook signed with the secret is accepted', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const body = '{"type":"checkout.session.completed"}';
  assert.equal(verifyStripeSignature(body, sign(body, now), SECRET, now), true);
  assert.equal(verifyStripeSignature(Buffer.from(body), sign(body, now), SECRET, now), true);
});

test('anything else is refused: another secret, a changed body, an old message, no signature', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const body = '{"type":"checkout.session.completed"}';

  assert.equal(verifyStripeSignature(body, sign(body, now, 'whsec_someone_else'), SECRET, now), false);
  assert.equal(verifyStripeSignature(body + ' ', sign(body, now), SECRET, now), false);
  assert.equal(verifyStripeSignature(body, sign(body, new Date(now.getTime() - 10 * 60 * 1000)), SECRET, now), false, 'ten minutes old');
  assert.equal(verifyStripeSignature(body, undefined, SECRET, now), false);
  assert.equal(verifyStripeSignature(body, 't=,v1=', SECRET, now), false);
  assert.equal(verifyStripeSignature(body, 'v1=abc', SECRET, now), false);
  assert.equal(verifyStripeSignature(body, sign(body, now), '', now), false, 'no secret set');
});

test('a paid checkout turns into the right action, and only a paid one', () => {
  const session = (overrides: Record<string, unknown>) => ({
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_1', payment_status: 'paid', customer: 'cus_1', metadata: { product: 'subscription', user_id: '42' }, ...overrides } },
  });

  assert.deepEqual(actionFor(session({})), { kind: 'subscribe', userId: 42, reference: 'cs_test_1', customerId: 'cus_1' });
  assert.deepEqual(actionFor(session({ metadata: { product: 'hints', user_id: '42' } })), { kind: 'hints', userId: 42, reference: 'cs_test_1' });

  assert.deepEqual(actionFor(session({ payment_status: 'unpaid' })), { kind: 'ignore' });
  assert.deepEqual(actionFor(session({ metadata: { product: 'everything', user_id: '42' } })), { kind: 'ignore' });
  assert.deepEqual(actionFor(session({ metadata: { product: 'hints', user_id: 'abc' } })), { kind: 'ignore' });
  assert.deepEqual(actionFor(session({ id: undefined })), { kind: 'ignore' });
});

test('a cancelled subscription ends the plan; anything not understood is ignored', () => {
  assert.deepEqual(
    actionFor({ type: 'customer.subscription.deleted', data: { object: { customer: 'cus_1' } } }),
    { kind: 'unsubscribe', customerId: 'cus_1' }
  );
  assert.deepEqual(actionFor({ type: 'invoice.paid', data: { object: {} } }), { kind: 'ignore' });
  assert.deepEqual(actionFor(null), { kind: 'ignore' });
  assert.deepEqual(actionFor({ type: 'checkout.session.completed' }), { kind: 'ignore' });
});

test('checkout asks for the right kind of payment and says who is paying', () => {
  const subscription = checkoutFields({ product: 'subscription', priceId: 'price_sub', userId: 42, successUrl: 'https://x.test/plan?paid=subscription', cancelUrl: 'https://x.test/plan' });
  assert.equal(subscription.get('mode'), 'subscription');
  assert.equal(subscription.get('line_items[0][price]'), 'price_sub');
  assert.equal(subscription.get('client_reference_id'), '42');
  assert.equal(subscription.get('metadata[product]'), 'subscription');
  assert.equal(subscription.has('customer'), false);

  const hints = checkoutFields({ product: 'hints', priceId: 'price_hints', userId: 42, successUrl: 'a', cancelUrl: 'b', customerId: 'cus_1' });
  assert.equal(hints.get('mode'), 'payment');
  assert.equal(hints.get('customer'), 'cus_1');

  assert.equal(isProduct('subscription'), true);
  assert.equal(isProduct('lifetime'), false);
});

// --- Classes ---

test('a class code is six characters that are hard to mistake for one another', () => {
  for (let i = 0; i < 50; i++) {
    const code = makeJoinCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/, code);
  }
  // Given a source of numbers, the code is the same every time
  assert.equal(makeJoinCode(() => 0), 'AAAAAA');
});

test('a code is read as typed: any case, with spaces or a dash', () => {
  assert.equal(cleanJoinCode('abc-def'), 'ABCDEF');
  assert.equal(cleanJoinCode(' ab cd ef '), 'ABCDEF');
  assert.equal(cleanJoinCode('ABCDE'), null, 'too short');
  assert.equal(cleanJoinCode('ABCDE1'), null, 'the digit 1 is not used');
  assert.equal(cleanJoinCode('ABCDEO'), null, 'the letter O is not used');
  assert.equal(cleanJoinCode(123456), null);
});

test('a class name is 2 to 80 characters, tidied', () => {
  assert.equal(cleanClassName('  Year  9   English '), 'Year 9 English');
  assert.equal(cleanClassName('x'), null);
  assert.equal(cleanClassName('x'.repeat(81)), null);
  assert.equal(cleanClassName(undefined), null);
});

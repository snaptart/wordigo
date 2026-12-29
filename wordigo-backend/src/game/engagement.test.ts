/**
 * Tests for the pure parts of package 8: days played in a row, the week a
 * leaderboard covers, checking a Google sign-in, the push token, and which
 * usage events are counted. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

import { dayStreaks, weekStartKey, calendarDays, dayKey } from './progress';
import { verifyGoogleIdToken, usernameFromEmail, GoogleTokenError, GoogleKey } from '../auth/googleToken';
import { generateVapidKeys, vapidAuthorization, isPushEndpoint } from '../services/pushService';
import { cleanEvent } from '../services/analyticsService';

// --- Days in a row ---

test('days in a row are counted up to today', () => {
  const streaks = dayStreaks(['2026-12-26', '2026-12-27', '2026-12-28'], '2026-12-28');
  assert.deepEqual(streaks, { current: 3, longest: 3 });
});

test('a streak still stands on a day not yet played, and is lost after a whole day off', () => {
  const days = ['2026-12-25', '2026-12-26', '2026-12-27'];
  assert.equal(dayStreaks(days, '2026-12-28').current, 3, 'yesterday was played: the streak stands');
  assert.equal(dayStreaks(days, '2026-12-29').current, 0, 'a day was missed');
  assert.equal(dayStreaks(days, '2026-12-29').longest, 3, 'the longest run is remembered');
});

test('the longest run can be an old one, and repeats and order do not matter', () => {
  const days = ['2026-12-28', '2026-12-01', '2026-12-03', '2026-12-02', '2026-12-04', '2026-12-28', '2026-12-10'];
  assert.deepEqual(dayStreaks(days, '2026-12-28'), { current: 1, longest: 4 });
});

test('a run of days crosses a month and a year', () => {
  assert.equal(dayStreaks(['2026-12-31', '2027-01-01', '2027-01-02'], '2027-01-02').current, 3);
});

test('no days played is no streak', () => {
  assert.deepEqual(dayStreaks([], '2026-12-28'), { current: 0, longest: 0 });
});

// --- The week ---

test('the week starts on Monday, by UTC', () => {
  assert.equal(weekStartKey(new Date('2026-12-28T00:00:00Z')), '2026-12-28', 'a Monday is its own week start');
  assert.equal(weekStartKey(new Date('2026-12-30T15:00:00Z')), '2026-12-28');
  assert.equal(weekStartKey(new Date('2027-01-03T23:59:59Z')), '2026-12-28', 'Sunday is the last day of the week');
  assert.equal(weekStartKey(new Date('2027-01-04T00:00:00Z')), '2027-01-04');
});

test('the calendar is whole weeks from a Monday up to today', () => {
  const days = calendarDays('2026-12-30', 2);
  assert.equal(days[0], '2026-12-21');
  assert.equal(days[days.length - 1], '2026-12-30');
  assert.equal(days.length, 10, 'one whole week, then Monday to Wednesday');
  assert.equal(dayKey(new Date('2026-12-30T23:30:00Z')), '2026-12-30');
});

// --- Google sign-in ---

const CLIENT_ID = 'test-client.apps.example';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
const keys: GoogleKey[] = [{ kid: 'key-1', kty: 'RSA', n: jwk.n!, e: jwk.e! }];

function token(claims: Record<string, unknown>, options: { kid?: string; key?: crypto.KeyObject } = {}): string {
  return jwt.sign(
    { iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1234567890', email: 'Ada.Lovelace@example.com', email_verified: true, name: 'Ada Lovelace', ...claims },
    options.key ?? privateKey,
    { algorithm: 'RS256', keyid: options.kid ?? 'key-1', expiresIn: '1h' }
  );
}

test('a token Google signed for this app says who the person is', () => {
  const identity = verifyGoogleIdToken(token({}), { clientId: CLIENT_ID, keys });
  assert.deepEqual(identity, { googleId: '1234567890', email: 'ada.lovelace@example.com', name: 'Ada Lovelace', picture: undefined });
});

test('a token for another app, an expired one, or one signed by someone else is refused', () => {
  const refuse = (idToken: unknown, now?: Date) =>
    assert.throws(() => verifyGoogleIdToken(idToken, { clientId: CLIENT_ID, keys, now }), GoogleTokenError);

  refuse(token({ aud: 'another-app.apps.example' }));
  refuse(token({ iss: 'https://accounts.example.com' }));
  refuse(token({}), new Date(Date.now() + 2 * 60 * 60 * 1000));

  const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  refuse(token({}, { key: stranger }), undefined);
  refuse(token({}, { kid: 'unknown-key' }));
  refuse('not-a-token');
  refuse(undefined);
});

test('an address Google has not verified is refused', () => {
  assert.throws(() => verifyGoogleIdToken(token({ email_verified: false }), { clientId: CLIENT_ID, keys }), /not verified/);
});

test('a token signed with no algorithm is refused', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'none', kid: 'key-1', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1', email: 'a@example.com', email_verified: true, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
  assert.throws(() => verifyGoogleIdToken(`${header}.${body}.`, { clientId: CLIENT_ID, keys }), GoogleTokenError);
});

test('a first-time Google player gets a username from their address', () => {
  assert.equal(usernameFromEmail('ada.lovelace@example.com'), 'ada_lovelace');
  assert.equal(usernameFromEmail('ada.lovelace@example.com', 1), 'ada_lovelace2');
  assert.equal(usernameFromEmail('a@example.com'), 'player_a');
  assert.equal(usernameFromEmail('+++@example.com'), 'player');
  assert.equal(usernameFromEmail('a.very.long.address.indeed.for.a.name@example.com').length, 20);
  assert.ok(usernameFromEmail('a.very.long.address.indeed.for.a.name@example.com', 11).endsWith('12'));
});

// --- The daily reminder ---

test('the push token is signed by the key pair and names the push service', () => {
  const pair = generateVapidKeys();
  assert.equal(Buffer.from(pair.publicKey, 'base64url').length, 65);
  assert.equal(Buffer.from(pair.privateKey, 'base64url').length, 32);

  const now = new Date('2026-12-28T12:00:00Z');
  const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc123', pair, 'https://defindable.example', now);
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.ok(match, header);
  assert.equal(match![2], pair.publicKey);

  const [head, body, signature] = match![1].split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'https://defindable.example');
  assert.equal(claims.exp, Math.floor(now.getTime() / 1000) + 12 * 60 * 60);

  // Anyone holding the public key can check the signature
  const raw = Buffer.from(pair.publicKey, 'base64url');
  const verifier = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33, 65).toString('base64url') },
    format: 'jwk',
  });
  const valid = crypto.verify('sha256', Buffer.from(`${head}.${body}`), { key: verifier, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
  assert.equal(valid, true);
});

test('the server only posts to addresses the push services hand out', () => {
  assert.equal(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'), true);
  assert.equal(isPushEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(isPushEndpoint('https://db5p.notify.windows.com/w/?token=abc'), true);

  assert.equal(isPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false, 'not https');
  assert.equal(isPushEndpoint('https://internal.example/admin'), false);
  assert.equal(isPushEndpoint('https://fcm.googleapis.com.evil.example/x'), false);
  assert.equal(isPushEndpoint('https://localhost:5432/'), false);
  assert.equal(isPushEndpoint(42), false);
  assert.equal(isPushEndpoint('https://fcm.googleapis.com/' + 'a'.repeat(1000)), false, 'too long');
});

// --- Usage counts ---

test('only events on the list are counted, with a detail from the list', () => {
  assert.deepEqual(cleanEvent('game_start', 'sprint'), { event: 'game_start', detail: 'sprint' });
  assert.deepEqual(cleanEvent('share', 'daily'), { event: 'share', detail: 'daily' });

  assert.equal(cleanEvent('game_start', 'made-up-mode'), null);
  assert.equal(cleanEvent('game_start', undefined), null);
  assert.equal(cleanEvent('made_up_event', 'sprint'), null);
  assert.equal(cleanEvent('game_start', 'someone@example.com'), null, 'free text cannot be stored');
  assert.equal(cleanEvent('constructor', ''), null);
  assert.equal(cleanEvent(undefined, undefined), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { generateAccessToken, generateRefreshToken, verifyAccessToken, verifyRefreshToken } from './jwt';

// The secret the code falls back on outside production, for signing a token
// here the way an older version of the code did
const SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

test('refresh tokens made for one account in the same instant are all different', () => {
  // The table of refresh tokens keeps each token once, so two the same meant
  // the second log-in failed
  const tokens = Array.from({ length: 50 }, () => generateRefreshToken(7, 'someone@example.test', 'someone'));

  assert.equal(new Set(tokens).size, tokens.length);
});

test('every one of them is a good refresh token for that account', () => {
  for (const rememberMe of [false, true]) {
    const payload = verifyRefreshToken(generateRefreshToken(7, 'someone@example.test', 'someone', rememberMe));

    assert.equal(payload.userId, 7);
    assert.equal(payload.email, 'someone@example.test');
    assert.equal(payload.username, 'someone');
    assert.equal(payload.type, 'refresh');
  }
});

test('a refresh token given out before tokens had an id still works', () => {
  const old = jwt.sign({ userId: 7, email: 'someone@example.test', username: 'someone', type: 'refresh' }, SECRET, {
    expiresIn: '30d',
    issuer: 'wordigo-api',
    audience: 'wordigo-app'
  });

  assert.equal(verifyRefreshToken(old).userId, 7);
});

test('a refresh token is not taken for an access token, nor the other way round', () => {
  assert.throws(() => verifyAccessToken(generateRefreshToken(7, 'someone@example.test', 'someone')));
  assert.throws(() => verifyRefreshToken(generateAccessToken(7, 'someone@example.test', 'someone')));
});

test('a refresh token fits the column it is stored in', () => {
  // refresh_tokens.token holds 500 characters; a username can be 50 long
  const token = generateRefreshToken(2147483647, `${'a'.repeat(48)}@example.test`, 'u'.repeat(50), true);

  assert.ok(token.length <= 500, `${token.length} characters`);
});

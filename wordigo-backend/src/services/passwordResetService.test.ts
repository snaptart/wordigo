/**
 * Tests for the pure parts of password reset. Run with `npm test`.
 * (The flow against a database is covered by `npm run check:reset`.)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  newResetToken,
  hashResetToken,
  isResetLinkLive,
  wasRequestedRecently,
  resetLink,
  RESET_LINK_LIFETIME_MS,
  RESET_REQUEST_INTERVAL_MS,
} from './passwordResetService';
import { getFeatures } from '../config/features';

const NOW = new Date('2026-12-28T12:00:00Z');
const after = (ms: number) => new Date(NOW.getTime() + ms);

test('tokens are long, URL-safe and different every time', () => {
  const tokens = new Set(Array.from({ length: 50 }, newResetToken));
  assert.equal(tokens.size, 50);
  for (const token of tokens) {
    assert.match(token, /^[A-Za-z0-9_-]{40,}$/);
  }
});

test('only a hash of the token is stored, and it is not the token', () => {
  const token = newResetToken();
  const hash = hashResetToken(token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(hash, token);
  assert.equal(hashResetToken(token), hash);
  assert.notEqual(hashResetToken(token + 'x'), hash);
});

test('a link works until its expiry and not after', () => {
  assert.equal(isResetLinkLive(after(1), NOW), true);
  assert.equal(isResetLinkLive(after(RESET_LINK_LIFETIME_MS), NOW), true);
  assert.equal(isResetLinkLive(NOW, NOW), false);
  assert.equal(isResetLinkLive(after(-1), NOW), false);
  assert.equal(isResetLinkLive(null, NOW), false);
  assert.equal(isResetLinkLive(undefined, NOW), false);
});

test('a second request within a minute of the first is recognised', () => {
  // A link issued just now expires a full lifetime from now
  assert.equal(wasRequestedRecently(after(RESET_LINK_LIFETIME_MS), NOW), true);
  assert.equal(wasRequestedRecently(after(RESET_LINK_LIFETIME_MS - RESET_REQUEST_INTERVAL_MS + 1000), NOW), true);
  // Issued two minutes ago: a new one may be sent
  assert.equal(wasRequestedRecently(after(RESET_LINK_LIFETIME_MS - 2 * RESET_REQUEST_INTERVAL_MS), NOW), false);
  // An expired link, or none at all
  assert.equal(wasRequestedRecently(after(-1000), NOW), false);
  assert.equal(wasRequestedRecently(null, NOW), false);
});

test('the emailed link points at the app and carries the token', () => {
  const saved = { APP_URL: process.env.APP_URL, FRONTEND_URL: process.env.FRONTEND_URL };
  process.env.APP_URL = 'https://example.test/';
  try {
    assert.equal(resetLink('abc_DEF-123'), 'https://example.test/reset-password#token=abc_DEF-123');
  } finally {
    process.env.APP_URL = saved.APP_URL;
    process.env.FRONTEND_URL = saved.FRONTEND_URL;
    if (saved.APP_URL === undefined) delete process.env.APP_URL;
    if (saved.FRONTEND_URL === undefined) delete process.env.FRONTEND_URL;
  }
});

test('password reset is off until an email key and from-address are both set', () => {
  const saved = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_DEV_LOG: process.env.EMAIL_DEV_LOG,
    NODE_ENV: process.env.NODE_ENV,
  };
  const restore = () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };

  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.EMAIL_DEV_LOG;
    assert.equal(getFeatures().passwordReset, false);

    process.env.RESEND_API_KEY = 'test-key';
    assert.equal(getFeatures().passwordReset, false, 'a key without a from-address is not enough');

    process.env.EMAIL_FROM = 'Test <test@example.test>';
    assert.equal(getFeatures().passwordReset, true);

    // The development log transport never counts in production
    delete process.env.RESEND_API_KEY;
    process.env.EMAIL_DEV_LOG = '1';
    process.env.NODE_ENV = 'production';
    assert.equal(getFeatures().passwordReset, false);
    process.env.NODE_ENV = 'development';
    assert.equal(getFeatures().passwordReset, true);
  } finally {
    restore();
  }
});

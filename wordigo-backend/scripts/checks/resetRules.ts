/**
 * Password reset checks, against the database and (for the HTTP part) a
 * running API.
 *
 *   npm run check:reset -- localtest1
 *   npm run check:reset -- localtest1 http://localhost:3000/api
 *
 * Only ever runs as `testuser` or an account whose name starts `claudetest`
 * or `localtest`. It resets that account's password and then puts the old
 * password back, and it signs the account out everywhere.
 *
 * Emails are not sent: the development log transport is switched on for this
 * process and the link is read from what would have been logged.
 */

process.env.EMAIL_DEV_LOG = '1';
if (process.env.NODE_ENV === 'production') process.env.NODE_ENV = 'development';
// Use the log transport even on a machine that has a real email key
delete process.env.RESEND_API_KEY;

import { prisma, section, check, note, run } from './support';
import {
  requestPasswordReset,
  resetPassword,
  hashResetToken,
  PasswordResetError,
  RESET_LINK_LIFETIME_MS,
} from '../../src/services/passwordResetService';
import { loginUser } from '../../src/services/authService';

const username = process.argv[2] || 'testuser';
const base = process.argv[3] || 'http://localhost:3000/api';

/** Run something and return every email "sent" while it ran, as logged text. */
async function capturingEmail(action: () => Promise<unknown>): Promise<string[]> {
  const emails: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    const text = args.join(' ');
    if (text.includes('[Email not sent: development log]')) emails.push(text);
    else original(...args);
  };
  try {
    await action();
  } finally {
    console.log = original;
  }
  return emails;
}

async function refused(action: () => Promise<unknown>): Promise<string | null> {
  try {
    await action();
    return null;
  } catch (error) {
    if (error instanceof PasswordResetError) return error.message;
    throw error;
  }
}

run(async () => {
  if (!/^(testuser$|claudetest|localtest)/.test(username)) {
    console.log(`"${username}" is not a test account; not running.`);
    process.exit(3);
  }

  const user = await prisma.users.findUnique({ where: { username } });
  if (!user) {
    console.log(`No account called "${username}"; not running.`);
    process.exit(3);
  }
  const originalPassword = user.password;
  const row = () => prisma.users.findUniqueOrThrow({ where: { id: user.id } });

  // Start clean
  await prisma.users.update({ where: { id: user.id }, data: { resetPasswordToken: null, resetPasswordExpires: null } });
  await prisma.refresh_tokens.create({
    data: { token: `reset-check-${Date.now()}`, userId: user.id, expiresAt: new Date(Date.now() + 60_000) },
  });

  section('Asking for a link');
  let emails = await capturingEmail(() => requestPasswordReset(user.email.toUpperCase()));
  check('one email goes to the account, whatever the capitals in the address', emails.length === 1 && emails[0].includes(`To: ${user.email}`), emails.length);
  const token = /reset-password#token=([A-Za-z0-9_-]+)/.exec(emails[0] ?? '')?.[1] ?? '';
  check('the email carries a link with a token', token.length >= 40, token.length);

  let stored = await row();
  check('the database holds the hash of the token, not the token', stored.resetPasswordToken === hashResetToken(token) && stored.resetPasswordToken !== token);
  const lifetime = (stored.resetPasswordExpires?.getTime() ?? 0) - Date.now();
  check('the link expires in an hour', lifetime > RESET_LINK_LIFETIME_MS - 60_000 && lifetime <= RESET_LINK_LIFETIME_MS, Math.round(lifetime / 1000));

  emails = await capturingEmail(() => requestPasswordReset(user.email));
  check('asking again straight away sends nothing', emails.length === 0, emails.length);
  check('...and the first link still stands', (await row()).resetPasswordToken === hashResetToken(token));

  emails = await capturingEmail(() => requestPasswordReset('nobody-has-this-address@example.com'));
  check('an address with no account sends nothing and raises nothing', emails.length === 0, emails.length);

  section('Using the link');
  const newPassword = `reset-check-${Date.now()}`;
  check('a made-up token is refused', (await refused(() => resetPassword('x'.repeat(43), newPassword))) !== null);
  check('a short password is refused', /at least 8/.test((await refused(() => resetPassword(token, 'short'))) ?? ''));
  check('nothing has changed yet', (await row()).password === originalPassword);

  check('the real token with a good password is accepted', (await refused(() => resetPassword(token, newPassword))) === null);
  stored = await row();
  check('the password changed and the link is used up', stored.password !== originalPassword && stored.resetPasswordToken === null && stored.resetPasswordExpires === null);
  check('the account is signed out everywhere', (await prisma.refresh_tokens.count({ where: { userId: user.id } })) === 0);

  const login = await loginUser({ email: user.email, password: newPassword }).then(() => true, () => false);
  check('the new password logs in', login === true);
  check('the same link cannot be used twice', (await refused(() => resetPassword(token, `${newPassword}-again`))) !== null);

  section('An expired link');
  await prisma.users.update({ where: { id: user.id }, data: { resetPasswordToken: null, resetPasswordExpires: null } });
  emails = await capturingEmail(() => requestPasswordReset(user.email));
  const expiredToken = /reset-password#token=([A-Za-z0-9_-]+)/.exec(emails[0] ?? '')?.[1] ?? '';
  await prisma.users.update({ where: { id: user.id }, data: { resetPasswordExpires: new Date(Date.now() - 1000) } });
  check('a link past its hour is refused', expiredToken.length >= 40 && (await refused(() => resetPassword(expiredToken, newPassword))) !== null);

  // Put the account back as it was
  await prisma.users.update({
    where: { id: user.id },
    data: { password: originalPassword, resetPasswordToken: null, resetPasswordExpires: null },
  });
  await prisma.refresh_tokens.deleteMany({ where: { userId: user.id } });
  check('the original password is back', (await row()).password === originalPassword);

  section(`Over HTTP (${base})`);
  const call = async (path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  let config;
  try {
    config = await call('/config');
  } catch {
    note('no API reachable at that address; skipping the HTTP checks');
    return;
  }
  const enabled = JSON.parse(config.text).data?.features?.passwordReset === true;
  note(`this server has password reset ${enabled ? 'switched on' : 'switched off (no email key)'}`);

  const known = await call('/auth/forgot-password', { email: user.email });
  const unknown = await call('/auth/forgot-password', { email: 'nobody-has-this-address@example.com' });

  if (enabled) {
    check('a known and an unknown address get the same reply', known.status === 200 && unknown.status === 200 && known.text === unknown.text, { known: known.status, unknown: unknown.status });
    check('the reply never contains a link or a token', !/token|reset-password|http/i.test(known.text), known.text);
    const bad = await call('/auth/reset-password', { token: 'y'.repeat(43), newPassword: 'long-enough-password' });
    check('a made-up token is refused over HTTP', bad.status === 400, bad.status);
    const malformed = await call('/auth/forgot-password', { email: 'not an address' });
    check('something that is not an address is refused', malformed.status === 400, malformed.status);
    // Tidy up the link the HTTP request just created
    await prisma.users.update({ where: { id: user.id }, data: { resetPasswordToken: null, resetPasswordExpires: null } });
  } else {
    check('with no email key the endpoints say so and do nothing', known.status === 503 && unknown.status === 503, { known: known.status, unknown: unknown.status });
    check('...and no link was created', (await row()).resetPasswordToken === null);
    const reset = await call('/auth/reset-password', { token: 'y'.repeat(43), newPassword: 'long-enough-password' });
    check('...and setting a password is refused too', reset.status === 503, reset.status);
  }
});

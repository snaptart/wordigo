/**
 * Password Reset
 *
 * 1. The player gives their email. If an account has it, a single-use link is
 *    emailed to that address. The reply is the same either way, so it cannot
 *    be used to find out who has an account.
 * 2. The link carries a random token. Only its hash is stored, so reading the
 *    database does not yield working links, and it stops working after an
 *    hour or once it has been used.
 * 3. Setting the new password signs the account out everywhere.
 *
 * The link is only ever sent by email. It is never returned by the API.
 */

import crypto from 'crypto';
import bcrypt from 'bcrypt';
import prisma from '../utils/prisma';
import { sendEmail } from './mailer';
import { appUrl } from '../config/features';

/** How long a reset link works. */
export const RESET_LINK_LIFETIME_MS = 60 * 60 * 1000;

/** A second request for the same account inside this window sends nothing. */
export const RESET_REQUEST_INTERVAL_MS = 60 * 1000;

export const MIN_PASSWORD_LENGTH = 8;

const SALT_ROUNDS = 10;

/** A new random token for a reset link. */
export function newResetToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** What is stored for a token: its SHA-256 hash, never the token itself. */
export function hashResetToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Whether a stored expiry time is still in the future. */
export function isResetLinkLive(expires: Date | null | undefined, now: Date = new Date()): boolean {
  return !!expires && expires.getTime() > now.getTime();
}

/**
 * Whether a link was issued so recently that another should not be sent yet.
 * Worked out from the stored expiry: a link issued at T expires at T + lifetime.
 */
export function wasRequestedRecently(expires: Date | null | undefined, now: Date = new Date()): boolean {
  if (!expires) return false;
  const issuedAt = expires.getTime() - RESET_LINK_LIFETIME_MS;
  return now.getTime() - issuedAt < RESET_REQUEST_INTERVAL_MS;
}

/**
 * The link emailed to the player. The token rides in the fragment (after
 * the #), which browsers keep to themselves: it is not sent to the server
 * with the page request, so it stays out of access logs and referrers.
 */
export function resetLink(token: string): string {
  return `${appUrl()}/reset-password#token=${encodeURIComponent(token)}`;
}

/** An error whose message is safe to show the player. */
export class PasswordResetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PasswordResetError';
  }
}

/**
 * Start a reset for whoever has this email, if anyone. Resolves without
 * saying whether an email was sent.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const address = email.trim();
  if (!address) return;

  const user = await prisma.users.findFirst({
    where: { email: { equals: address, mode: 'insensitive' } },
    select: { id: true, email: true, username: true, resetPasswordExpires: true },
  });

  if (!user) return;

  // Asking again straight away does not send a second email
  if (wasRequestedRecently(user.resetPasswordExpires)) return;

  const token = newResetToken();

  await prisma.users.update({
    where: { id: user.id },
    data: {
      resetPasswordToken: hashResetToken(token),
      resetPasswordExpires: new Date(Date.now() + RESET_LINK_LIFETIME_MS),
      updatedAt: new Date(),
    },
  });

  const link = resetLink(token);

  try {
    await sendEmail({
      to: user.email,
      subject: 'Reset your de·find·able password',
      text: [
        `Hello ${user.username},`,
        '',
        'Someone asked to reset the password for your de·find·able account. If that was you, open this link to choose a new one:',
        '',
        link,
        '',
        'The link works once and expires in an hour. If you did not ask for it, you can ignore this email: your password has not changed.',
      ].join('\n'),
      html: [
        `<p>Hello ${escapeHtml(user.username)},</p>`,
        '<p>Someone asked to reset the password for your de·find·able account. If that was you, choose a new one here:</p>',
        `<p><a href="${link}">Reset my password</a></p>`,
        '<p>The link works once and expires in an hour. If you did not ask for it, you can ignore this email: your password has not changed.</p>',
      ].join('\n'),
    });
  } catch (error) {
    // The caller still answers as if all were well (so the reply never says
    // whether the address has an account), but the failure must be visible to
    // whoever runs the server. The unsent link is withdrawn.
    console.error('Password reset email failed:', error instanceof Error ? error.message : error);
    await prisma.users.update({
      where: { id: user.id },
      data: { resetPasswordToken: null, resetPasswordExpires: null, updatedAt: new Date() },
    });
  }
}

/**
 * Set a new password with the token from a reset link.
 */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new PasswordResetError(`A password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const invalid = new PasswordResetError('This reset link has expired or has already been used. Ask for a new one.');

  if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
    throw invalid;
  }

  const user = await prisma.users.findUnique({
    where: { resetPasswordToken: hashResetToken(token) },
    select: { id: true, resetPasswordExpires: true },
  });

  if (!user || !isResetLinkLive(user.resetPasswordExpires)) {
    throw invalid;
  }

  const password = await bcrypt.hash(newPassword, SALT_ROUNDS);

  // Use the link up as the password changes: the update only matches while
  // the token is still the one on record, so the same link cannot be used twice
  const changed = await prisma.users.updateMany({
    where: { id: user.id, resetPasswordToken: hashResetToken(token) },
    data: {
      password,
      resetPasswordToken: null,
      resetPasswordExpires: null,
      updatedAt: new Date(),
    },
  });

  if (changed.count === 0) {
    throw invalid;
  }

  // Sign the account out everywhere: whoever knew the old password is out too
  await prisma.refresh_tokens.deleteMany({ where: { userId: user.id } });
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
}

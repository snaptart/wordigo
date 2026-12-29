/**
 * Google Sign-In Service
 *
 * Signs a person in from a Google ID token (see auth/googleToken.ts for the
 * checks). Switched off, and hidden in the app, until GOOGLE_CLIENT_ID is set.
 *
 *   - Someone who has signed in with Google before gets their account.
 *   - Someone whose Google address matches an existing account gets that
 *     account, now linked to Google (Google has verified the address is theirs).
 *   - Anyone else gets a new account, named after the front of their address.
 *
 * Google's own tokens are not kept: only the fact that the accounts are linked.
 */

import prisma from '../utils/prisma';
import { generateAccessToken, generateRefreshToken } from '../utils/jwt';
import { env } from '../config/features';
import { GoogleKey, GoogleTokenError, verifyGoogleIdToken, usernameFromEmail } from '../auth/googleToken';

const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const KEYS_FOR_MS = 60 * 60 * 1000;
const REFRESH_DAYS = 30;

export function googleClientId(): string {
  return env('GOOGLE_CLIENT_ID');
}

export function googleSignInConfigured(): boolean {
  return googleClientId() !== '';
}

let cachedKeys: { at: number; keys: GoogleKey[] } | null = null;

/** Google's current signing keys. They change every few days, so they are fetched and kept for an hour. */
async function getGoogleKeys(forceRefresh = false): Promise<GoogleKey[]> {
  if (!forceRefresh && cachedKeys && Date.now() - cachedKeys.at < KEYS_FOR_MS) return cachedKeys.keys;

  const response = await fetch(GOOGLE_KEYS_URL);
  if (!response.ok) throw new Error(`Could not fetch Google's signing keys (${response.status})`);

  const body = (await response.json()) as { keys?: GoogleKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedKeys = { at: Date.now(), keys };
  return keys;
}

interface SignedIn {
  user: { id: number; email: string; username: string; name: string | null; profilePicture: string | null; total_points_all_time: number };
  accessToken: string;
  refreshToken: string;
  /** True if this sign-in created the account */
  isNew: boolean;
}

/** Sign in (or sign up) with a Google ID token. Throws GoogleTokenError if the token does not check out. */
export async function signInWithGoogle(idToken: unknown): Promise<SignedIn> {
  if (!googleSignInConfigured()) {
    throw new GoogleTokenError('Google sign-in is not set up');
  }

  let identity;
  try {
    identity = verifyGoogleIdToken(idToken, { clientId: googleClientId(), keys: await getGoogleKeys() });
  } catch (error) {
    // Perhaps Google has just changed its keys: fetch them afresh and try once more
    if (!(error instanceof GoogleTokenError) || !/key Google is using/.test(error.message)) throw error;
    identity = verifyGoogleIdToken(idToken, { clientId: googleClientId(), keys: await getGoogleKeys(true) });
  }

  let isNew = false;
  const link = await prisma.oauth_accounts.findUnique({
    where: { provider_providerId: { provider: 'google', providerId: identity.googleId } },
    include: { user: true },
  });

  let user = link?.user ?? null;

  if (!user) {
    // An existing account with this address: Google vouches that it is theirs
    user = await prisma.users.findUnique({ where: { email: identity.email } });

    if (!user) {
      isNew = true;
      for (let attempt = 0; !user && attempt < 50; attempt++) {
        const username = usernameFromEmail(identity.email, attempt);
        if (await prisma.users.findUnique({ where: { username }, select: { id: true } })) continue;

        user = await prisma.users.create({
          data: {
            email: identity.email,
            username,
            password: null, // signs in with Google; can set a password later through "forgot password"
            name: identity.name,
            profilePicture: identity.picture,
            emailVerified: true,
            updatedAt: new Date(),
          },
        });
      }
      if (!user) throw new Error('Could not find a free username');
    }

    await prisma.oauth_accounts.create({
      data: { userId: user.id, provider: 'google', providerId: identity.googleId },
    });
  }

  const accessToken = generateAccessToken(user.id, user.email, user.username);
  const refreshToken = generateRefreshToken(user.id, user.email, user.username);

  await Promise.all([
    prisma.refresh_tokens.create({
      data: { token: refreshToken, userId: user.id, expiresAt: new Date(Date.now() + REFRESH_DAYS * 24 * 60 * 60 * 1000) },
    }),
    prisma.users.update({ where: { id: user.id }, data: { lastLogin: new Date(), updatedAt: new Date() } }),
  ]);

  return {
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      name: user.name,
      profilePicture: user.profilePicture,
      total_points_all_time: user.total_points_all_time,
    },
    accessToken,
    refreshToken,
    isNew,
  };
}

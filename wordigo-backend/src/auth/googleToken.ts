/**
 * Checking a Google sign-in.
 *
 * "Sign in with Google" in the browser yields an ID token: a statement,
 * signed by Google, of who the person is. The server must not take the
 * browser's word for it, so this checks the token itself: that Google's key
 * signed it, that it was issued for this app (the audience is our client id),
 * that it has not expired, and that Google has verified the email address.
 *
 * Pure: the keys are passed in (the service fetches and caches them), so the
 * checks can be tested with a key made for the test.
 */

import crypto from 'crypto';
import jwt from 'jsonwebtoken';

/** One of Google's public signing keys, as its key list gives it. */
export interface GoogleKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
  use?: string;
}

/** What a checked token says about the person. */
export interface GoogleIdentity {
  /** Google's own id for the account: stable, unlike the email address */
  googleId: string;
  email: string;
  name?: string;
  picture?: string;
}

/** A token that failed a check. The message is safe to show. */
export class GoogleTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleTokenError';
  }
}

const ISSUERS: [string, ...string[]] = ['https://accounts.google.com', 'accounts.google.com'];

/**
 * Check a Google ID token and return who it identifies.
 * Throws GoogleTokenError if any check fails.
 */
export function verifyGoogleIdToken(
  idToken: unknown,
  options: { clientId: string; keys: GoogleKey[]; now?: Date }
): GoogleIdentity {
  if (typeof idToken !== 'string' || idToken.split('.').length !== 3) {
    throw new GoogleTokenError('That is not a Google sign-in token');
  }

  const decoded = jwt.decode(idToken, { complete: true });
  const keyId = decoded && typeof decoded === 'object' ? decoded.header.kid : undefined;
  const key = options.keys.find(candidate => candidate.kid === keyId);
  if (!key) {
    throw new GoogleTokenError('That sign-in was not signed by a key Google is using');
  }

  let claims: jwt.JwtPayload;
  try {
    const publicKey = crypto.createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: 'jwk' });
    claims = jwt.verify(idToken, publicKey, {
      algorithms: ['RS256'],
      audience: options.clientId,
      issuer: ISSUERS,
      clockTimestamp: options.now ? Math.floor(options.now.getTime() / 1000) : undefined,
    }) as jwt.JwtPayload;
  } catch {
    throw new GoogleTokenError('That Google sign-in could not be verified. Please try again.');
  }

  if (typeof claims.sub !== 'string' || typeof claims.email !== 'string' || claims.email.length === 0) {
    throw new GoogleTokenError('That Google sign-in did not say who you are');
  }

  // An address Google has not verified could be anyone's
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    throw new GoogleTokenError('Google has not verified that email address');
  }

  return {
    googleId: claims.sub,
    email: claims.email.toLowerCase(),
    name: typeof claims.name === 'string' ? claims.name : undefined,
    picture: typeof claims.picture === 'string' ? claims.picture : undefined,
  };
}

/**
 * A username to offer someone signing in with Google for the first time,
 * from the front of their email address: letters, digits and underscores,
 * 3 to 20 characters. `attempt` 0 is the plain name; later attempts add a number.
 */
export function usernameFromEmail(email: string, attempt: number = 0): string {
  let base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (base.length < 3) base = `player_${base}`.replace(/_+$/, '');
  if (base.length < 3) base = 'player';

  const suffix = attempt === 0 ? '' : String(attempt + 1);
  return base.slice(0, 20 - suffix.length) + suffix;
}

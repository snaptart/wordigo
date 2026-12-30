/**
 * JWT Utility Functions
 *
 * Handles token generation and verification
 */

import { randomBytes } from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { JWTPayload } from '../types';

const DEV_ONLY_SECRET = 'your-secret-key-change-in-production';

/**
 * The signing secret. In production it must come from the environment: with
 * the well-known development default, anyone could mint a valid token for any
 * account. Checked when a token is signed or verified (not at import time) so
 * a missing secret breaks logins loudly without taking guest play down too.
 */
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET is not set. Refusing to sign or verify tokens with the development default.');
  }

  return DEV_ONLY_SECRET;
}

const ACCESS_TOKEN_EXPIRY: string = process.env.JWT_ACCESS_EXPIRY || '15m';
const REFRESH_TOKEN_EXPIRY: string = process.env.JWT_REFRESH_EXPIRY || '30d';

/**
 * Generate access token (short-lived). The lifetime can be given, which the
 * rule checks use to make a token that has already run out.
 */
export function generateAccessToken(userId: number, email: string, username: string, expiresIn: string = ACCESS_TOKEN_EXPIRY): string {
  const payload: JWTPayload = {
    userId,
    email,
    username,
    type: 'access'
  };

  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: expiresIn,
    issuer: 'wordigo-api',
    audience: 'wordigo-app'
  } as SignOptions);
}

/**
 * Generate refresh token (long-lived).
 *
 * Each one carries a random id, so no two are ever the same text. Without it,
 * two made for one account within the same second were identical (a token's
 * times are in whole seconds), and the second could not be stored: the table
 * keeps each token once. That turned a log-in straight after registering, or
 * two log-ins at once, into a 401.
 */
export function generateRefreshToken(userId: number, email: string, username: string, rememberMe: boolean = false): string {
  const payload: JWTPayload = {
    userId,
    email,
    username,
    type: 'refresh'
  };

  const expiry = rememberMe ? '90d' : REFRESH_TOKEN_EXPIRY;

  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: expiry as string,
    issuer: 'wordigo-api',
    audience: 'wordigo-app',
    jwtid: randomBytes(12).toString('base64url')
  } as SignOptions);
}

/**
 * Verify and decode access token
 */
export function verifyAccessToken(token: string): JWTPayload {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      issuer: 'wordigo-api',
      audience: 'wordigo-app'
    }) as JWTPayload;

    if (decoded.type !== 'access') {
      throw new Error('Invalid token type');
    }

    return decoded;
  } catch (error) {
    throw new Error('Invalid or expired access token');
  }
}

/**
 * An access token that was properly signed but has since run out: who it was
 * for. Null for anything else (a forgery, a refresh token, one still valid).
 *
 * It proves nothing about who is asking now, so it must never be used to let
 * a request through. The admin gate uses it only to decide whether to say
 * "your token has expired" or to say nothing at all.
 */
export function readExpiredAccessToken(token: string): JWTPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      issuer: 'wordigo-api',
      audience: 'wordigo-app',
      ignoreExpiration: true
    }) as JWTPayload & { exp?: number };

    if (decoded.type !== 'access') return null;
    if (!decoded.exp || decoded.exp * 1000 > Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Verify and decode refresh token
 */
export function verifyRefreshToken(token: string): JWTPayload {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      issuer: 'wordigo-api',
      audience: 'wordigo-app'
    }) as JWTPayload;

    if (decoded.type !== 'refresh') {
      throw new Error('Invalid token type');
    }

    return decoded;
  } catch (error) {
    throw new Error('Invalid or expired refresh token');
  }
}

/**
 * Decode token without verification (for debugging)
 */
export function decodeToken(token: string): JWTPayload | null {
  try {
    return jwt.decode(token) as JWTPayload;
  } catch {
    return null;
  }
}

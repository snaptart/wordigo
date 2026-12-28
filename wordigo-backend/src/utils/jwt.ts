/**
 * JWT Utility Functions
 *
 * Handles token generation and verification
 */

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
 * Generate access token (short-lived)
 */
export function generateAccessToken(userId: number, email: string, username: string): string {
  const payload: JWTPayload = {
    userId,
    email,
    username,
    type: 'access'
  };

  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: ACCESS_TOKEN_EXPIRY as string,
    issuer: 'wordigo-api',
    audience: 'wordigo-app'
  } as SignOptions);
}

/**
 * Generate refresh token (long-lived)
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
    audience: 'wordigo-app'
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

/**
 * Authentication Middleware
 *
 * Protects routes by verifying JWT access tokens
 */

import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { JWTPayload } from '../types';

// Extend Express Request type to include user
declare global {
  namespace Express {
    interface Request {
      user?: JWTPayload;
    }
  }
}

/**
 * Require authentication
 * Verifies access token and attaches user data to request
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    // Get token from Authorization header
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'No access token provided'
      });
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    // Verify token
    const payload = verifyAccessToken(token);

    // Attach user data to request
    req.user = payload;

    next();
  } catch (error: any) {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired access token'
    });
  }
}

/**
 * Optional authentication
 *
 * No token: the request continues as a guest.
 * Valid token: the user is attached to the request.
 * Invalid or expired token: 401, so the client refreshes its token and
 * retries. Silently treating a logged-in player as a guest would lock them
 * out of their own game the moment their access token expired.
 */
export function optionalAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  try {
    req.user = verifyAccessToken(authHeader.substring(7));
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired access token'
    });
  }

  next();
}

export default {
  requireAuth,
  optionalAuth
};

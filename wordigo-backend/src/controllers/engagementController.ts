/**
 * Engagement Controller
 *
 * Personal bests and the streak calendar, the weekly and all-time
 * leaderboards, the daily reminder, Google sign-in, and the usage counts.
 */

import crypto from 'crypto';
import { Request, Response } from 'express';
import { getProgress, getBoard, isBoard } from '../services/progressService';
import { recordEvent } from '../services/analyticsService';
import { signInWithGoogle, googleSignInConfigured } from '../services/googleAuthService';
import { GoogleTokenError } from '../auth/googleToken';
import { pushConfigured, isPushEndpoint, subscribe, unsubscribe, sendReminders } from '../services/pushService';
import { env } from '../config/features';
import { requireAccess, PlanRequiredError } from '../services/planService';

function fail(res: Response, error: unknown, message: string) {
  console.error(`${message}:`, error);
  return res.status(500).json({ success: false, error: message });
}

/**
 * GET /api/progress
 * The logged-in player's personal bests and the days they played.
 */
export async function progress(req: Request, res: Response) {
  try {
    // Part of the subscription, if the plan gate is ever switched on
    await requireAccess('full_stats', req.user!.userId);
    res.json({ success: true, data: await getProgress(req.user!.userId) });
  } catch (error) {
    if (error instanceof PlanRequiredError) {
      return res.status(error.status).json({ success: false, error: error.message });
    }
    fail(res, error, 'Failed to load progress');
  }
}

/**
 * GET /api/leaderboards?board=weekly|all-time
 * Signed-in players only appear on a board; anyone can read it.
 */
export async function leaderboards(req: Request, res: Response) {
  try {
    const board = isBoard(req.query.board) ? req.query.board : 'weekly';
    res.json({ success: true, data: await getBoard(board, req.user?.userId) });
  } catch (error) {
    fail(res, error, 'Failed to load the leaderboard');
  }
}

/**
 * POST /api/events
 * Count something that happened: { event, detail }. Only events on the fixed
 * list are counted, and nothing about the caller is kept. Always answers 204,
 * so the app never waits on it or learns anything from it.
 */
export async function event(req: Request, res: Response) {
  try {
    await recordEvent(req.body?.event, req.body?.detail);
  } catch (error) {
    // Counting is never worth an error in the app (the table may not exist yet)
    console.warn('[Analytics] Could not count an event:', error instanceof Error ? error.message.split('\n').pop() : error);
  }
  res.status(204).end();
}

/**
 * POST /api/auth/google
 * Sign in, or sign up, with a Google ID token: { credential }.
 */
export async function google(req: Request, res: Response) {
  if (!googleSignInConfigured()) {
    return res.status(404).json({ success: false, error: 'Google sign-in is not set up' });
  }

  try {
    const result = await signInWithGoogle(req.body?.credential);

    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    res.json({ success: true, data: { user: result.user, accessToken: result.accessToken, isNew: result.isNew } });
  } catch (error) {
    if (error instanceof GoogleTokenError) {
      return res.status(401).json({ success: false, error: error.message });
    }
    fail(res, error, 'Google sign-in failed');
  }
}

/**
 * POST /api/push/subscribe     { endpoint }
 * DELETE /api/push/subscribe   { endpoint }
 * Turn the daily reminder on or off for one browser.
 */
export async function pushSubscribe(req: Request, res: Response) {
  if (!pushConfigured()) {
    return res.status(404).json({ success: false, error: 'Reminders are not set up' });
  }

  const endpoint = req.body?.endpoint;
  if (!isPushEndpoint(endpoint)) {
    return res.status(400).json({ success: false, error: 'That is not a push address' });
  }

  try {
    if (req.method === 'DELETE') await unsubscribe(endpoint);
    else await subscribe(endpoint, req.user?.userId);
    res.json({ success: true, data: { subscribed: req.method !== 'DELETE' } });
  } catch (error) {
    fail(res, error, 'Failed to save the reminder setting');
  }
}

/**
 * POST /api/push/send-daily
 * Send the reminder to everyone who asked for it. For a scheduled job, not
 * for players: the caller must present CRON_SECRET as a bearer token.
 */
export async function pushSendDaily(req: Request, res: Response) {
  const secret = env('CRON_SECRET');
  if (!pushConfigured() || !secret) {
    return res.status(404).json({ success: false, error: 'Reminders are not set up' });
  }

  const presented = Buffer.from(String(req.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  if (presented.length !== expected.length || !crypto.timingSafeEqual(presented, expected)) {
    return res.status(401).json({ success: false, error: 'Not allowed' });
  }

  try {
    res.json({ success: true, data: await sendReminders() });
  } catch (error) {
    fail(res, error, 'Failed to send reminders');
  }
}

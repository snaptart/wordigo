/**
 * Daily Challenge Controller
 *
 * Where a player stands with today's challenge, and a day's leaderboard. The
 * game itself is started and played through the game endpoints, with mode
 * 'daily'.
 */

import { Request, Response } from 'express';
import { getDailyStatus, getLeaderboard, DailyError } from '../services/dailyService';
import { settleExpiredGames } from '../services/gameService';
import { isDateKey, utcDateKey } from '../game/daily';
import { requireAccess, PlanRequiredError } from '../services/planService';

/** The caller: an account (from a verified token), or a guest device's session id. */
function playerOf(req: Request): { userId?: number; sessionId?: string } {
  const header = req.headers['x-session-id'];
  return {
    userId: req.user?.userId,
    sessionId: Array.isArray(header) ? header[0] : header,
  };
}

function sendError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof DailyError || error instanceof PlanRequiredError) {
    return res.status(error.status).json({ success: false, error: error.message });
  }

  console.error(`${fallbackMessage}:`, error);
  return res.status(500).json({ success: false, error: fallbackMessage });
}

/**
 * GET /api/daily
 * Today's date (UTC), how long until the next challenge, and whether the
 * caller has played: 'none', 'playing' (the clock is still running) or 'done'
 * with their result.
 */
export async function status(req: Request, res: Response) {
  try {
    const player = playerOf(req);

    // A game whose clock ran out while nobody was watching is closed first,
    // so the result reported is the final one
    await settleExpiredGames({ caller: player });

    res.json({ success: true, data: await getDailyStatus(player) });
  } catch (error) {
    sendError(res, error, "Failed to load today's challenge");
  }
}

/**
 * GET /api/daily/leaderboard?date=2026-12-28
 * A day's top scores (signed-in players only). Today if no date is given.
 */
export async function leaderboard(req: Request, res: Response) {
  try {
    const today = utcDateKey(new Date());
    const date = req.query.date === undefined ? today : req.query.date;

    if (!isDateKey(date) || date > today) {
      return res.status(400).json({ success: false, error: 'date must be a day up to today, as YYYY-MM-DD' });
    }

    // An earlier day's board is the daily archive: part of the subscription, if the plan gate is ever switched on
    if (date < today) await requireAccess('daily_archive', req.user?.userId);

    // Games left open past their time still count: close them before reading the board
    await settleExpiredGames({ dailyDateKey: date });

    res.json({ success: true, data: await getLeaderboard(date, req.user?.userId) });
  } catch (error) {
    sendError(res, error, 'Failed to load the leaderboard');
  }
}

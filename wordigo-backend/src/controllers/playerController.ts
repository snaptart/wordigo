/**
 * Player Controller
 *
 * What a player has built up: their lexicon, their estimated vocabulary,
 * whether they still need placing, the ladder of ranks, and the packs they
 * can start.
 */

import { Request, Response } from 'express';
import prisma from '../utils/prisma';
import { getLexicon, getVocabularyReport, isLexiconFilter } from '../services/lexiconService';
import { listPacks } from '../services/packService';
import { RANKS } from '../game/ranks';

function fail(res: Response, error: unknown, message: string) {
  console.error(`${message}:`, error);
  return res.status(500).json({ success: false, error: message });
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  const parsed = parseInt(String(value), 10);
  if (Number.isNaN(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

/**
 * GET /api/lexicon?page=1&filter=all|missed|known
 * The logged-in player's lexicon: every word they have met, latest first.
 */
export async function lexicon(req: Request, res: Response) {
  try {
    const data = await getLexicon(req.user!.userId, {
      page: positiveInt(req.query.page, 1, 100000),
      limit: positiveInt(req.query.limit, 30, 100),
      filter: isLexiconFilter(req.query.filter) ? req.query.filter : 'all',
    });
    res.json({ success: true, data });
  } catch (error) {
    fail(res, error, 'Failed to load the lexicon');
  }
}

/**
 * POST /api/vocabulary/estimate
 * The estimated vocabulary. For an account it comes from the server's record
 * and the body is ignored; a guest sends how they have done at each band
 * ({ bands: [{ band, answered, right }] }) from their device.
 */
export async function vocabulary(req: Request, res: Response) {
  try {
    const data = await getVocabularyReport(req.user?.userId, req.body?.bands);
    res.json({ success: true, data });
  } catch (error) {
    fail(res, error, 'Failed to estimate vocabulary');
  }
}

/**
 * GET /api/placement
 * Whether the logged-in player is new enough to be offered placement: they
 * have never answered a word. (A guest's device knows this for itself.)
 */
export async function placementStatus(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.json({ success: true, data: { needed: null } });
    }

    const played = await prisma.wordigo_games.count({ where: { userID: userId, wordsCompleted: { gt: 0 } } });
    res.json({ success: true, data: { needed: played === 0 } });
  } catch (error) {
    fail(res, error, 'Failed to check placement');
  }
}

/**
 * GET /api/ranks
 * The ladder of ranks, lowest first: the one copy the app works from.
 */
export function ranks(_req: Request, res: Response) {
  res.json({ success: true, data: { ranks: RANKS } });
}

/**
 * GET /api/packs
 * The packs and themed runs that can be started.
 */
export async function packs(req: Request, res: Response) {
  try {
    res.json({ success: true, data: { packs: await listPacks(req.user?.userId) } });
  } catch (error) {
    fail(res, error, 'Failed to load the packs');
  }
}

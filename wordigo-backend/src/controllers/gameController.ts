/**
 * Game Controller
 *
 * Handles game-related API endpoints
 */

import { Request, Response } from 'express';
import {
  getGameHistory,
  getDetailedGameHistory,
  getGameStats,
  startGame,
  submitWordAnswer,
  winnowWord,
  divulgeWord,
  completeGame,
  getDifficultyPresets,
  fetchNextBatch,
  getCurrentGame,
  decideRisk,
  grantExtraStrike,
  useHintCredit,
  GAME_MODES,
  GameMode,
  GameError,
  GameCaller,
  CompleteReason
} from '../services/gameService';
import { DailyError } from '../services/dailyService';
import { PlanRequiredError } from '../services/planService';

// What a client may say ended a game. Striking out is decided by the server alone,
// and the server checks the rest against its own clock and record.
const COMPLETE_REASONS: CompleteReason[] = ['completed', 'timeout', 'quit'];

/**
 * Who is calling: the logged-in user (set by the auth middleware from a
 * verified token) and the anonymous session id the browser sends.
 * Neither is ever taken from a user id in the request body.
 */
function getCaller(req: Request): GameCaller {
  const header = req.headers['x-session-id'];
  const headerSessionId = Array.isArray(header) ? header[0] : header;
  const bodySessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;

  return {
    userId: req.user?.userId,
    sessionId: headerSessionId || bodySessionId,
  };
}

/**
 * Send an error response. Errors the game rules raise carry their own status
 * and a message that is safe to show; anything else is a 500.
 */
function sendError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof GameError || error instanceof DailyError || error instanceof PlanRequiredError) {
    return res.status(error.status).json({
      success: false,
      error: error.message,
    });
  }

  console.error(`${fallbackMessage}:`, error);
  return res.status(500).json({
    success: false,
    error: fallbackMessage,
  });
}

function parsePositiveInt(value: unknown, fallback: number, max: number): number {
  const parsed = parseInt(String(value), 10);
  if (isNaN(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

/**
 * GET /api/history
 * Get the logged-in user's game history (word-level)
 */
export async function getHistory(req: Request, res: Response) {
  try {
    const pageNum = parsePositiveInt(req.query.page, 1, 100000);
    const limitNum = parsePositiveInt(req.query.limit, 20, 100);

    const history = await getGameHistory(req.user!.userId, pageNum, limitNum);

    res.json({
      success: true,
      data: {
        games: history,
        page: pageNum,
        limit: limitNum,
      },
    });
  } catch (error) {
    sendError(res, error, 'Failed to get history');
  }
}

/**
 * GET /api/history/detailed
 * Get the logged-in user's game history with all words and selections
 */
export async function getDetailedHistory(req: Request, res: Response) {
  try {
    const pageNum = parsePositiveInt(req.query.page, 1, 100000);
    const limitNum = parsePositiveInt(req.query.limit, 10, 50);

    const history = await getDetailedGameHistory(req.user!.userId, pageNum, limitNum);

    res.json({
      success: true,
      data: history,
    });
  } catch (error) {
    sendError(res, error, 'Failed to get detailed history');
  }
}

/**
 * GET /api/stats/summary
 * Get the logged-in user's game statistics
 */
export async function getStats(req: Request, res: Response) {
  try {
    const stats = await getGameStats(req.user!.userId);

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    sendError(res, error, 'Failed to get stats');
  }
}

/**
 * GET /api/game/presets
 * Get available difficulty presets
 */
export async function getPresets(req: Request, res: Response) {
  try {
    const presets = await getDifficultyPresets();

    res.json({
      success: true,
      data: presets,
    });
  } catch (error) {
    sendError(res, error, 'Failed to get difficulty presets');
  }
}

/**
 * POST /api/game/start
 * Start a new game with preloaded words
 */
export async function start(req: Request, res: Response) {
  try {
    const { difficulty, timerEnabled } = req.body;
    const caller = getCaller(req);

    // Validate required fields
    // The daily challenge, placement and packs choose their own words, so they take no difficulty
    const needsDifficulty = !['daily', 'placement', 'pack', 'review'].includes(req.body.mode);

    if ((needsDifficulty && (!difficulty || typeof difficulty !== 'string')) || !caller.sessionId) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: difficulty and sessionId',
      });
    }

    // The game is attributed to the logged-in user from their token, if any.
    // `settings` and `startBand` are a guest's device settings; an account's
    // own saved preferences are used instead when the caller is logged in.
    const gameData = await startGame({
      difficulty,
      userId: caller.userId,
      sessionId: caller.sessionId,
      timerEnabled,
      mode: GAME_MODES.includes(req.body.mode) ? (req.body.mode as GameMode) : undefined,
      deviceSettings: req.body.settings && typeof req.body.settings === 'object' ? req.body.settings : undefined,
      startBand: req.body.startBand,
      durationSeconds: req.body.durationSeconds,
      packKey: req.body.packKey,
      reviewSenseIds: req.body.senseIds,
      // A guest's lexicon is on their device: for a themed run it says which of the pack's words it knows and has missed
      packKnownSenseIds: req.body.knownSenseIds,
      packMissedSenseIds: req.body.missedSenseIds,
    });

    res.json({
      success: true,
      data: gameData,
    });
  } catch (error) {
    sendError(res, error, 'Failed to start game');
  }
}

/**
 * GET /api/game/current?mode=endless
 * The caller's open run in a mode, ready to carry on, or null. This is what
 * lets a refresh or the back button leave a run intact.
 */
export async function current(req: Request, res: Response) {
  try {
    const mode = typeof req.query.mode === 'string' && GAME_MODES.includes(req.query.mode as GameMode)
      ? req.query.mode
      : 'endless';

    res.json({
      success: true,
      data: { game: await getCurrentGame(getCaller(req), mode) },
    });
  } catch (error) {
    sendError(res, error, 'Failed to look for a game in progress');
  }
}

/**
 * POST /api/game/submit-word
 * Submit the player's choice for one word. The server decides whether it is correct.
 */
export async function submitWord(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    const historyId = Number(req.body.historyId);
    // Which of the definitions was picked, by its position on screen. Hints
    // are not reported here: the server recorded them as they were used.
    const selectedIndex = typeof req.body.selectedIndex === 'number' ? req.body.selectedIndex : NaN;

    // Validate required fields
    if (!Number.isInteger(gameId) || !Number.isInteger(historyId) || !Number.isInteger(selectedIndex)) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: gameId, historyId and selectedIndex',
      });
    }

    const result = await submitWordAnswer(
      { gameId, historyId, selectedIndex },
      getCaller(req)
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    sendError(res, error, 'Failed to submit answer');
  }
}

/**
 * POST /api/game/winnow
 * Spend a hint to rule out one wrong definition of the current word
 */
export async function winnow(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    const historyId = Number(req.body.historyId);

    if (!Number.isInteger(gameId) || !Number.isInteger(historyId)) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: gameId and historyId',
      });
    }

    const result = await winnowWord({ gameId, historyId }, getCaller(req));

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    sendError(res, error, 'Failed to use a hint');
  }
}

/**
 * POST /api/game/divulge
 * Show which word each definition belongs to. Before the word is answered
 * this costs the word's points; afterwards it is free.
 */
export async function divulge(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    const historyId = Number(req.body.historyId);

    if (!Number.isInteger(gameId) || !Number.isInteger(historyId)) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: gameId and historyId',
      });
    }

    const result = await divulgeWord({ gameId, historyId }, getCaller(req));

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    sendError(res, error, 'Failed to load the definitions\' details');
  }
}

/**
 * POST /api/game/risk
 * Take a risk word (the reply carries the question) or pass on it.
 */
export async function risk(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    const historyId = Number(req.body.historyId);

    if (!Number.isInteger(gameId) || !Number.isInteger(historyId) || typeof req.body.accept !== 'boolean') {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: gameId, historyId and accept',
      });
    }

    const result = await decideRisk({ gameId, historyId, accept: req.body.accept }, getCaller(req));

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    sendError(res, error, 'Failed to settle the risk word');
  }
}

/**
 * POST /api/game/extra-strike   { gameId }
 * POST /api/game/hint-credit    { gameId }
 * The sponsor slot's spare strike, and spending a bought hint credit.
 */
export async function extraStrike(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    if (!Number.isInteger(gameId)) {
      return res.status(400).json({ success: false, error: 'Missing required field: gameId' });
    }

    const result = req.path.endsWith('/hint-credit')
      ? await useHintCredit({ gameId }, getCaller(req))
      : await grantExtraStrike({ gameId }, getCaller(req));

    res.json({ success: true, data: result });
  } catch (error) {
    sendError(res, error, 'Failed to change the game');
  }
}

/**
 * POST /api/game/complete
 * Complete a game and get final score
 */
export async function complete(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    const reason: CompleteReason = COMPLETE_REASONS.includes(req.body.reason)
      ? req.body.reason
      : 'quit';

    // Validate required fields
    if (!Number.isInteger(gameId)) {
      return res.status(400).json({
        success: false,
        error: 'Missing required field: gameId',
      });
    }

    const result = await completeGame(
      {
        gameId,
        reason,
      },
      getCaller(req)
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    sendError(res, error, 'Failed to complete game');
  }
}

/**
 * POST /api/game/fetch-next-batch
 * Fetch next batch of words for an ongoing game (endless mode)
 */
export async function getNextBatch(req: Request, res: Response) {
  try {
    const gameId = Number(req.body.gameId);
    const { batchSize } = req.body;

    // Validate required fields
    if (!Number.isInteger(gameId)) {
      return res.status(400).json({
        success: false,
        error: 'Missing required field: gameId',
      });
    }

    const result = await fetchNextBatch(
      {
        gameId,
        batchSize,
      },
      getCaller(req)
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    sendError(res, error, 'Failed to fetch next batch');
  }
}

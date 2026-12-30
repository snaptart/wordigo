/**
 * Daily Challenge Service
 *
 * One two-minute game a day, the same for everyone (see game/daily.ts for the
 * rules). This service chooses and stores the day's questions, says whether a
 * player has had their attempt, and keeps the day's leaderboard.
 *
 * The day's questions are chosen the first time anyone asks for them on that
 * UTC day, from the date and a secret, and stored in daily_challenges. Every
 * player after that gets the stored row, so the bank can be rebuilt in the
 * middle of a day without changing the day's game.
 */

import prisma from '../utils/prisma';
import { drawFromPool, poolInPlay, mostDrawable, DISTRACTORS_PER_QUESTION } from '../questionBank/draw';
import { isRetiredSense } from '../questionBank/retiredWords';
import { retirementsUpToDate } from './retirementService';
import { createRng } from '../questionBank/distractors';
import {
  DAILY_BAND_PLAN,
  DAILY_NO_REPEAT_DAYS,
  utcDateKey,
  dateFromKey,
  secondsUntilNextDay,
  dailySeed,
  seedNumber,
  buildShareText,
} from '../game/daily';
import { CORRECT_RESULT } from '../game/rules';
import { appUrl } from '../config/features';

/** One question of a day's challenge, as stored: the same for every player. */
export interface DailyQuestion {
  /** The sense being asked about */
  senseId: number;
  /** The three wrong answers */
  wrongSenseIds: number[];
  /** Which of the four positions holds the right answer (0-3) */
  defOrder: number;
  band: number;
}

export interface DailyChallenge {
  id: number;
  dateKey: string;
  questions: DailyQuestion[];
}

/** An error whose message is safe to show the player, with the HTTP status to send. */
export class DailyError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'DailyError';
  }
}

/**
 * The secret behind the day's choices. Without it the words cannot be worked
 * out from the date. DAILY_SECRET if set; otherwise the login secret, which
 * every deployment already has.
 */
function dailySecret(): string {
  return process.env.DAILY_SECRET || process.env.JWT_SECRET || 'development-only-daily-secret';
}

interface QuestionRow {
  senseid: number;
  difficulty_band: number;
  distractor_sense_ids: number[];
  distractor_strategies: string[];
}

/** How many more questions than needed are read for each band, in case some cannot be used */
const SPARE_QUESTIONS = 6;

/**
 * Choose a day's questions from the bank. The same date and secret pick the
 * same questions from the same bank, and nothing about the choice can be
 * predicted without the secret.
 */
async function chooseQuestions(dateKey: string): Promise<DailyQuestion[]> {
  const seed = dailySeed(dateKey, dailySecret());
  const rng = createRng(seedNumber(seed));

  // A word retired in the admin is not asked (its questions are switched off)
  // and must not be one of the day's wrong answers either
  await retirementsUpToDate();
  const inPlay = (row: QuestionRow) => poolInPlay(
    row.distractor_sense_ids.map((senseId, i) => ({ senseId, strategy: row.distractor_strategies[i] })),
    entry => entry.senseId,
    isRetiredSense
  );

  // Words used recently are left out, so the same word does not come round again soon
  const since = new Date(dateFromKey(dateKey).getTime() - DAILY_NO_REPEAT_DAYS * 24 * 60 * 60 * 1000);
  const recent = await prisma.daily_challenges.findMany({
    where: { date: { gte: since } },
    select: { sense_ids: true },
  });
  const used = Array.from(new Set(recent.flatMap(row => row.sense_ids)));

  const neededByBand = new Map<number, number>();
  for (const band of DAILY_BAND_PLAN) neededByBand.set(band, (neededByBand.get(band) ?? 0) + 1);

  // The default mix: every category, every length, names included, exactly as
  // a game with no settings would draw. Ordering by a hash of the sense and
  // the day's seed is a shuffle that only the server can reproduce.
  const byBand = new Map<number, QuestionRow[]>();
  for (const [band, needed] of neededByBand) {
    const rows = await prisma.$queryRawUnsafe<QuestionRow[]>(
      `SELECT senseid, difficulty_band, distractor_sense_ids, distractor_strategies
         FROM wordigo_questions
        WHERE question_type = 'definition' AND is_active AND difficulty_band = $1
          AND senseid <> ALL($2::int[])
        ORDER BY md5(senseid::text || $3)
        LIMIT $4`,
      band, used, seed, needed + SPARE_QUESTIONS
    );

    // A question whose pool has been left short by a retirement is passed
    // over for the next in the day's order. With no retirements none is, and
    // the day's questions are the ones they always were.
    const usable = rows.filter(row => mostDrawable(inPlay(row).map(entry => entry.strategy)) >= DISTRACTORS_PER_QUESTION);

    if (usable.length < needed) {
      throw new DailyError(503, "Today's challenge is not available right now.");
    }
    byBand.set(band, usable);
  }

  return DAILY_BAND_PLAN.map(band => {
    const row = byBand.get(band)!.shift()!;
    const wrong = drawFromPool(inPlay(row), entry => entry.strategy, rng);

    if (wrong.length < DISTRACTORS_PER_QUESTION) {
      throw new DailyError(503, "Today's challenge is not available right now.");
    }

    return {
      senseId: row.senseid,
      wrongSenseIds: wrong.map(entry => entry.senseId),
      defOrder: Math.floor(rng() * 4),
      band: row.difficulty_band,
    };
  });
}

/**
 * The challenge for a day, chosen and stored if this is the first request for
 * it. Two requests arriving together both end up with the one stored row.
 */
export async function getOrCreateChallenge(dateKey: string): Promise<DailyChallenge> {
  const date = dateFromKey(dateKey);

  let row = await prisma.daily_challenges.findUnique({ where: { date } });

  if (!row || !row.questions) {
    const questions = await chooseQuestions(dateKey);

    // Whoever gets there first writes the day's questions; everyone else keeps theirs out
    await prisma.$executeRawUnsafe(
      `INSERT INTO daily_challenges (date, sense_ids, questions)
       VALUES ($1::date, $2::int[], $3::jsonb)
       ON CONFLICT (date) DO UPDATE
         SET sense_ids = EXCLUDED.sense_ids, questions = EXCLUDED.questions
       WHERE daily_challenges.questions IS NULL`,
      dateKey,
      questions.map(question => question.senseId),
      JSON.stringify(questions)
    );

    row = await prisma.daily_challenges.findUnique({ where: { date } });
  }

  if (!row || !row.questions) {
    throw new DailyError(503, "Today's challenge is not available right now.");
  }

  return { id: row.id, dateKey, questions: row.questions as unknown as DailyQuestion[] };
}

/** Whose attempt: an account's, or a guest device's (its session id). */
export interface DailyPlayer {
  userId?: number;
  sessionId?: string;
}

function attemptOf(player: DailyPlayer, dateKey: string) {
  return {
    mode: 'daily',
    challenge_date: dateFromKey(dateKey),
    ...(player.userId
      ? { userID: player.userId }
      : { userID: null, phpSessionID: player.sessionId ?? '' }),
  };
}

/** The player's game for a day's challenge, if they have started one. */
export async function findAttempt(player: DailyPlayer, dateKey: string) {
  if (!player.userId && !player.sessionId) return null;
  return prisma.wordigo_games.findFirst({ where: attemptOf(player, dateKey) });
}

export interface DailyResult {
  score: number;
  correctWords: number;
  wordsCompleted: number;
  bestStreak: number;
  /** Each answer in order: true for right */
  sequence: boolean[];
  /** A result to paste somewhere, with no words in it */
  shareText: string;
  /** Place on the day's leaderboard (signed-in players only) */
  rank?: number;
}

/** Each answer of a game in the order it was given: true for right. */
export async function answerSequence(gameId: number): Promise<boolean[]> {
  const rows = await prisma.wordigo_history.findMany({
    where: { wordigoGameID: gameId, senseidSelected: { not: null }, wordigoResult: { not: null } },
    orderBy: { wordigoHistoryID: 'asc' },
    select: { wordigoResult: true },
  });
  return rows.map(row => row.wordigoResult === CORRECT_RESULT);
}

/** The result of a finished daily game, with the text to share. */
export async function dailyResultOf(game: {
  id: number;
  userID: number | null;
  finalScore: number | null;
  session_score: number;
  correctWords: number;
  wordsCompleted: number;
  best_streak: number;
  challenge_date: Date | null;
}): Promise<DailyResult> {
  const dateKey = utcDateKey(game.challenge_date ?? new Date());
  const score = game.finalScore ?? game.session_score ?? 0;
  const sequence = await answerSequence(game.id);

  return {
    score,
    correctWords: game.correctWords,
    wordsCompleted: game.wordsCompleted,
    bestStreak: game.best_streak,
    sequence,
    shareText: buildShareText({
      dateKey,
      score,
      sequence,
      bestStreak: game.best_streak,
      url: `${appUrl()}/daily`,
    }),
    rank: game.userID ? await rankOf(dateKey, game.userID) : undefined,
  };
}

export interface DailyStatus {
  /** Today, by UTC: "2026-12-28" */
  date: string;
  /** Seconds until the next challenge */
  secondsUntilNext: number;
  /** 'none': not played yet. 'playing': started and the clock is still running. 'done': finished. */
  state: 'none' | 'playing' | 'done';
  /** The player's result, once done */
  result?: DailyResult;
  /** How many signed-in players are on today's leaderboard */
  players: number;
}

/** Where a player stands with today's challenge. */
export async function getDailyStatus(player: DailyPlayer, now: Date = new Date()): Promise<DailyStatus> {
  const date = utcDateKey(now);

  const [attempt, players] = await Promise.all([
    findAttempt(player, date),
    countPlayers(date),
  ]);

  const status: DailyStatus = { date, secondsUntilNext: secondsUntilNextDay(now), state: 'none', players };

  if (!attempt) return status;

  // Still open with time on the clock: it can be carried on. (An open game
  // whose time has run out is closed the moment anything touches it; until
  // then it is reported as done, with the score it has.)
  const stillRunning = attempt.gameStatus === 'in_progress'
    && !!attempt.ends_at && attempt.ends_at.getTime() > now.getTime();

  if (stillRunning) {
    return { ...status, state: 'playing' };
  }

  return { ...status, state: 'done', result: await dailyResultOf(attempt) };
}

/** Put a finished daily game on the day's leaderboard. Signed-in players only. */
export async function recordCompletion(game: {
  id: number;
  userID: number | null;
  mode: string;
  challenge_date: Date | null;
  finalScore: number | null;
  session_score: number;
  correctWords: number;
  wordsCompleted: number;
  best_streak: number;
}): Promise<void> {
  if (game.mode !== 'daily' || !game.userID || !game.challenge_date) return;

  const challenge = await prisma.daily_challenges.findUnique({ where: { date: game.challenge_date } });
  if (!challenge) return;

  // One entry per player per day; the attempt is single, so the first write stands
  await prisma.$executeRawUnsafe(
    `INSERT INTO challenge_completions (user_id, challenge_id, score, game_id, correct_words, words_completed, best_streak)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, challenge_id) DO NOTHING`,
    game.userID,
    challenge.id,
    game.finalScore ?? game.session_score ?? 0,
    game.id,
    game.correctWords,
    game.wordsCompleted,
    game.best_streak
  );
}

async function challengeIdFor(dateKey: string): Promise<number | null> {
  const challenge = await prisma.daily_challenges.findUnique({
    where: { date: dateFromKey(dateKey) },
    select: { id: true },
  });
  return challenge?.id ?? null;
}

async function countPlayers(dateKey: string): Promise<number> {
  const challengeId = await challengeIdFor(dateKey);
  if (!challengeId) return 0;
  return prisma.challenge_completions.count({ where: { challenge_id: challengeId } });
}

/** A player's place on a day's leaderboard: best score first, earlier finish breaking ties. */
async function rankOf(dateKey: string, userId: number): Promise<number | undefined> {
  const challengeId = await challengeIdFor(dateKey);
  if (!challengeId) return undefined;

  // How many finished ahead: a higher score, or the same score sooner
  const rows = await prisma.$queryRawUnsafe<Array<{ rank: bigint }>>(
    `SELECT 1 + (
       SELECT count(*) FROM challenge_completions other
        WHERE other.challenge_id = mine.challenge_id
          AND (other.score > mine.score OR (other.score = mine.score AND other.completed_at < mine.completed_at))
     ) AS rank
       FROM challenge_completions mine
      WHERE mine.challenge_id = $1 AND mine.user_id = $2`,
    challengeId, userId
  );

  // No row: the player is not on the board
  return rows.length > 0 ? Number(rows[0].rank) : undefined;
}

export interface LeaderboardEntry {
  rank: number;
  username: string;
  score: number;
  correctWords: number;
  wordsCompleted: number;
  bestStreak: number;
  /** This row is the caller's own */
  isYou: boolean;
}

export interface Leaderboard {
  date: string;
  players: number;
  entries: LeaderboardEntry[];
  /** The caller's own place, when they are signed in and have played */
  you?: { rank: number; score: number };
}

const LEADERBOARD_SIZE = 50;

/** A day's leaderboard: the top scores of signed-in players. */
export async function getLeaderboard(dateKey: string, userId?: number): Promise<Leaderboard> {
  const challengeId = await challengeIdFor(dateKey);
  if (!challengeId) return { date: dateKey, players: 0, entries: [] };

  const [rows, players] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{
      user_id: number; username: string; score: number; correct_words: number; words_completed: number; best_streak: number;
    }>>(
      `SELECT c.user_id, u.username, c.score, c.correct_words, c.words_completed, c.best_streak
         FROM challenge_completions c
         JOIN users u ON u.id = c.user_id
        WHERE c.challenge_id = $1
        ORDER BY c.score DESC, c.completed_at ASC
        LIMIT $2`,
      challengeId, LEADERBOARD_SIZE
    ),
    prisma.challenge_completions.count({ where: { challenge_id: challengeId } }),
  ]);

  const entries = rows.map((row, index) => ({
    rank: index + 1,
    username: row.username,
    score: row.score,
    correctWords: row.correct_words,
    wordsCompleted: row.words_completed,
    bestStreak: row.best_streak,
    isYou: row.user_id === userId,
  }));

  let you: Leaderboard['you'];
  if (userId) {
    const mine = entries.find(entry => entry.isYou);
    if (mine) {
      you = { rank: mine.rank, score: mine.score };
    } else {
      const rank = await rankOf(dateKey, userId);
      if (rank) {
        const own = await prisma.challenge_completions.findFirst({
          where: { challenge_id: challengeId, user_id: userId },
          select: { score: true },
        });
        you = { rank, score: own?.score ?? 0 };
      }
    }
  }

  return { date: dateKey, players, entries, you };
}

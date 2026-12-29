/**
 * Game Service
 *
 * Manages game state, history, and answer validation.
 *
 * The server is the referee: it records which words it issued for a game,
 * decides whether an answer is right from its own record, keeps the hint
 * count, and banks the score. The client is never told which definition is
 * right until it has answered: it gets the four definitions in display order
 * and only says which position was picked.
 */

import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma';
import { GameWord, fetchPronunciationData } from './wordService';
import { buildLiveQuestion } from './liveQuestionService';
import { posName, displayWordOfSense } from '../utils/words';
import {
  resolveWordSelection,
  resolveDeviceSelection,
  WORD_LENGTH_THRESHOLDS,
  ResolvedWordSelection,
  DeviceSettings,
} from './wordSelectionService';
import { getBankQuestions, getBankOptions, ServedQuestion } from './questionBankService';
import { timerForDefinition } from '../questionBank/generator';
import { saveAdaptiveBand, getUserPreferences } from './userPreferencesService';
import { loadOptionDetails, OptionDetail } from './optionDetailService';
import { displayOrder, winnowOrder } from '../utils/optionOrder';
import type { PronunciationData } from '../utils/pronunciationBuilder';
import { applyAnswer, AnswerOutcome, MAX_STRIKES, MAX_HINTS, CORRECT_RESULT } from '../game/rules';
import { clampBand, DEFAULT_BAND } from '../game/scoring';

const MAX_BATCH_SIZE = 20;
const WORD_BUILD_CONCURRENCY = 10;
// How often an answer is recomputed when another request changed the game first
const MAX_ANSWER_ATTEMPTS = 4;

/**
 * An error the client caused or can act on. Controllers send `status` as the
 * HTTP status and `message` as the error text.
 */
export class GameError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GameError';
    this.status = status;
  }
}

/**
 * Who is making a request: a logged-in user (from their access token) and/or
 * the anonymous session id the browser generated.
 */
export interface GameCaller {
  userId?: number;
  sessionId?: string;
}

/**
 * A game belongs to the account that started it, or - for guests - to the
 * browser session that started it.
 */
function assertGameAccess(
  game: { userID: number | null; phpSessionID: string | null },
  caller: GameCaller
): void {
  const allowed = game.userID
    ? caller.userId === game.userID
    : !!caller.sessionId && caller.sessionId === game.phpSessionID;

  if (!allowed) {
    throw new GameError(403, 'This game belongs to someone else');
  }
}

/**
 * Get user's game history (word-level)
 */
export async function getGameHistory(
  userId: number,
  page: number = 1,
  limit: number = 20
) {
  const skip = (page - 1) * limit;

  const history = await prisma.wordigo_history.findMany({
    where: {
      userID: userId,
      senseidSelected: { not: null }, // only words the player actually answered
    },
    skip,
    take: limit,
    orderBy: { createTs: 'desc' },
    include: {
      correctSense: {
        include: {
          words: true,
          synsets: true,
        },
      },
      falseSense: {
        include: {
          words: true,
          synsets: true,
        },
      },
      selectedSense: {
        include: {
          words: true,
          synsets: true,
        },
      },
    },
  });

  return history.map(record => ({
    wordigoHistoryID: record.wordigoHistoryID,
    wordigoGameID: record.wordigoGameID,
    senseid: record.senseid,
    senseidFalse: record.senseidFalse,
    senseidSelected: record.senseidSelected,
    defOrder: record.defOrder,
    wordigoResult: record.wordigoResult,
    createTs: record.createTs,
    word: record.correctSense.words.lemma,
    definition: record.correctSense.synsets.definition,
    wordFalse: record.falseSense.words.lemma,
    definitionFalse: record.falseSense.synsets.definition,
  }));
}

/**
 * A player's finished games, newest first, each with the words played in the
 * order they were played: the word, its definition, the wrong definitions
 * that were offered with it, and what the player picked.
 *
 * Three queries however many games and words are on the page: the games,
 * their history rows, and every sense those rows mention.
 */
export async function getDetailedGameHistory(
  userId: number,
  page: number = 1,
  limit: number = 20
) {
  const skip = (page - 1) * limit;

  // Only finished games that were actually played
  const where = { userID: userId, gameStatus: { in: ['completed', 'failed'] } };

  const [games, totalGames] = await Promise.all([
    prisma.wordigo_games.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.wordigo_games.count({ where }),
  ]);

  const rows = games.length === 0 ? [] : await prisma.wordigo_history.findMany({
    where: { wordigoGameID: { in: games.map(game => game.id) }, senseidSelected: { not: null } },
    // The order the words were issued in, which is the order they were played
    orderBy: { wordigoHistoryID: 'asc' },
  });

  const wrongIdsOf = (row: (typeof rows)[number]): number[] =>
    Array.isArray(row.wrongSenseIds) ? (row.wrongSenseIds as number[]) : [row.senseidFalse];

  const senseIds = new Set<number>();
  for (const row of rows) {
    senseIds.add(row.senseid);
    if (row.senseidSelected !== null) senseIds.add(row.senseidSelected);
    for (const wrongId of wrongIdsOf(row)) senseIds.add(wrongId);
  }

  const senses = senseIds.size === 0 ? [] : await prisma.senses.findMany({
    where: { senseid: { in: Array.from(senseIds) } },
    include: {
      words: true,
      synsets: true,
      casedwords: true,
      wordigo_difficulty_calculated: {
        select: { difficulty_band: true, overall_difficulty_score: true },
      },
    },
  });
  const senseById = new Map(senses.map(sense => [sense.senseid, sense]));

  const describe = (senseId: number) => {
    const sense = senseById.get(senseId);
    return {
      senseid: senseId,
      word: sense ? displayWordOfSense(sense) : 'Unknown',
      definition: sense?.synsets.definition ?? 'Unknown',
      difficultyBand: sense?.wordigo_difficulty_calculated?.difficulty_band ?? null,
      difficultyScore: sense?.wordigo_difficulty_calculated?.overall_difficulty_score ?? null,
    };
  };

  const gamesWithHistory = games.map(game => {
    const words = rows
      .filter(row => row.wordigoGameID === game.id)
      .map(row => {
        const correctWord = describe(row.senseid);
        const wrongDefinitions = wrongIdsOf(row).map(describe);

        // Whether the wrong answers were about as hard as the word itself
        let selectionStrategy = 'unknown';
        const wrongBands = wrongDefinitions
          .map(wrong => wrong.difficultyBand)
          .filter((band): band is number => band !== null && band !== undefined);
        if (correctWord.difficultyBand !== null && wrongBands.length > 0) {
          const averageWrongBand = wrongBands.reduce((sum, band) => sum + band, 0) / wrongBands.length;
          selectionStrategy = Math.abs(correctWord.difficultyBand - averageWrongBand) <= 1
            ? 'difficulty_matched'
            : 'random';
        }

        return {
          historyId: row.wordigoHistoryID,
          defOrder: row.defOrder,
          // The band the word was scored at, when the game recorded one
          correctWord: { ...correctWord, difficultyBand: row.band ?? correctWord.difficultyBand },
          wrongDefinitions,
          userSelection: row.senseidSelected !== null
            ? { senseid: row.senseidSelected, word: describe(row.senseidSelected).word, definition: describe(row.senseidSelected).definition }
            : null,
          isCorrect: row.wordigoResult === CORRECT_RESULT,
          selectionStrategy,
          pointsEarned: row.points_earned,
          timeToAnswer: row.wordigoTas,
          createdAt: row.createTs,
        };
      });

    const correctCount = words.filter(word => word.isCorrect).length;
    const accuracy = words.length > 0 ? (correctCount / words.length) * 100 : 0;

    return {
      gameId: game.id,
      difficulty: game.difficulty,
      totalWords: game.totalWords,
      wordsCompleted: game.wordsCompleted,
      correctWords: game.correctWords,
      finalScore: game.finalScore || 0,
      timeLimit: game.timeLimit,
      timeRemaining: game.timeRemaining || 0,
      timerEnabled: game.timerEnabled,
      gameStatus: game.gameStatus,
      failReason: game.failReason,
      bestStreak: game.best_streak,
      createdAt: game.createdAt,
      completedAt: game.completedAt,
      accuracy: Math.round(accuracy * 10) / 10,
      words,
    };
  });

  return {
    games: gamesWithHistory,
    pagination: {
      page,
      limit,
      totalGames,
      totalPages: Math.ceil(totalGames / limit),
    },
  };
}

/**
 * Get game statistics for a user
 */
export async function getGameStats(userId: number) {
  // Only words the player actually answered
  const where = { userID: userId, senseidSelected: { not: null } };

  const [totalGames, correctAnswers] = await Promise.all([
    prisma.wordigo_history.count({ where }),
    prisma.wordigo_history.count({
      where: {
        ...where,
        wordigoResult: CORRECT_RESULT,
      },
    }),
  ]);

  const accuracy = totalGames > 0 ? (correctAnswers / totalGames) * 100 : 0;

  // Calculate longest streak (simplified)
  const history = await prisma.wordigo_history.findMany({
    where,
    orderBy: { createTs: 'asc' },
    select: { wordigoResult: true },
  });

  let longestStreak = 0;
  let currentStreak = 0;

  for (const record of history) {
    if (record.wordigoResult === CORRECT_RESULT) {
      currentStreak++;
      longestStreak = Math.max(longestStreak, currentStreak);
    } else {
      currentStreak = 0;
    }
  }

  // Calculate average speed (time to answer)
  const avgSpeed = await prisma.wordigo_history.aggregate({
    where: {
      ...where,
      wordigoTas: { not: null },
      wordigoTts: { not: null },
    },
    _avg: {
      wordigoTas: true,
    },
  });

  return {
    totalGames,
    correctAnswers,
    accuracy: Math.round(accuracy * 100) / 100,
    longestStreak,
    averageSpeed: avgSpeed._avg.wordigoTas || 0,
  };
}

/**
 * WORD ISSUING
 */

/** A question that can be issued to a player, whichever way it was made. */
type PlayableWord = GameWord | ServedQuestion;

/**
 * A question as the browser receives it. Nothing in it says which definition
 * is the right one: no sense ids, no words for the other definitions, no
 * "this one was chosen as a wrong answer because..." labels.
 */
export interface ClientWord {
  historyId: number;
  word: string;
  pos?: string;
  posName?: string;
  pronunciation?: PronunciationData;
  /** The four definitions, in the order to show them */
  definitions: string[];
  /** Suggested seconds to answer */
  timer: number;
  /** The word's difficulty band (1-5): what a right answer is scored at */
  band: number;
}

/** The band a question is scored at: its own, whichever way it was made. */
function bandOf(word: PlayableWord): number {
  return clampBand('band' in word ? word.band : word.correctWord.difficulty_band);
}

function toClientWord(word: PlayableWord, historyId: number): ClientWord {
  const definitionBySense = new Map<number, string>([
    [word.correctWord.senseid, word.correctWord.goodDefinition],
    ...word.wrongWords.map((wrong): [number, string] => [wrong.senseid, wrong.badDefinition]),
  ]);

  const order = displayOrder(
    word.correctWord.senseid,
    word.wrongWords.map(wrong => wrong.senseid),
    word.defOrder
  );

  return {
    historyId,
    word: word.correctWord.word,
    pos: word.correctWord.pos,
    posName: word.correctWord.posName,
    pronunciation: word.correctWord.pronunciation,
    definitions: order.map(senseId => definitionBySense.get(senseId)!),
    timer: word.timer,
    band: bandOf(word),
  };
}

/** What the server stored about a question's options when it was issued. */
interface IssuedOptions {
  senseid: number;
  senseidFalse: number;
  wrongSenseIds: Prisma.JsonValue | null;
  defOrder: number;
}

function storedWrongSenseIds(record: IssuedOptions): number[] {
  return Array.isArray(record.wrongSenseIds)
    ? (record.wrongSenseIds as number[])
    : [record.senseidFalse];
}

/** The senses behind a question's definitions, in the order the player sees them. */
function storedDisplayOrder(record: IssuedOptions): number[] {
  return displayOrder(record.senseid, storedWrongSenseIds(record), record.defOrder);
}

/**
 * Get `count` questions at a difficulty band for a player, skipping any sense
 * in `excludeSenseIds`.
 *
 * Questions come from the question bank when it has them: one query, already
 * curated. Anything the bank cannot supply (it has not been generated yet, or
 * the player's filters leave too few) is built live from the dictionary.
 */
async function generateWords(
  count: number,
  player: { userId: number | null; deviceSelection?: ResolvedWordSelection | null },
  band: number,
  excludeSenseIds: Iterable<number> = []
): Promise<PlayableWord[]> {
  // Word Categories and word length: an account's are saved on the server and
  // resolved once for the whole batch; a guest's came from their device when
  // the game started and are kept on the game. The band is the game's, which
  // for an adaptive game may have moved since the preferences were saved.
  const filters = player.userId
    ? await resolveWordSelection({ userId: player.userId })
    : player.deviceSelection ?? null;
  const selection = filters ? { ...filters, difficultyBand: band } : null;

  const words: PlayableWord[] = [];
  const used = new Set<number>(excludeSenseIds);

  const banked = await getBankQuestions({
    band,
    count,
    excludeSenseIds: Array.from(used),
    // The player's Word Categories. Names of people and places follow them
    // like any other word (they exist only in the bank, not in live generation).
    lexdomainIds: selection?.categoryDomainIds,
    maxWordLength: selection && selection.wordLengthFilter !== 'all'
      ? WORD_LENGTH_THRESHOLDS[selection.wordLengthFilter].max
      : undefined,
  });

  for (const question of banked) {
    used.add(question.correctWord.senseid);
    words.push(question);
  }

  // Build the rest live. Questions are built concurrently: each one needs
  // several database round trips, and building them one after another was
  // what made starting a game take many seconds.
  const buildOne = (): Promise<GameWord> =>
    buildLiveQuestion(selection ?? { difficultyBand: band, wordLengthFilter: 'all', allowObscureWords: true });

  let attemptsLeft = (count - words.length) * 4; // bounded, so a bad filter can't loop forever
  let lastError: unknown;

  while (words.length < count && attemptsLeft > 0) {
    const batch = Math.min(count - words.length, WORD_BUILD_CONCURRENCY, attemptsLeft);
    attemptsLeft -= batch;

    const results = await Promise.allSettled(Array.from({ length: batch }, buildOne));

    for (const result of results) {
      if (result.status === 'rejected') {
        lastError = result.reason;
        continue;
      }

      const senseId = result.value.correctWord.senseid;
      if (used.has(senseId)) continue; // no repeats within a game

      used.add(senseId);
      words.push(result.value);
    }
  }

  if (words.length === 0) {
    throw lastError instanceof Error ? lastError : new Error('Could not load any words');
  }

  return words;
}

/**
 * Record the questions being sent to the player.
 *
 * Each question gets its history row now, before the player sees it. That row
 * is the server's own record of the right answer and the options offered, and
 * it is what an answer is later checked against. What goes to the browser is
 * the question with the answer left out.
 */
async function issueWords(
  game: { id: number; userID: number | null; phpSessionID: string | null; timeLimit: number },
  words: PlayableWord[]
): Promise<ClientWord[]> {
  if (words.length === 0) return [];

  const rows = await prisma.wordigo_history.createManyAndReturn({
    data: words.map(word => ({
      wordigoGameID: game.id,
      senseid: word.correctWord.senseid,
      senseidFalse: word.wrongWords[0].senseid, // Keep for backward compatibility
      wrongSenseIds: word.wrongWords.map(w => w.senseid),
      defOrder: word.defOrder,
      band: bandOf(word),
      userID: game.userID,
      phpSessionID: game.phpSessionID,
      wordigoTts: game.timeLimit,
      hpFlag: 0,
    })),
    select: { wordigoHistoryID: true, senseid: true },
  });

  // Senses are unique within a batch, so they identify the row
  const historyIdBySense = new Map(rows.map(row => [row.senseid, row.wordigoHistoryID]));

  return words.map(word => toClientWord(word, historyIdBySense.get(word.correctWord.senseid)!));
}

/**
 * GAME LIFECYCLE
 */

interface StartGameParams {
  difficulty: string;
  /** Which kind of game (default 'endless') */
  mode?: GameMode;
  userId?: number;
  sessionId: string;
  timerEnabled?: boolean;
  /** A guest's Word Categories and word length, from their device. Ignored for accounts. */
  deviceSettings?: DeviceSettings;
  /** Where a guest's adaptive difficulty had got to, from their device. Ignored for accounts. */
  startBand?: unknown;
}

interface StartGameResult {
  gameId: number;
  difficulty: string;
  totalWords: number;
  timeLimit: number;
  timerEnabled: boolean;
  hintsRemaining: number;
  /** The band the first words are drawn from */
  band: number;
  /** Whether the band follows the player's answers */
  adaptive: boolean;
  words: ClientWord[];
}

/** Words sent when a game starts; more are fetched as the player goes. */
const START_BATCH_SIZE = 10;

/** The band a new adaptive player starts at, until they have a record. */
const ADAPTIVE_START_BAND = 1;

/**
 * The band a game starts at, and whether it adapts.
 *
 * A fixed difficulty is its preset's band. Adaptive starts where the player's
 * last adaptive game left off: an account's band is saved on the server, a
 * guest's on their device (`deviceBand`).
 */
async function resolveGameDifficulty(
  userId: number | null,
  presetBand: number | null,
  deviceBand?: unknown
): Promise<{ band: number; adaptive: boolean }> {
  if (presetBand !== null) {
    return { band: clampBand(presetBand), adaptive: false };
  }

  if (!userId) {
    return { band: clampBand(typeof deviceBand === 'number' ? deviceBand : DEFAULT_BAND), adaptive: true };
  }

  try {
    const preferences = await getUserPreferences(userId);
    return {
      band: clampBand(preferences.adaptiveDifficultyData?.currentBand ?? ADAPTIVE_START_BAND),
      adaptive: true,
    };
  } catch (error) {
    console.error('Error reading adaptive difficulty, starting at the default band:', error);
    return { band: DEFAULT_BAND, adaptive: true };
  }
}

/**
 * Start a new game with preloaded words
 */
export async function startGame(params: StartGameParams): Promise<StartGameResult> {
  // The preset and the account are independent lookups: ask for both at once.
  // (The user id comes from a verified token, but the account may have been
  // deleted since.)
  const [preset, account] = await Promise.all([
    prisma.game_difficulty_presets.findUnique({
      where: { name: params.difficulty },
    }),
    params.userId
      ? prisma.users.findUnique({ where: { id: params.userId }, select: { id: true } })
      : Promise.resolve(null),
  ]);

  if (!preset) {
    throw new GameError(400, `Invalid difficulty: ${params.difficulty}`);
  }

  // Default to timer enabled if not specified
  const timerEnabled = params.timerEnabled !== undefined ? params.timerEnabled : true;

  if (params.userId && !account) {
    console.warn(`User ID ${params.userId} not found, creating game without user association`);
  }
  const userId: number | null = account?.id ?? null;
  const mode: GameMode = params.mode ?? 'endless';

  const [{ band, adaptive }, deviceSelection] = await Promise.all([
    resolveGameDifficulty(userId, preset.difficultyBand, params.startBand),
    // A guest's Word Categories and word length. Never fails the game: bad
    // settings just mean no filter.
    userId
      ? Promise.resolve(null)
      : resolveDeviceSelection(params.deviceSettings).catch(error => {
          console.error('Error reading device settings, starting without filters:', error);
          return null;
        }),
    // A player has one open run per mode: close any earlier one, banking its
    // score. Done before the new game exists, so it cannot close that one.
    closeEarlierRuns({ userId: userId ?? undefined, sessionId: params.sessionId }, mode),
  ]);

  // Create the game record and build its questions at the same time
  const [game, words] = await Promise.all([
    prisma.wordigo_games.create({
      data: {
        userID: userId,
        phpSessionID: params.sessionId,
        difficulty: params.difficulty,
        mode,
        totalWords: START_BATCH_SIZE,
        timeLimit: preset.timeLimit,
        timerEnabled,
        wordsCompleted: 0,
        correctWords: 0,
        gameStatus: 'in_progress',
        // Hints are for logged-in players; guests play without them
        hints_remaining: userId ? MAX_HINTS : 0,
        band,
        adaptive,
        selection: deviceSelection ? (deviceSelection as unknown as Prisma.InputJsonValue) : undefined,
      },
    }),
    // Don't let a word failure reject before the game row exists; handle it below
    generateWords(START_BATCH_SIZE, { userId, deviceSelection }, band).catch((error: unknown) => error as Error),
  ]);

  if (words instanceof Error) {
    await prisma.wordigo_games.update({
      where: { id: game.id },
      data: { gameStatus: 'abandoned', completedAt: new Date() },
    });
    throw words;
  }

  const issuedWords = await issueWords(game, words);

  if (issuedWords.length !== START_BATCH_SIZE) {
    await prisma.wordigo_games.update({
      where: { id: game.id },
      data: { totalWords: issuedWords.length },
    });
  }

  return {
    gameId: game.id,
    difficulty: params.difficulty,
    totalWords: issuedWords.length,
    timeLimit: preset.timeLimit,
    timerEnabled,
    hintsRemaining: game.hints_remaining,
    band,
    adaptive,
    words: issuedWords,
  };
}

/**
 * RESUMING A RUN
 *
 * A run stays open until it is ended (three strikes, "end run", time up), so
 * refreshing the page or pressing the browser's back button loses nothing:
 * the client asks for the caller's open run and carries on from the first
 * word not yet answered. A player has one open run per mode; starting another
 * closes the earlier one and banks its score.
 */

export type GameMode = 'endless';
export const GAME_MODES: GameMode[] = ['endless'];

/** A run can be picked up again for this long after it was started. */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

/** ...unless no word in it has been answered: then only for this long. */
const UNTOUCHED_RUN_WINDOW_MS = 30 * 60 * 1000;

/** The open games of one player in one mode: an account's, or a guest session's. */
function openGamesOf(caller: GameCaller, mode: string): Prisma.wordigo_gamesWhereInput {
  return {
    gameStatus: 'in_progress',
    mode,
    // Games from before runs could be resumed have no band; they are left alone
    band: { not: null },
    ...(caller.userId
      ? { userID: caller.userId }
      : { userID: null, phpSessionID: caller.sessionId ?? '' }),
  };
}

/** Close a player's open runs in a mode, banking what each had scored. */
async function closeEarlierRuns(caller: GameCaller, mode: string): Promise<void> {
  if (!caller.userId && !caller.sessionId) return;

  const open = await prisma.wordigo_games.findMany({
    where: openGamesOf(caller, mode),
    select: { id: true },
  });

  for (const game of open) {
    await finalizeGame(game.id, 'quit', 0);
  }
}

/** A question waiting to be answered in a resumed run. */
export interface ResumedWord extends ClientWord {
  /** Positions already ruled out by winnow hints */
  winnowed: number[];
  /** The entries for this word were shown before it was answered */
  divulged: boolean;
}

export interface ResumableGame {
  gameId: number;
  mode: string;
  difficulty: string;
  band: number;
  adaptive: boolean;
  strikes: number;
  sessionScore: number;
  streak: number;
  hintsRemaining: number;
  /** Words answered so far */
  wordsCompleted: number;
  correctWords: number;
  /** The words issued and not yet answered, in the order to ask them */
  words: ResumedWord[];
}

/**
 * The caller's open run in a mode, ready to carry on, or null if there is none.
 */
export async function getCurrentGame(caller: GameCaller, mode: string): Promise<ResumableGame | null> {
  if (!caller.userId && !caller.sessionId) return null;

  const game = await prisma.wordigo_games.findFirst({
    where: {
      ...openGamesOf(caller, mode),
      createdAt: { gte: new Date(Date.now() - RESUME_WINDOW_MS) },
    },
    orderBy: { id: 'desc' },
  });

  if (!game) return null;

  // A run nobody has answered a word in was started ahead of the player (the
  // app fetches a game while they are still on the start screen). It is only
  // worth handing over while it is fresh: after that their settings may have
  // changed, so it is left to be closed when the next run starts.
  if (game.wordsCompleted === 0 && game.createdAt.getTime() < Date.now() - UNTOUCHED_RUN_WINDOW_MS) {
    return null;
  }

  const waiting = await prisma.wordigo_history.findMany({
    where: { wordigoGameID: game.id, senseidSelected: null },
    orderBy: { wordigoHistoryID: 'asc' },
  });

  return {
    gameId: game.id,
    mode: game.mode,
    difficulty: game.difficulty,
    band: clampBand(game.band),
    adaptive: game.adaptive,
    strikes: strikesOf(game),
    sessionScore: game.session_score || 0,
    streak: game.current_streak,
    hintsRemaining: game.userID ? Math.max(0, game.hints_remaining || 0) : 0,
    wordsCompleted: game.wordsCompleted,
    correctWords: game.correctWords,
    words: await rebuildClientWords(waiting),
  };
}

/**
 * Turn stored history rows back into the questions the client was sent: the
 * same definitions in the same order, with the hints already used on them.
 */
async function rebuildClientWords(
  rows: Array<IssuedOptions & { wordigoHistoryID: number; band: number | null; hints_used: number; divulged: boolean; wordigoTts: number | null }>
): Promise<ResumedWord[]> {
  if (rows.length === 0) return [];

  const senseIds = new Set<number>();
  for (const row of rows) {
    for (const senseId of storedDisplayOrder(row)) senseIds.add(senseId);
  }

  // Bank questions have everything stored; anything built live is read from the dictionary
  const banked = await getBankOptions(Array.from(senseIds));
  const missing = Array.from(senseIds).filter(senseId => !banked.has(senseId));
  const fromDictionary = missing.length === 0 ? [] : await prisma.senses.findMany({
    where: { senseid: { in: missing } },
    include: { words: true, synsets: true, casedwords: true },
  });
  const dictionary = new Map(fromDictionary.map(sense => [sense.senseid, sense]));

  const definitionOf = (senseId: number): string =>
    banked.get(senseId)?.definition ?? dictionary.get(senseId)?.synsets.definition ?? '';

  const words: ResumedWord[] = [];
  for (const row of rows) {
    const order = storedDisplayOrder(row);
    const bankedWord = banked.get(row.senseid);
    const dictionaryWord = dictionary.get(row.senseid);
    if (!bankedWord && !dictionaryWord) continue; // the sense no longer exists: skip the question

    const word = bankedWord?.word ?? displayWordOfSense(dictionaryWord!);
    const pos = bankedWord?.pos ?? dictionaryWord!.synsets.pos;
    const definition = definitionOf(row.senseid);
    const removed = winnowOrder(row.wordigoHistoryID, storedWrongSenseIds(row)).slice(0, row.hints_used);

    words.push({
      historyId: row.wordigoHistoryID,
      word,
      pos,
      posName: posName(pos),
      pronunciation: bankedWord ? bankedWord.pronunciation : await fetchPronunciationData(word),
      definitions: order.map(definitionOf),
      timer: timerForDefinition(definition),
      band: clampBand(row.band ?? bankedWord?.difficulty_band),
      winnowed: removed.map(senseId => order.indexOf(senseId)).filter(index => index >= 0),
      divulged: row.divulged,
    });
  }

  return words;
}

/**
 * ANSWERS AND HINTS
 */

interface WordRequest {
  gameId: number;
  historyId: number;
}

function isRecordNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

/**
 * Load a game and one of its questions, checking the caller may touch the
 * game. The question is null if it does not exist or belongs to another game.
 */
async function loadGameAndWord(params: WordRequest, caller: GameCaller) {
  const [game, found] = await Promise.all([
    prisma.wordigo_games.findUnique({
      where: { id: params.gameId },
    }),
    prisma.wordigo_history.findUnique({
      where: { wordigoHistoryID: params.historyId },
      include: {
        correctSense: {
          include: {
            wordigo_difficulty_calculated: true,
            words: true  // Include word data to get word length
          }
        }
      }
    }),
  ]);

  if (!game) {
    throw new GameError(404, 'Game not found');
  }

  assertGameAccess(game, caller);

  const record = found && found.wordigoGameID === game.id ? found : null;

  return { game, record };
}

type LoadedGame = Awaited<ReturnType<typeof loadGameAndWord>>['game'];
type LoadedWord = NonNullable<Awaited<ReturnType<typeof loadGameAndWord>>['record']>;

/** Wrong answers so far. Every answered word is either right or a strike. */
function strikesOf(game: { wordsCompleted: number; correctWords: number }): number {
  return Math.min(Math.max(0, game.wordsCompleted - game.correctWords), MAX_STRIKES);
}

interface SubmitWordAnswerParams extends WordRequest {
  /** Position (0-3) of the definition the player picked, in display order */
  selectedIndex: number;
}

interface SubmitWordAnswerResult {
  correct: boolean;
  /** Position of the right definition - only revealed now that the word is answered */
  correctIndex: number;
  /** Position of the answer on record: the first one received for this word */
  selectedIndex: number;
  strikes: number;
  gameOver: boolean;
  reason?: 'strikes' | 'timeout';
  pointsEarned: number;       // Points earned for this word
  hintsRemaining: number;     // Updated hint count after this answer
  sessionScore: number;       // Running total score for the game
  streak: number;             // Right answers in a row, after this one
  band: number;               // The band the game is drawing words from now
  bandChanged: boolean;       // Adaptive difficulty moved with this answer
  gameResults?: CompleteGameResult; // Present when this answer ended the game
}

/**
 * Submit answer for a single word.
 *
 * Whether the answer is right is decided here, from the history row created
 * when the word was issued - never from anything the client claims. The same
 * row holds the hints used on the word (see winnowWord, divulgeWord) and the
 * band it is scored at.
 *
 * The first answer received for a word is the one that counts. Sending
 * another gets that first answer's result back, so a client whose connection
 * dropped mid-request can simply ask again.
 */
export async function submitWordAnswer(
  params: SubmitWordAnswerParams,
  caller: GameCaller
): Promise<SubmitWordAnswerResult> {
  const { gameId, historyId, selectedIndex } = params;

  const loaded = await loadGameAndWord(params, caller);
  const { record } = loaded;
  let game = loaded.game;

  if (record && record.senseidSelected !== null) {
    return replayAnswer(game, record);
  }

  if (game.gameStatus !== 'in_progress') {
    throw new GameError(409, 'This game is already finished');
  }

  if (!record) {
    throw new GameError(404, 'That word is not part of this game');
  }

  // The answer must be one of the four options that were offered
  const order = storedDisplayOrder(record);

  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= order.length) {
    throw new GameError(400, 'That definition was not one of the options');
  }

  const selectedSenseId = order[selectedIndex];

  // Record the selection, but only if the word has not been answered yet.
  // Doing this as one conditional update means a repeated or simultaneous
  // submit cannot score the same word twice.
  const claimed = await prisma.wordigo_history.updateMany({
    where: {
      wordigoHistoryID: historyId,
      wordigoGameID: gameId,
      senseidSelected: null,
    },
    data: { senseidSelected: selectedSenseId, answeredAt: new Date() },
  });

  if (claimed.count === 0) {
    throw new GameError(409, 'That word has already been answered');
  }

  const isCorrect = selectedSenseId === record.senseid;
  const wordBand = record.band ?? record.correctSense?.wordigo_difficulty_calculated?.difficulty_band;

  // Work out what the answer does to the game and store it, but only if the
  // game is still as it was read. If another answer got in first (or the
  // player quit), read it again and recompute, so strikes, streak and score
  // are never built on a stale copy.
  let outcome: AnswerOutcome;
  for (let attempt = 1; ; attempt++) {
    outcome = applyAnswer(
      {
        strikes: strikesOf(game),
        hintsRemaining: game.hints_remaining || 0,
        isGuest: !game.userID,
        streak: game.current_streak,
        bestStreak: game.best_streak,
        sessionScore: game.session_score || 0,
        band: game.band ?? wordBand ?? DEFAULT_BAND,
        adaptive: game.adaptive,
        windowAnswers: game.window_answers,
        windowCorrect: game.window_correct,
      },
      {
        correct: isCorrect,
        divulged: record.divulged,
        hintsUsed: record.hints_used,
        wordBand,
      }
    );

    const stored = await prisma.wordigo_games.updateMany({
      where: { id: gameId, gameStatus: 'in_progress', wordsCompleted: game.wordsCompleted },
      data: {
        wordsCompleted: { increment: 1 },
        correctWords: { increment: isCorrect ? 1 : 0 },
        session_score: outcome.sessionScore,
        hints_remaining: outcome.hintsRemaining,
        current_streak: outcome.streak,
        best_streak: outcome.bestStreak,
        band: outcome.band,
        window_answers: outcome.windowAnswers,
        window_correct: outcome.windowCorrect,
      },
    });

    if (stored.count === 1) break;

    const current = await prisma.wordigo_games.findUnique({ where: { id: gameId } });

    if (!current || current.gameStatus !== 'in_progress' || attempt >= MAX_ANSWER_ATTEMPTS) {
      // The game was finished in the meantime (the player quit): this answer
      // does not count, and the word goes back to unanswered
      await prisma.wordigo_history.deleteMany({
        where: { wordigoHistoryID: historyId, wordigoResult: null },
      });
      throw new GameError(409, 'This game is already finished');
    }

    game = current;
  }

  await Promise.all([
    // The result and score for this word
    prisma.wordigo_history.update({
      where: { wordigoHistoryID: historyId },
      data: {
        wordigoResult: outcome.result,
        points_earned: outcome.points,
      },
    }),
    // A logged-in player's next adaptive game starts where this one has got to.
    // Never fails the request.
    outcome.bandChanged && game.userID
      ? saveAdaptiveBand(game.userID, outcome.band)
          .catch(error => console.error('Error saving adaptive difficulty:', error))
      : Promise.resolve(),
  ]);

  // The server finishes the game itself on the last strike, so the score is
  // banked even if the client never asks for the results.
  let gameResults: CompleteGameResult | undefined;

  if (outcome.struckOut) {
    await finalizeGame(gameId, 'strikes', 0);
    gameResults = await buildGameResults(gameId);
  }

  return {
    correct: isCorrect,
    correctIndex: order.indexOf(record.senseid),
    selectedIndex,
    strikes: outcome.strikes,
    gameOver: outcome.struckOut,
    reason: outcome.struckOut ? 'strikes' : undefined,
    pointsEarned: outcome.points,
    hintsRemaining: outcome.hintsRemaining,
    sessionScore: outcome.sessionScore,
    streak: outcome.streak,
    band: outcome.band,
    bandChanged: outcome.bandChanged,
    gameResults,
  };
}

/**
 * The result of a word that was already answered, as it stands now.
 */
async function replayAnswer(game: LoadedGame, record: LoadedWord): Promise<SubmitWordAnswerResult> {
  if (record.wordigoResult === null || record.senseidSelected === null) {
    // Another request is still recording this word's answer
    throw new GameError(409, 'That word has already been answered');
  }

  const finished = game.gameStatus !== 'in_progress';
  const strikes = strikesOf(game);
  const gameResults = finished ? await buildGameResults(game.id) : undefined;

  const order = storedDisplayOrder(record);

  return {
    correct: record.wordigoResult === CORRECT_RESULT,
    correctIndex: order.indexOf(record.senseid),
    selectedIndex: order.indexOf(record.senseidSelected),
    strikes,
    gameOver: finished,
    reason: finished && strikes >= MAX_STRIKES ? 'strikes' : undefined,
    pointsEarned: record.points_earned,
    hintsRemaining: game.userID ? Math.max(0, game.hints_remaining || 0) : 0,
    sessionScore: game.session_score || 0,
    streak: game.current_streak,
    band: clampBand(game.band ?? record.band),
    bandChanged: false,
    gameResults,
  };
}

interface WinnowResult {
  /** Position of the wrong definition that was removed */
  removedIndex: number;
  hintsRemaining: number;
}

/**
 * Spend a hint: rule out one wrong definition for a word.
 *
 * The server chooses which one, because the browser does not know which
 * definitions are wrong. The hint comes off the game's count here, and is
 * recorded on the word so it lowers that word's points when it is answered.
 */
export async function winnowWord(params: WordRequest, caller: GameCaller): Promise<WinnowResult> {
  const { game, record } = await loadGameAndWord(params, caller);

  if (game.gameStatus !== 'in_progress') {
    throw new GameError(409, 'This game is already finished');
  }

  if (!record) {
    throw new GameError(404, 'That word is not part of this game');
  }

  if (record.senseidSelected !== null) {
    throw new GameError(409, 'That word has already been answered');
  }

  // Take the hint from the game, if it has one. Guests never do.
  let hintsRemaining: number;
  try {
    const updated = await prisma.wordigo_games.update({
      where: {
        id: game.id,
        gameStatus: 'in_progress',
        userID: { not: null },
        hints_remaining: { gte: 1 },
      },
      data: { hints_remaining: { decrement: 1 } },
      select: { hints_remaining: true },
    });
    hintsRemaining = updated.hints_remaining;
  } catch (error) {
    if (isRecordNotFound(error)) {
      throw new GameError(409, 'No hints left');
    }
    throw error;
  }

  // Record it on the word - unless it was answered in the meantime, or every
  // wrong definition is already gone
  const wrongSenseIds = storedWrongSenseIds(record);
  let hintsUsed: number;
  try {
    const updated = await prisma.wordigo_history.update({
      where: {
        wordigoHistoryID: record.wordigoHistoryID,
        senseidSelected: null,
        hints_used: { lt: wrongSenseIds.length },
      },
      data: { hints_used: { increment: 1 } },
      select: { hints_used: true },
    });
    hintsUsed = updated.hints_used;
  } catch (error) {
    // The hint was not used after all: give it back
    await prisma.wordigo_games.update({
      where: { id: game.id },
      data: { hints_remaining: { increment: 1 } },
    });

    if (isRecordNotFound(error)) {
      throw new GameError(409, 'There is nothing left to remove from this word');
    }
    throw error;
  }

  const removedSenseId = winnowOrder(record.wordigoHistoryID, wrongSenseIds)[hintsUsed - 1];

  return {
    removedIndex: storedDisplayOrder(record).indexOf(removedSenseId),
    hintsRemaining,
  };
}

interface DivulgeResult {
  /** The dictionary entry behind each definition, in display order */
  options: OptionDetail[];
}

/**
 * Show which word each of a question's definitions really belongs to.
 *
 * Before the word is answered this gives the answer away, so the word is
 * marked as divulged first and will score nothing. Once it has been answered
 * there is nothing left to give away and looking is free.
 */
export async function divulgeWord(params: WordRequest, caller: GameCaller): Promise<DivulgeResult> {
  const { game, record } = await loadGameAndWord(params, caller);

  if (!record) {
    throw new GameError(404, 'That word is not part of this game');
  }

  if (record.senseidSelected === null) {
    if (game.gameStatus !== 'in_progress') {
      throw new GameError(409, 'This game is already finished');
    }

    await prisma.wordigo_history.updateMany({
      where: { wordigoHistoryID: record.wordigoHistoryID, senseidSelected: null },
      data: { divulged: true },
    });
  }

  return {
    options: await loadOptionDetails(record.senseid, storedDisplayOrder(record)),
  };
}

export type CompleteReason = 'completed' | 'timeout' | 'strikes' | 'quit';

interface CompleteGameParams {
  gameId: number;
  timeRemaining: number;
  reason?: CompleteReason;
}

interface CompleteGameResult {
  finalScore: number;
  sessionScore: number;          // Same as finalScore
  correctWords: number;
  wordsCompleted: number;        // Words the player actually answered
  totalWords: number;            // Words issued for the game (answered or not)
  strikes: number;
  reason: CompleteReason;
  bestStreak: number;            // Longest run of right answers in the game
  missedWords: MissedWord[];     // What the player got wrong, in the order they met it
  totalPointsAllTime?: number;   // Only for logged-in users
}

/** A word the player got wrong, with what it means and what they took it for. */
interface MissedWord {
  word: string;
  posName?: string;
  definition: string;
  /** The definition the player picked instead, and the word it really belongs to */
  chosenDefinition?: string;
  chosenWord?: string;
}

/**
 * Close a game and bank its score. Safe to call more than once: only the call
 * that actually closes the game adds the score to the player's all-time total.
 */
async function finalizeGame(
  gameId: number,
  reason: CompleteReason,
  timeRemaining: number
): Promise<void> {
  const failed = reason === 'timeout' || reason === 'strikes';

  // Close the game. Once this succeeds no further answers are accepted, so
  // the score read below is final.
  const closed = await prisma.wordigo_games.updateMany({
    where: { id: gameId, gameStatus: 'in_progress' },
    data: {
      gameStatus: failed ? 'failed' : 'completed',
      failReason: reason === 'completed' ? null : reason,
      timeRemaining: Math.max(0, Math.floor(Number(timeRemaining) || 0)),
      completedAt: new Date(),
    },
  });

  if (closed.count === 0) {
    return; // Already closed by an earlier call - nothing more to bank
  }

  const game = await prisma.wordigo_games.findUnique({ where: { id: gameId } });
  if (!game) return;

  const finalScore = game.session_score || 0;

  await prisma.wordigo_games.update({
    where: { id: gameId },
    data: {
      finalScore,
      // A game nobody answered a word in is not worth showing in history
      ...(game.wordsCompleted === 0 && { gameStatus: 'abandoned' }),
    },
  });

  // Update all-time score for logged-in users
  if (game.userID && finalScore > 0) {
    await prisma.users.update({
      where: { id: game.userID },
      data: {
        total_points_all_time: {
          increment: finalScore,
        },
      },
    });
  }

  // Drop the questions that were issued but never answered
  await prisma.wordigo_history.deleteMany({
    where: {
      wordigoGameID: gameId,
      senseidSelected: null,
    },
  });
}

/**
 * Read a game's results from the database
 */
async function buildGameResults(gameId: number): Promise<CompleteGameResult> {
  const game = await prisma.wordigo_games.findUnique({
    where: { id: gameId },
  });

  if (!game) {
    throw new GameError(404, 'Game not found');
  }

  const finalScore = game.finalScore ?? game.session_score ?? 0;

  const [user, missed] = await Promise.all([
    game.userID
      ? prisma.users.findUnique({
          where: { id: game.userID },
          select: { total_points_all_time: true },
        })
      : Promise.resolve(null),
    // The words answered wrong, with the definition that was picked instead
    prisma.wordigo_history.findMany({
      where: {
        wordigoGameID: gameId,
        senseidSelected: { not: null },
        wordigoResult: { not: CORRECT_RESULT, gte: 1 },
      },
      orderBy: { wordigoHistoryID: 'asc' },
      include: {
        correctSense: { include: { words: true, synsets: true, casedwords: true } },
        selectedSense: { include: { words: true, synsets: true, casedwords: true } },
      },
    }),
  ]);

  return {
    finalScore,
    sessionScore: finalScore,
    correctWords: game.correctWords,
    wordsCompleted: game.wordsCompleted,
    totalWords: game.totalWords,
    strikes: strikesOf(game),
    reason: (game.failReason as CompleteReason) || 'completed',
    bestStreak: game.best_streak,
    missedWords: missed.map(row => ({
      word: displayWordOfSense(row.correctSense),
      posName: posName(row.correctSense.synsets.pos),
      definition: row.correctSense.synsets.definition,
      chosenDefinition: row.selectedSense?.synsets.definition,
      chosenWord: row.selectedSense ? displayWordOfSense(row.selectedSense) : undefined,
    })),
    totalPointsAllTime: game.userID ? user?.total_points_all_time || 0 : undefined,
  };
}


/**
 * Complete a game and return its results.
 *
 * Used when the player ends a run themselves (quit, timeout, last word). A
 * game that ended on strikes was already closed when the last answer was
 * submitted; calling this again just returns the same results.
 */
export async function completeGame(
  params: CompleteGameParams,
  caller: GameCaller
): Promise<CompleteGameResult> {
  const { gameId, timeRemaining, reason = 'completed' } = params;

  const game = await prisma.wordigo_games.findUnique({
    where: { id: gameId },
  });

  if (!game) {
    throw new GameError(404, 'Game not found');
  }

  assertGameAccess(game, caller);

  await finalizeGame(gameId, reason, timeRemaining);

  return buildGameResults(gameId);
}

/**
 * Get all difficulty presets
 */
export async function getDifficultyPresets() {
  return await prisma.game_difficulty_presets.findMany({
    where: { isActive: true },
    orderBy: { wordCount: 'asc' },
  });
}

interface FetchNextBatchParams {
  gameId: number;
  batchSize?: number;
}

interface FetchNextBatchResult {
  words: ClientWord[];
  totalFetched: number;
}

/**
 * Fetch next batch of words for an ongoing game (for endless mode)
 * Ensures no duplicate words within the same game session
 */
export async function fetchNextBatch(
  params: FetchNextBatchParams,
  caller: GameCaller
): Promise<FetchNextBatchResult> {
  const { gameId } = params;
  const batchSize = Math.min(Math.max(1, Math.floor(Number(params.batchSize) || MAX_BATCH_SIZE)), MAX_BATCH_SIZE);

  // Get game details
  const game = await prisma.wordigo_games.findUnique({
    where: { id: gameId },
  });

  if (!game) {
    throw new GameError(404, 'Game not found');
  }

  assertGameAccess(game, caller);

  if (game.gameStatus !== 'in_progress') {
    throw new GameError(409, 'This game is already finished');
  }

  // Get all sense IDs already issued in this game to avoid duplicates
  const usedHistory = await prisma.wordigo_history.findMany({
    where: { wordigoGameID: gameId },
    select: { senseid: true },
  });

  // The game's own band: fixed for a chosen difficulty, wherever the player
  // has got to for an adaptive one. Games started before bands were kept on
  // the game fall back to their preset.
  let band = game.band;
  if (band === null) {
    const preset = await prisma.game_difficulty_presets.findUnique({
      where: { name: game.difficulty },
    });
    band = preset?.difficultyBand ?? DEFAULT_BAND;
  }

  const words = await generateWords(
    batchSize,
    {
      userId: game.userID,
      deviceSelection: game.selection as unknown as ResolvedWordSelection | null,
    },
    clampBand(band),
    usedHistory.map(h => h.senseid)
  );

  const issuedWords = await issueWords(game, words);

  // Update game's total words count
  await prisma.wordigo_games.update({
    where: { id: gameId },
    data: {
      totalWords: { increment: issuedWords.length },
    },
  });

  return {
    words: issuedWords,
    totalFetched: issuedWords.length,
  };
}

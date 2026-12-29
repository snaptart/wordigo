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
import { GameWord, getRandomWord } from './wordService';
import { resolveWordSelection, getRandomWordForSelection, WORD_LENGTH_THRESHOLDS } from './wordSelectionService';
import { getBankQuestions, ServedQuestion } from './questionBankService';
import { updateAdaptiveDifficulty, getUserPreferences } from './userPreferencesService';
import { ScoringService } from './scoringService';
import { loadOptionDetails, OptionDetail } from './optionDetailService';
import { displayOrder, winnowOrder } from '../utils/optionOrder';
import type { PronunciationData } from '../utils/pronunciationBuilder';

const MAX_STRIKES = 3;
const MAX_HINTS = 3;
const MAX_BATCH_SIZE = 20;
const CORRECT_RESULT = 4; // wordigo_result: 4 = correct, 1-3 = the strike number
const WORD_BUILD_CONCURRENCY = 10;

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
 * Get detailed game history with individual games and word-level data
 * Optimized for game history page display
 */
export async function getDetailedGameHistory(
  userId: number,
  page: number = 1,
  limit: number = 20
) {
  const skip = (page - 1) * limit;

  // Only finished games that were actually played
  const where = { userID: userId, gameStatus: { in: ['completed', 'failed'] } };

  // Get games with pagination
  const games = await prisma.wordigo_games.findMany({
    where,
    skip,
    take: limit,
    orderBy: { createdAt: 'desc' },
  });

  // Get total count for pagination
  const totalGames = await prisma.wordigo_games.count({ where });

  // For each game, get all word history entries with full details
  const gamesWithHistory = await Promise.all(
    games.map(async (game) => {
      const wordHistory = await prisma.wordigo_history.findMany({
        where: { wordigoGameID: game.id, senseidSelected: { not: null } },
        orderBy: { defOrder: 'asc' },
        include: {
          correctSense: {
            include: {
              words: true,
              synsets: true,
              wordigo_difficulty_calculated: {
                select: {
                  difficulty_band: true,
                  overall_difficulty_score: true,
                }
              }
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

      // For each word history, get the wrong definitions based on wrongSenseIds
      const wordsWithDetails = await Promise.all(
        wordHistory.map(async (word) => {
          const wrongSenseIds = word.wrongSenseIds as number[] || [];

          // Fetch all wrong senses with their words and definitions
          const wrongSenses = await prisma.senses.findMany({
            where: {
              senseid: { in: wrongSenseIds }
            },
            include: {
              words: true,
              synsets: true,
              wordigo_difficulty_calculated: {
                select: {
                  difficulty_band: true,
                  overall_difficulty_score: true,
                }
              }
            }
          });

          // Determine selection strategy based on what data is available
          let selectionStrategy = 'unknown';
          if (word.correctSense?.wordigo_difficulty_calculated) {
            const correctBand = word.correctSense.wordigo_difficulty_calculated.difficulty_band;
            const wrongBands = wrongSenses
              .map(s => s.wordigo_difficulty_calculated?.difficulty_band)
              .filter(b => b !== null && b !== undefined);

            if (wrongBands.length > 0) {
              const avgWrongBand = wrongBands.reduce((sum, b) => sum + (b || 0), 0) / wrongBands.length;
              if (Math.abs((correctBand || 0) - avgWrongBand) <= 1) {
                selectionStrategy = 'difficulty_matched';
              } else {
                selectionStrategy = 'random';
              }
            }
          }

          return {
            historyId: word.wordigoHistoryID,
            defOrder: word.defOrder,
            correctWord: {
              senseid: word.correctSense.senseid,
              word: word.correctSense.words.lemma,
              definition: word.correctSense.synsets.definition,
              difficultyBand: word.correctSense.wordigo_difficulty_calculated?.difficulty_band,
              difficultyScore: word.correctSense.wordigo_difficulty_calculated?.overall_difficulty_score,
            },
            wrongDefinitions: wrongSenses.map(sense => ({
              senseid: sense.senseid,
              word: sense.words.lemma,
              definition: sense.synsets.definition,
              difficultyBand: sense.wordigo_difficulty_calculated?.difficulty_band,
              difficultyScore: sense.wordigo_difficulty_calculated?.overall_difficulty_score,
            })),
            userSelection: word.senseidSelected ? {
              senseid: word.senseidSelected,
              word: word.selectedSense?.words.lemma || 'Unknown',
              definition: word.selectedSense?.synsets.definition || 'Unknown',
            } : null,
            isCorrect: word.wordigoResult === CORRECT_RESULT,
            selectionStrategy,
            timeToAnswer: word.wordigoTas,
            createdAt: word.createTs,
          };
        })
      );

      // Calculate accuracy for this game
      const correctCount = wordsWithDetails.filter(w => w.isCorrect).length;
      const totalAttempts = wordsWithDetails.length;
      const accuracy = totalAttempts > 0 ? (correctCount / totalAttempts) * 100 : 0;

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
        createdAt: game.createdAt,
        completedAt: game.completedAt,
        accuracy: Math.round(accuracy * 10) / 10,
        words: wordsWithDetails,
      };
    })
  );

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

const DEFAULT_BAND = 3; // medium

/**
 * Get `count` questions for a player, skipping any sense in `excludeSenseIds`.
 *
 * Questions come from the question bank when it has them: one query, already
 * curated. Anything the bank cannot supply (it has not been generated yet, or
 * the player's filters leave too few) is built live from the dictionary.
 */
async function generateWords(
  count: number,
  userId: number | null,
  presetBand: number | null,
  excludeSenseIds: Iterable<number> = [],
  extraCollections: string[] = []
): Promise<PlayableWord[]> {
  // Logged-in players get their saved preferences; resolve them once for the whole batch
  const selection = userId ? await resolveWordSelection({ userId }) : null;

  const words: PlayableWord[] = [];
  const used = new Set<number>(excludeSenseIds);

  const banked = await getBankQuestions({
    band: selection?.difficultyBand ?? presetBand ?? DEFAULT_BAND,
    count,
    excludeSenseIds: Array.from(used),
    // Names of people and places, only if the player asked for them. They
    // exist only in the bank; live generation is always ordinary vocabulary.
    extraCollections,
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
    selection ? getRandomWordForSelection(selection) : getRandomWord(presetBand || undefined);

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
  userId?: number;
  sessionId: string;
  timerEnabled?: boolean;
  /** Optional question collections the player switched on ('people', 'places') */
  extraCollections?: string[];
}

interface StartGameResult {
  gameId: number;
  difficulty: string;
  totalWords: number;
  timeLimit: number;
  timerEnabled: boolean;
  hintsRemaining: number;
  words: ClientWord[];
}

/**
 * Start a new game with preloaded words
 */
export async function startGame(params: StartGameParams): Promise<StartGameResult> {
  // Get difficulty preset
  const preset = await prisma.game_difficulty_presets.findUnique({
    where: { name: params.difficulty },
  });

  if (!preset) {
    throw new GameError(400, `Invalid difficulty: ${params.difficulty}`);
  }

  // Default to timer enabled if not specified
  const timerEnabled = params.timerEnabled !== undefined ? params.timerEnabled : true;

  // The user id comes from a verified token, but the account may have been deleted since
  let userId: number | null = params.userId ?? null;
  if (userId) {
    const userExists = await prisma.users.findUnique({
      where: { id: userId },
      select: { id: true }
    });

    if (!userExists) {
      console.warn(`User ID ${userId} not found, creating game without user association`);
      userId = null;
    }
  }

  // Create the game record and build its questions at the same time
  const [game, words] = await Promise.all([
    prisma.wordigo_games.create({
      data: {
        userID: userId,
        phpSessionID: params.sessionId,
        difficulty: params.difficulty,
        totalWords: preset.wordCount,
        timeLimit: preset.timeLimit,
        timerEnabled,
        wordsCompleted: 0,
        correctWords: 0,
        gameStatus: 'in_progress',
        // Hints are for logged-in players; guests play without them
        hints_remaining: userId ? MAX_HINTS : 0,
      },
    }),
    // Don't let a word failure reject before the game row exists; handle it below
    generateWords(preset.wordCount, userId, preset.difficultyBand, [], params.extraCollections).catch((error: unknown) => error as Error),
  ]);

  if (words instanceof Error) {
    await prisma.wordigo_games.update({
      where: { id: game.id },
      data: { gameStatus: 'abandoned', completedAt: new Date() },
    });
    throw words;
  }

  const issuedWords = await issueWords(game, words);

  if (issuedWords.length !== preset.wordCount) {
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
    words: issuedWords,
  };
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

/** Wrong answers recorded so far for a game. */
function countStrikes(gameId: number): Promise<number> {
  return prisma.wordigo_history.count({
    where: {
      wordigoGameID: gameId,
      wordigoResult: {
        not: CORRECT_RESULT,
        gte: 1,
      },
    },
  });
}

/** The difficulty level a logged-in player's points are scaled by. */
async function scoringDifficulty(userId: number): Promise<number> {
  try {
    return ScoringService.getDifficultyLevel(await getUserPreferences(userId));
  } catch (error) {
    console.error('Error fetching user preferences for scoring:', error);
    return 3; // medium
  }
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
  gameResults?: CompleteGameResult; // Present when this answer ended the game
}

/**
 * Submit answer for a single word.
 *
 * Whether the answer is right is decided here, from the history row created
 * when the word was issued - never from anything the client claims. The same
 * row holds the hints used on the word (see winnowWord, divulgeWord).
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

  const { game, record } = await loadGameAndWord(params, caller);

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
    data: { senseidSelected: selectedSenseId },
  });

  if (claimed.count === 0) {
    throw new GameError(409, 'That word has already been answered');
  }

  const isCorrect = selectedSenseId === record.senseid;
  const isGuest = !game.userID;

  // The player is waiting on this reply to see whether they were right, so
  // independent lookups run side by side
  const [currentStrikes, difficulty] = await Promise.all([
    countStrikes(gameId),
    isCorrect && !isGuest ? scoringDifficulty(game.userID!) : Promise.resolve(3),
  ]);

  const newStrikes = isCorrect ? currentStrikes : Math.min(currentStrikes + 1, MAX_STRIKES);
  const wordigoResult = isCorrect ? CORRECT_RESULT : newStrikes;

  // Hints were taken from the game as they were used. A correct answer earns
  // one back, up to the cap. Guests have none.
  let newHintsRemaining = isGuest ? 0 : Math.max(0, game.hints_remaining || 0);
  if (isCorrect && !isGuest) {
    newHintsRemaining = Math.min(newHintsRemaining + 1, MAX_HINTS);
  }

  // Calculate points for this word (only if correct)
  let pointsEarned = 0;
  if (isCorrect) {
    const wordText = record.correctSense?.words?.lemma || '';

    pointsEarned = ScoringService.calculateWordScore({
      hintsUsed: record.hints_used,
      difficulty,
      wordLength: ScoringService.getWordLengthCategory(wordText.length),
      divulged: record.divulged,
      isGuest,
    });
  }

  const currentBand = record.correctSense?.wordigo_difficulty_calculated?.difficulty_band;

  const [, gameUpdate] = await Promise.all([
    // The result and score for this word
    prisma.wordigo_history.update({
      where: { wordigoHistoryID: historyId },
      data: {
        wordigoResult,
        points_earned: pointsEarned,
      },
    }),
    // Game stats, but only while the game is still open. If it was finished
    // in the meantime (the player quit), this answer does not count.
    prisma.wordigo_games.updateMany({
      where: { id: gameId, gameStatus: 'in_progress' },
      data: {
        wordsCompleted: { increment: 1 },
        correctWords: { increment: isCorrect ? 1 : 0 },
        session_score: { increment: pointsEarned },
        hints_remaining: newHintsRemaining,
      },
    }),
    // Adaptive difficulty, for logged-in players. Never fails the request.
    game.userID && currentBand
      ? updateAdaptiveDifficulty(game.userID, isCorrect, record.wordigoTts || 30, currentBand)
          .catch(error => console.error('Error updating adaptive difficulty:', error))
      : Promise.resolve(),
  ]);

  if (gameUpdate.count === 0) {
    throw new GameError(409, 'This game is already finished');
  }

  const newSessionScore = (game.session_score || 0) + pointsEarned;

  // Check if game is over due to strikes. The server finishes the game itself
  // so the score is banked even if the client never asks for the results.
  const gameOver = newStrikes >= MAX_STRIKES;
  let gameResults: CompleteGameResult | undefined;

  if (gameOver) {
    await finalizeGame(gameId, 'strikes', 0);
    gameResults = await buildGameResults(gameId);
  }

  return {
    correct: isCorrect,
    correctIndex: order.indexOf(record.senseid),
    selectedIndex,
    strikes: newStrikes,
    gameOver,
    reason: gameOver ? 'strikes' : undefined,
    pointsEarned,
    hintsRemaining: newHintsRemaining,
    sessionScore: newSessionScore,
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

  const [strikes, gameResults] = await Promise.all([
    countStrikes(game.id),
    finished ? buildGameResults(game.id) : Promise.resolve(undefined),
  ]);

  const order = storedDisplayOrder(record);

  return {
    correct: record.wordigoResult === CORRECT_RESULT,
    correctIndex: order.indexOf(record.senseid),
    selectedIndex: order.indexOf(record.senseidSelected),
    strikes: Math.min(strikes, MAX_STRIKES),
    gameOver: finished,
    reason: finished && strikes >= MAX_STRIKES ? 'strikes' : undefined,
    pointsEarned: record.points_earned,
    hintsRemaining: game.userID ? Math.max(0, game.hints_remaining || 0) : 0,
    sessionScore: game.session_score || 0,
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
  totalPointsAllTime?: number;   // Only for logged-in users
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

  let totalPointsAllTime: number | undefined = undefined;
  if (game.userID) {
    const user = await prisma.users.findUnique({
      where: { id: game.userID },
      select: { total_points_all_time: true },
    });

    totalPointsAllTime = user?.total_points_all_time || 0;
  }

  return {
    finalScore,
    sessionScore: finalScore,
    correctWords: game.correctWords,
    wordsCompleted: game.wordsCompleted,
    totalWords: game.totalWords,
    strikes: Math.min(game.wordsCompleted - game.correctWords, MAX_STRIKES),
    reason: (game.failReason as CompleteReason) || 'completed',
    totalPointsAllTime,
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
  /** Optional question collections the player switched on ('people', 'places') */
  extraCollections?: string[];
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

  // Get difficulty preset to maintain consistency
  const preset = await prisma.game_difficulty_presets.findUnique({
    where: { name: game.difficulty },
  });

  if (!preset) {
    throw new GameError(400, `Invalid difficulty: ${game.difficulty}`);
  }

  const words = await generateWords(
    batchSize,
    game.userID,
    preset.difficultyBand,
    usedHistory.map(h => h.senseid),
    params.extraCollections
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

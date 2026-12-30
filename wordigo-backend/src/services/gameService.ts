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
import { getBankQuestions, getBankOptions, serveFixedQuestions, ServedQuestion } from './questionBankService';
import { getOrCreateChallenge, recordCompletion, dailyResultOf } from './dailyService';
import { timerForDefinition } from '../questionBank/generator';
import { saveAdaptiveBand, getUserPreferences } from './userPreferencesService';
import { loadOptionDetails, OptionDetail } from './optionDetailService';
import { displayOrder, winnowOrder } from '../utils/optionOrder';
import type { PronunciationData } from '../utils/pronunciationBuilder';
import { applyAnswer, AnswerOutcome, MAX_STRIKES, MAX_HINTS, CORRECT_RESULT } from '../game/rules';
import { clampBand, DEFAULT_BAND } from '../game/scoring';
import {
  SPRINT_DURATIONS,
  DEFAULT_SPRINT_DURATION,
  DAILY_DURATION,
  ANSWER_GRACE_MS,
  isSprintDuration,
  deadlineFor,
  isTimeUp,
  secondsLeft,
} from '../game/clock';
import { utcDateKey, dateFromKey } from '../game/daily';
import { planQuestionMix, interleave } from '../game/mix';
import { PLACEMENT_BANDS, placementBand } from '../game/placement';
import { answerSequence } from './dailyService';
import { findPack, MIN_PACK_WORDS, PACK_RUN_LENGTH } from '../packs';
import { getPackWords, packResult, PackResult } from './packService';
import { getLexicon, getWordStatuses } from './lexiconService';
import { choosePackRun, statusesFromDevice } from '../game/packRun';
import { requireAccess, spendHintCredit, refundHintCredit } from './planService';
import { getFeatures } from '../config/features';
import {
  QUESTION_TYPE_DEFINITION,
  QUESTION_TYPE_WORD,
  QUESTION_TYPE_ANTONYM,
  QUESTION_TYPE_NOT_MEANING,
} from '../questionBank/questionTypes';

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
    if (row.promptSenseId !== null) senseIds.add(row.promptSenseId);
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
          // The kind of question, and the word it was about when that is not
          // the right answer itself (pick its opposite, pick what is not a meaning)
          questionType: row.questionType,
          subject: row.promptSenseId !== null ? describe(row.promptSenseId) : undefined,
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
      mode: game.mode,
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
 * A question as the browser receives it. Nothing in it says which option is
 * the right one: no sense ids, no words for the other definitions, no "this
 * one was chosen as a wrong answer because..." labels.
 */
export interface ClientWord {
  historyId: number;
  /**
   * The kind of question (see questionBank/questionTypes.ts):
   *   definition   `word` and four definitions: pick the word's
   *   word         `prompt` (a definition) and four words: pick the word it defines
   *   not_meaning  `word` and four definitions: pick the one that is not a meaning of it
   *   antonym      `word` and four words: pick its opposite
   */
  type: string;
  /** The word the question is about. Empty for 'word', where the word is the answer. */
  word: string;
  /** For 'word': the definition to find the word for */
  prompt?: string;
  pos?: string;
  posName?: string;
  pronunciation?: PronunciationData;
  /** The four options, in the order to show them: definitions, or words for 'word' and 'antonym' */
  definitions: string[];
  /** Suggested seconds to answer */
  timer: number;
  /** The word's difficulty band (1-5): what a right answer is scored at */
  band: number;
  /**
   * A risk word: a harder word offered for `multiplier` times the points. Until
   * it is taken (POST /game/risk) nothing of the question is sent: no word,
   * no options. Passing on it removes it at no cost.
   */
  risk?: { multiplier: number; taken: boolean };
}

/** A risk word is worth this many times its points. */
const RISK_MULTIPLIER = 3;

/** How likely a batch of an endless run is to hold a risk word. */
const RISK_CHANCE = 0.5;

/** A risk word never comes before this many ordinary words in its batch. */
const RISK_NOT_BEFORE = 3;

const RISK_OFFERED = 'offered';
const RISK_TAKEN = 'taken';

/** A risk word as the browser first gets it: the offer, and nothing of the question. */
function riskOffer(historyId: number, band: number, multiplier: number): ClientWord {
  return { historyId, type: QUESTION_TYPE_DEFINITION, word: '', definitions: [], timer: 0, band, risk: { multiplier, taken: false } };
}

/** The games whose words are all issued at the start: no more are fetched, and the last one ends the game. */
function hasFixedWords(mode: string): boolean {
  return mode === 'daily' || mode === 'placement' || mode === 'pack' || mode === 'review';
}

/**
 * Practice: placement (finding a level) and review (going back over missed
 * words). Neither has strikes, and neither adds to the all-time total.
 */
function isPractice(mode: string): boolean {
  return mode === 'placement' || mode === 'review';
}

/** The games with no hints, and none earned: the daily challenge (the same terms for everyone) and practice. */
function hasNoHints(mode: string): boolean {
  return mode === 'daily' || isPractice(mode);
}

/** Words asked in one review. */
const REVIEW_RUN_LENGTH = 10;

/** The band a question is scored at: its own, whichever way it was made. */
function bandOf(word: PlayableWord): number {
  return clampBand('band' in word ? word.band : word.correctWord.difficulty_band);
}

/** The kind of question. Questions built live from the dictionary are always the classic kind. */
function typeOf(word: PlayableWord): string {
  return 'questionType' in word ? word.questionType : QUESTION_TYPE_DEFINITION;
}

/** The sense of the word a question is about, which is not always the right pick's. */
function subjectSenseId(word: PlayableWord): number {
  return 'subject' in word && word.subject ? word.subject.senseid : word.correctWord.senseid;
}

/** Do the options of this kind of question show words (rather than definitions)? */
function optionsAreWords(questionType: string): boolean {
  return questionType === QUESTION_TYPE_WORD || questionType === QUESTION_TYPE_ANTONYM;
}

/** What is known about one option: enough to show it as a word or as a definition. */
interface OptionFacts {
  word: string;
  definition: string;
  pos?: string;
  posName?: string;
  pronunciation?: PronunciationData;
}

/**
 * Lay a question out for the browser, by its kind. `order` is the senses
 * behind the four options in display order; `subjectId` the sense of the
 * word the question is about.
 */
function layOutQuestion(question: {
  historyId: number;
  type: string;
  band: number;
  timer: number;
  order: number[];
  subjectId: number;
  facts: (senseId: number) => OptionFacts | undefined;
}): ClientWord {
  const subject = question.facts(question.subjectId);
  const asWords = optionsAreWords(question.type);
  // A word's real meanings can be different parts of speech, so "not a meaning" shows none
  const showPos = question.type !== QUESTION_TYPE_NOT_MEANING;
  const base = {
    historyId: question.historyId,
    type: question.type,
    pos: showPos ? subject?.pos : undefined,
    posName: showPos ? subject?.posName : undefined,
    definitions: question.order.map(senseId => {
      const option = question.facts(senseId);
      return (asWords ? option?.word : option?.definition) ?? '';
    }),
    timer: question.timer,
    band: question.band,
  };

  // "Which word does this define?": the word is the answer, so it is not sent
  if (question.type === QUESTION_TYPE_WORD) {
    return { ...base, word: '', prompt: subject?.definition ?? '' };
  }

  return { ...base, word: subject?.word ?? '', pronunciation: subject?.pronunciation };
}

function toClientWord(word: PlayableWord, historyId: number): ClientWord {
  // A risk word goes out as an offer; the question follows if it is taken
  if ('risk' in word && word.risk) {
    return riskOffer(historyId, bandOf(word), word.risk.multiplier);
  }

  const facts = new Map<number, OptionFacts>();
  const remember = (option: { senseid: number; word: string; pos?: string; posName?: string; pronunciation?: PronunciationData }, definition: string) => {
    facts.set(option.senseid, { word: option.word, definition, pos: option.pos, posName: option.posName, pronunciation: option.pronunciation });
  };

  remember(word.correctWord, word.correctWord.goodDefinition);
  for (const wrong of word.wrongWords) remember(wrong, wrong.badDefinition);
  if ('subject' in word && word.subject) remember(word.subject, word.subject.definition);

  return layOutQuestion({
    historyId,
    type: typeOf(word),
    band: bandOf(word),
    timer: word.timer,
    order: displayOrder(word.correctWord.senseid, word.wrongWords.map(wrong => wrong.senseid), word.defOrder),
    subjectId: subjectSenseId(word),
    facts: senseId => facts.get(senseId),
  });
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
 * Get `count` questions at a difficulty band for a player, skipping any word
 * whose sense is in `excludeSenseIds`.
 *
 * Questions come from the question bank when it has them: one query, already
 * curated. Anything the bank cannot supply (it has not been generated yet, or
 * the player's filters leave too few) is built live from the dictionary.
 *
 * Most are the classic question; some are of the other types (game/mix.ts).
 * If the bank has none of a type for this player, classic questions take
 * their place.
 *
 * With `risk` (endless runs), a batch may also hold one word from the band
 * above, offered for triple points.
 */
async function generateWords(
  count: number,
  player: { userId: number | null; deviceSelection?: ResolvedWordSelection | null },
  band: number,
  excludeSenseIds: Iterable<number> = [],
  options: { risk?: boolean } = {}
): Promise<PlayableWord[]> {
  // Word Categories and word length: an account's are saved on the server and
  // resolved once for the whole batch; a guest's came from their device when
  // the game started and are kept on the game. The band is the game's, which
  // for an adaptive game may have moved since the preferences were saved.
  const filters = player.userId
    ? await resolveWordSelection({ userId: player.userId })
    : player.deviceSelection ?? null;
  const selection = filters ? { ...filters, difficultyBand: band } : null;

  const used = new Set<number>(excludeSenseIds);

  const request = {
    band,
    excludeSenseIds: Array.from(used),
    // The player's Word Categories. Names of people and places follow them
    // like any other word (they exist only in the bank, not in live generation).
    lexdomainIds: selection?.categoryDomainIds,
    maxWordLength: selection && selection.wordLengthFilter !== 'all'
      ? WORD_LENGTH_THRESHOLDS[selection.wordLengthFilter].max
      : undefined,
  };

  // Ask for a full batch of classic questions and for the other types at the
  // same time; the classic ones not needed are simply not used
  const plan = Array.from(planQuestionMix(count, band));
  // A risk word is one from the band above; at the top band there is nothing harder to offer
  const wantRisk = !!options.risk && band < 5 && count > RISK_NOT_BEFORE && Math.random() < RISK_CHANCE;
  const [banked, harder, ...typed] = await Promise.all([
    getBankQuestions({ ...request, count }),
    wantRisk ? getBankQuestions({ ...request, band: band + 1, count: 1 }) : Promise.resolve([]),
    ...plan.map(([questionType, wanted]) => getBankQuestions({ ...request, count: wanted, questionType })),
  ]);

  // A word is asked once in a game, whatever the kind of question
  const extras: PlayableWord[] = [];
  for (const question of typed.flat()) {
    const subject = subjectSenseId(question);
    if (used.has(subject)) continue;
    used.add(subject);
    extras.push(question);
  }

  const classic: PlayableWord[] = [];
  for (const question of banked) {
    if (classic.length >= count - extras.length) break;
    if (used.has(question.correctWord.senseid)) continue;
    used.add(question.correctWord.senseid);
    classic.push(question);
  }

  const words: PlayableWord[] = interleave(classic, extras);

  // The risk word takes the place of an ordinary one, somewhere after the first few
  const riskWord = harder[0];
  if (riskWord && !used.has(riskWord.correctWord.senseid) && words.length > RISK_NOT_BEFORE) {
    used.add(riskWord.correctWord.senseid);
    riskWord.risk = { multiplier: RISK_MULTIPLIER };
    const position = RISK_NOT_BEFORE + Math.floor(Math.random() * (words.length - RISK_NOT_BEFORE));
    words.splice(position, 1, riskWord);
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
 *
 * The row's `senseid` is always the right pick, whatever the kind of
 * question; when the question is about another word (pick its opposite, pick
 * what is not a meaning of it), that word's sense is kept beside it.
 */
async function issueWords(
  game: { id: number; userID: number | null; phpSessionID: string | null; timeLimit: number },
  words: PlayableWord[]
): Promise<ClientWord[]> {
  if (words.length === 0) return [];

  const rows = await prisma.wordigo_history.createManyAndReturn({
    data: words.map(word => {
      const subject = subjectSenseId(word);
      return {
        wordigoGameID: game.id,
        senseid: word.correctWord.senseid,
        senseidFalse: word.wrongWords[0].senseid, // Keep for backward compatibility
        wrongSenseIds: word.wrongWords.map(w => w.senseid),
        defOrder: word.defOrder,
        band: bandOf(word),
        questionType: typeOf(word),
        promptSenseId: subject !== word.correctWord.senseid ? subject : null,
        multiplier: 'risk' in word && word.risk ? word.risk.multiplier : 1,
        riskState: 'risk' in word && word.risk ? RISK_OFFERED : null,
        userID: game.userID,
        phpSessionID: game.phpSessionID,
        wordigoTts: game.timeLimit,
        hpFlag: 0,
      };
    }),
    select: { wordigoHistoryID: true, senseid: true, senseidFalse: true, defOrder: true },
  });

  // The right pick alone need not be unique within a batch (one question's
  // answer can be another's), but the right pick with its first wrong option is
  const keyOf = (senseId: number, firstWrong: number, defOrder: number) => `${senseId}:${firstWrong}:${defOrder}`;
  const historyIdByKey = new Map(rows.map(row => [keyOf(row.senseid, row.senseidFalse, row.defOrder), row.wordigoHistoryID]));

  return words.map(word =>
    toClientWord(word, historyIdByKey.get(keyOf(word.correctWord.senseid, word.wrongWords[0].senseid, word.defOrder))!)
  );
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
  /** Sprint only: how long the game lasts, in seconds (see game/clock.ts) */
  durationSeconds?: unknown;
  /** Pack only: which pack (see src/packs) */
  packKey?: unknown;
  /** Review only, for a guest: the senses of the words their device has down as missed */
  reviewSenseIds?: unknown;
  /**
   * Pack only, for a guest: the pack's words their device's lexicon has down
   * as known (last answer right) and as missed (last answer wrong). An
   * account's lexicon is read on the server instead.
   */
  packKnownSenseIds?: unknown;
  packMissedSenseIds?: unknown;
}

interface StartGameResult {
  gameId: number;
  mode: string;
  difficulty: string;
  totalWords: number;
  timeLimit: number;
  timerEnabled: boolean;
  hintsRemaining: number;
  /** The band the first words are drawn from */
  band: number;
  /** Whether the band follows the player's answers */
  adaptive: boolean;
  /** When the clock runs out, for a timed game; null for endless */
  endsAt: string | null;
  /** The server's time as this was sent, so the browser can count down on its own clock */
  serverNow: string;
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

/** The account a game is for, or null: the token is verified, but the account may have been deleted since. */
async function existingAccountId(userId: number | undefined): Promise<number | null> {
  if (!userId) return null;

  const account = await prisma.users.findUnique({ where: { id: userId }, select: { id: true } });
  if (!account) {
    console.warn(`User ID ${userId} not found, creating game without user association`);
  }
  return account?.id ?? null;
}

/**
 * Start a new game with preloaded words.
 *
 * Endless and sprint draw words for the player's difficulty and settings;
 * sprint also starts the clock. The daily challenge is the same fixed game
 * for everyone (see startDailyGame).
 */
export async function startGame(params: StartGameParams): Promise<StartGameResult> {
  const mode: GameMode = params.mode ?? 'endless';

  if (mode === 'daily') {
    return startDailyGame(params);
  }

  if (mode === 'placement') {
    return startPlacementGame(params);
  }

  if (mode === 'pack') {
    return startPackGame(params);
  }

  if (mode === 'review') {
    return startReviewGame(params);
  }

  // A sprint lasts one of the lengths on offer; asking for any other is an error
  let duration: number | null = null;
  if (mode === 'sprint') {
    if (params.durationSeconds === undefined || params.durationSeconds === null) {
      duration = DEFAULT_SPRINT_DURATION;
    } else if (isSprintDuration(params.durationSeconds)) {
      duration = params.durationSeconds;
    } else {
      throw new GameError(400, `A sprint lasts ${SPRINT_DURATIONS.map(seconds => seconds / 60).join(', ')} minutes`);
    }
  }

  // The preset and the account are independent lookups: ask for both at once
  const [preset, userId] = await Promise.all([
    prisma.game_difficulty_presets.findUnique({
      where: { name: params.difficulty },
    }),
    existingAccountId(params.userId),
  ]);

  if (!preset) {
    throw new GameError(400, `Invalid difficulty: ${params.difficulty}`);
  }

  // Default to timer enabled if not specified
  const timerEnabled = params.timerEnabled !== undefined ? params.timerEnabled : true;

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

  // The clock starts as the game is created: the words go out with the reply,
  // so there is no moment when a player holds the words and the clock is not running
  const startedAt = new Date();
  const endsAt = duration ? deadlineFor(startedAt, duration) : null;

  // Create the game record and build its questions at the same time
  const [game, words] = await Promise.all([
    prisma.wordigo_games.create({
      data: {
        userID: userId,
        phpSessionID: params.sessionId,
        difficulty: params.difficulty,
        mode,
        totalWords: START_BATCH_SIZE,
        timeLimit: duration ?? preset.timeLimit,
        timerEnabled,
        wordsCompleted: 0,
        correctWords: 0,
        gameStatus: 'in_progress',
        // Hints are for logged-in players; guests play without them
        hints_remaining: userId ? MAX_HINTS : 0,
        band,
        adaptive,
        selection: deviceSelection ? (deviceSelection as unknown as Prisma.InputJsonValue) : undefined,
        started_at: duration ? startedAt : null,
        ends_at: endsAt,
      },
    }),
    // Don't let a word failure reject before the game row exists; handle it below
    generateWords(START_BATCH_SIZE, { userId, deviceSelection }, band, [], { risk: mode === 'endless' })
      .catch((error: unknown) => error as Error),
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
    mode,
    difficulty: params.difficulty,
    totalWords: issuedWords.length,
    timeLimit: game.timeLimit,
    timerEnabled,
    hintsRemaining: game.hints_remaining,
    band,
    adaptive,
    endsAt: endsAt ? endsAt.toISOString() : null,
    serverNow: new Date().toISOString(),
    words: issuedWords,
  };
}

/**
 * Start the daily challenge: today's fixed questions, two minutes on the
 * clock, one attempt.
 *
 * It ignores difficulty, Word Categories and word length: everyone gets the
 * same words in the same order. There are no hints. A player who has already
 * started today's game cannot start another (the database enforces it); the
 * one they started is carried on through getCurrentGame while its clock runs.
 */
async function startDailyGame(params: StartGameParams): Promise<StartGameResult> {
  const dateKey = utcDateKey(new Date());

  const [userId, challenge] = await Promise.all([
    existingAccountId(params.userId),
    getOrCreateChallenge(dateKey),
  ]);

  const questions = await serveFixedQuestions(challenge.questions);

  const startedAt = new Date();
  const endsAt = deadlineFor(startedAt, DAILY_DURATION);

  let game;
  try {
    game = await prisma.wordigo_games.create({
      data: {
        userID: userId,
        phpSessionID: params.sessionId,
        difficulty: 'daily',
        mode: 'daily',
        challenge_date: dateFromKey(dateKey),
        totalWords: questions.length,
        timeLimit: DAILY_DURATION,
        timerEnabled: true,
        wordsCompleted: 0,
        correctWords: 0,
        gameStatus: 'in_progress',
        hints_remaining: 0,
        band: DEFAULT_BAND,
        adaptive: false,
        started_at: startedAt,
        ends_at: endsAt,
      },
    });
  } catch (error) {
    // The unique index on (player, day): they have had their attempt
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new GameError(409, "You have already played today's challenge. The next one starts at midnight UTC.");
    }
    throw error;
  }

  let issuedWords: ClientWord[];
  try {
    issuedWords = await issueWords(game, questions);
  } catch (error) {
    // Nothing reached the player, so this was not their attempt
    await prisma.wordigo_games.delete({ where: { id: game.id } }).catch(() => undefined);
    throw error;
  }

  return {
    gameId: game.id,
    mode: 'daily',
    difficulty: 'daily',
    totalWords: issuedWords.length,
    timeLimit: DAILY_DURATION,
    timerEnabled: true,
    hintsRemaining: 0,
    band: DEFAULT_BAND,
    adaptive: false,
    endsAt: endsAt.toISOString(),
    serverNow: new Date().toISOString(),
    words: issuedWords,
  };
}

/**
 * Start a game whose words are all chosen up front (placement, a pack).
 */
async function startFixedGame(
  params: StartGameParams,
  setup: { mode: GameMode; label: string; questions: PlayableWord[]; packKey?: string; hints: boolean }
): Promise<StartGameResult> {
  const userId = await existingAccountId(params.userId);

  // One open run per mode: an earlier one is closed and its score banked
  await closeEarlierRuns({ userId: userId ?? undefined, sessionId: params.sessionId }, setup.mode);

  const hints = setup.hints && userId ? MAX_HINTS : 0;
  const game = await prisma.wordigo_games.create({
    data: {
      userID: userId,
      phpSessionID: params.sessionId,
      difficulty: setup.label,
      mode: setup.mode,
      pack_key: setup.packKey ?? null,
      totalWords: setup.questions.length,
      timeLimit: 0,
      timerEnabled: false,
      wordsCompleted: 0,
      correctWords: 0,
      gameStatus: 'in_progress',
      hints_remaining: hints,
      band: DEFAULT_BAND,
      adaptive: false,
    },
  });

  let issuedWords: ClientWord[];
  try {
    issuedWords = await issueWords(game, setup.questions);
  } catch (error) {
    await prisma.wordigo_games.delete({ where: { id: game.id } }).catch(() => undefined);
    throw error;
  }

  return {
    gameId: game.id,
    mode: setup.mode,
    difficulty: setup.label,
    totalWords: issuedWords.length,
    timeLimit: 0,
    timerEnabled: false,
    hintsRemaining: hints,
    band: DEFAULT_BAND,
    adaptive: false,
    endsAt: null,
    serverNow: new Date().toISOString(),
    words: issuedWords,
  };
}

/**
 * Start placement: one classic question from each band, easiest first (see
 * game/placement.ts). It uses the default mix of words whatever the player's
 * settings, so the level it finds means the same for everyone.
 */
async function startPlacementGame(params: StartGameParams): Promise<StartGameResult> {
  const questions = await Promise.all(PLACEMENT_BANDS.map(async (band): Promise<PlayableWord> => {
    const [banked] = await getBankQuestions({ band, count: 1 });
    return banked ?? buildLiveQuestion({ difficultyBand: band, wordLengthFilter: 'all', allowObscureWords: true });
  }));

  return startFixedGame(params, { mode: 'placement', label: 'placement', questions, hints: false });
}

/**
 * Start a run through a pack: up to PACK_RUN_LENGTH of its words, easiest
 * first, as classic questions. Three strikes end it, as in an endless run;
 * so does answering its last word.
 *
 * A run moves the player through the pack: the words they have not met come
 * first, then the ones they last got wrong, then the ones they know, and no
 * two words of a run share a meaning (game/packRun.ts). What they have met
 * is read from their lexicon: an account's on the server, a guest's as their
 * device sends it.
 */
async function startPackGame(params: StartGameParams): Promise<StartGameResult> {
  const pack = findPack(params.packKey);
  if (!pack) {
    throw new GameError(400, 'There is no such pack');
  }

  const userId = await existingAccountId(params.userId);

  if (pack.premium) {
    // Themed lists are one of the subscription's features, if the plan gate is ever switched on
    await requireAccess('themed_lists', userId ?? undefined);
  }

  const words = await getPackWords(pack.key);
  if (words.length < MIN_PACK_WORDS) {
    throw new GameError(503, 'That pack is not available right now.');
  }

  const senseIds = words.map(word => word.senseId);
  const statuses = userId
    // A lexicon that cannot be read costs the run its order, not the run
    ? await getWordStatuses(userId, senseIds).catch(() => new Map<number, 'known' | 'missed'>())
    : statusesFromDevice(senseIds, params.packKnownSenseIds, params.packMissedSenseIds);

  const chosen = choosePackRun(words, statuses, PACK_RUN_LENGTH);
  const questions = await getBankQuestions({ count: chosen.length, onlySenseIds: chosen.map(word => word.senseId) });
  if (questions.length === 0) {
    throw new GameError(503, 'That pack is not available right now.');
  }
  questions.sort((a, b) => a.band - b.band);

  return startFixedGame(params, { mode: 'pack', label: 'pack', questions, packKey: pack.key, hints: true });
}

/**
 * Start a review: up to ten of the words the player last got wrong, asked
 * again as classic questions. An account's are read from its lexicon; a
 * guest's lexicon is on their device, which sends the words along.
 */
async function startReviewGame(params: StartGameParams): Promise<StartGameResult> {
  const userId = await existingAccountId(params.userId);

  // Review is one of the subscription's features, if the plan gate is ever switched on
  await requireAccess('review', userId ?? undefined);

  let senseIds: number[];
  if (userId) {
    const lexicon = await getLexicon(userId, { filter: 'missed', limit: 100 });
    senseIds = lexicon.words.map(word => word.senseId);
  } else {
    senseIds = Array.isArray(params.reviewSenseIds)
      ? params.reviewSenseIds.filter((id): id is number => Number.isInteger(id) && id > 0).slice(0, 200)
      : [];
  }

  if (senseIds.length === 0) {
    throw new GameError(400, 'There is nothing to review: no word is waiting to be learned.');
  }

  const questions = await getBankQuestions({ count: REVIEW_RUN_LENGTH, onlySenseIds: senseIds });
  if (questions.length === 0) {
    throw new GameError(400, 'None of those words can be asked just now.');
  }

  return startFixedGame(params, { mode: 'review', label: 'review', questions, hints: false });
}

/**
 * The sponsor slot's reward: one spare strike for a game.
 *
 * Offered when a player in an endless run is one strike from the end and has
 * looked at the sponsor's line. It can be had once per game, and only while
 * the slot is switched on (see config/features.ts); the game then ends on a
 * fourth strike instead of the third.
 */
export async function grantExtraStrike(params: { gameId: number }, caller: GameCaller): Promise<{ strikeLimit: number }> {
  if (!getFeatures().rewardedStrike) {
    throw new GameError(404, 'There is no spare strike on offer');
  }

  const game = await prisma.wordigo_games.findUnique({ where: { id: params.gameId } });
  if (!game) throw new GameError(404, 'Game not found');
  assertGameAccess(game, caller);

  if (game.gameStatus !== 'in_progress') throw new GameError(409, 'This game is already finished');
  if (game.mode !== 'endless') throw new GameError(409, 'A spare strike is for endless runs');
  if (game.extra_strikes > 0) throw new GameError(409, 'This run has had its spare strike');
  if (strikesOf(game) !== MAX_STRIKES - 1) throw new GameError(409, 'A spare strike is offered when you are one strike from the end');

  // Only if it has not been granted in the meantime
  const granted = await prisma.wordigo_games.updateMany({
    where: { id: game.id, gameStatus: 'in_progress', extra_strikes: 0 },
    data: { extra_strikes: 1 },
  });
  if (granted.count === 0) throw new GameError(409, 'This run has had its spare strike');

  return { strikeLimit: MAX_STRIKES + 1 };
}

/**
 * Spend a hint credit (bought in a hint pack) to put one hint back in hand.
 * For accounts, in games that have hints, and only when the hand is not full.
 */
export async function useHintCredit(params: { gameId: number }, caller: GameCaller): Promise<{ hintsRemaining: number; hintCredits: number }> {
  const game = await prisma.wordigo_games.findUnique({ where: { id: params.gameId } });
  if (!game) throw new GameError(404, 'Game not found');
  assertGameAccess(game, caller);

  if (!game.userID) throw new GameError(403, 'Hint credits belong to an account');
  if (game.gameStatus !== 'in_progress') throw new GameError(409, 'This game is already finished');
  if (hasNoHints(game.mode)) throw new GameError(409, 'This game has no hints');
  if (isTimeUp(game.ends_at, new Date())) throw new GameError(409, 'Time is up');
  if (game.hints_remaining >= MAX_HINTS) throw new GameError(409, 'You already hold all the hints a game allows');

  const creditsLeft = await spendHintCredit(game.userID);
  if (creditsLeft === null) throw new GameError(409, 'You have no hint credits');

  try {
    const updated = await prisma.wordigo_games.update({
      where: { id: game.id, gameStatus: 'in_progress', hints_remaining: { lt: MAX_HINTS } },
      data: { hints_remaining: { increment: 1 } },
      select: { hints_remaining: true },
    });
    return { hintsRemaining: updated.hints_remaining, hintCredits: creditsLeft };
  } catch (error) {
    // The hint could not be added after all: the credit goes back
    await refundHintCredit(game.userID);
    if (isRecordNotFound(error)) throw new GameError(409, 'That hint could not be added. Your credit was not used.');
    throw error;
  }
}

/**
 * A risk word: take it or pass.
 *
 * Taking it sends the question, to be answered like any other for
 * `multiplier` times the points (and a strike if wrong). Passing removes it
 * from the game at no cost.
 */
export async function decideRisk(
  params: WordRequest & { accept: boolean },
  caller: GameCaller
): Promise<{ word: ClientWord | null }> {
  const { game, record } = await loadGameAndWord(params, caller);

  if (game.gameStatus !== 'in_progress') {
    throw new GameError(409, 'This game is already finished');
  }

  if (!record) {
    throw new GameError(404, 'That word is not part of this game');
  }

  if (record.riskState !== RISK_OFFERED || record.senseidSelected !== null) {
    throw new GameError(409, 'That word is not on offer');
  }

  if (!params.accept) {
    // Only if it is still on offer: a second request cannot remove a word that was taken
    const removed = await prisma.wordigo_history.deleteMany({
      where: { wordigoHistoryID: record.wordigoHistoryID, riskState: RISK_OFFERED, senseidSelected: null },
    });
    if (removed.count > 0) {
      await prisma.wordigo_games.update({ where: { id: game.id }, data: { totalWords: { decrement: 1 } } });
    }
    return { word: null };
  }

  await prisma.wordigo_history.updateMany({
    where: { wordigoHistoryID: record.wordigoHistoryID, riskState: RISK_OFFERED },
    data: { riskState: RISK_TAKEN },
  });

  const [word] = await rebuildClientWords([{ ...record, riskState: RISK_TAKEN }]);
  if (!word) {
    throw new GameError(404, 'That word is no longer in the dictionary');
  }

  return { word };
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

/**
 * endless:   no clock; three strikes end it.
 * sprint:    against the clock, the player's choice of length.
 * daily:     the same two-minute game for everyone, once a day.
 * placement: five words, one from each band, that set a new player's level.
 * pack:      a run through a word list of its own (a themed run, a pack).
 * review:    the player's missed words again, from their lexicon.
 */
export type GameMode = 'endless' | 'sprint' | 'daily' | 'placement' | 'pack' | 'review';
export const GAME_MODES: GameMode[] = ['endless', 'sprint', 'daily', 'placement', 'pack', 'review'];

/** A run can be picked up again for this long after it was started. */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

/** ...unless no word in it has been answered: then only for this long. */
const UNTOUCHED_RUN_WINDOW_MS = 30 * 60 * 1000;

/** The open games of one player in one mode: an account's, or a guest session's. */
function openGamesOf(caller: GameCaller, mode: string): Prisma.wordigo_gamesWhereInput {
  return {
    gameStatus: 'in_progress',
    mode,
    // Only today's daily game can be carried on
    ...(mode === 'daily' && { challenge_date: dateFromKey(utcDateKey(new Date())) }),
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
    await finalizeGame(game.id, 'quit');
  }
}

/**
 * Close timed games whose clock ran out with nobody watching (the tab was
 * closed, the phone went to sleep), banking what each had scored. Without
 * this a daily game left like that would never reach the leaderboard.
 *
 * `caller`: that player's games. `dailyDateKey`: every player's daily game of
 * that day.
 */
export async function settleExpiredGames(filter: { caller?: GameCaller; dailyDateKey?: string }): Promise<void> {
  const where: Prisma.wordigo_gamesWhereInput = {
    gameStatus: 'in_progress',
    ends_at: { lt: new Date() },
  };

  if (filter.caller) {
    if (!filter.caller.userId && !filter.caller.sessionId) return;
    Object.assign(where, filter.caller.userId
      ? { userID: filter.caller.userId }
      : { userID: null, phpSessionID: filter.caller.sessionId });
  }

  if (filter.dailyDateKey) {
    where.mode = 'daily';
    where.challenge_date = dateFromKey(filter.dailyDateKey);
  }

  const expired = await prisma.wordigo_games.findMany({ where, select: { id: true }, take: 100 });

  for (const game of expired) {
    await finalizeGame(game.id, 'timeout');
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
  /** When the clock runs out, for a timed game; null for endless */
  endsAt: string | null;
  /** The server's time as this was sent */
  serverNow: string;
  /** For a pack: which one */
  packKey: string | null;
  /** The strikes that end this game: three, or four with a spare */
  strikeLimit: number;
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

  // A timed game whose clock has run out is over, whoever was watching: close
  // it now (the score so far is banked) and there is nothing to carry on
  if (isTimeUp(game.ends_at, new Date())) {
    await finalizeGame(game.id, 'timeout');
    return null;
  }

  // A run nobody has answered a word in was started ahead of the player (the
  // app fetches a game while they are still on the start screen). It is only
  // worth handing over while it is fresh: after that their settings may have
  // changed, so it is left to be closed when the next run starts.
  if (!game.ends_at && game.wordsCompleted === 0 && game.createdAt.getTime() < Date.now() - UNTOUCHED_RUN_WINDOW_MS) {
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
    endsAt: game.ends_at ? game.ends_at.toISOString() : null,
    serverNow: new Date().toISOString(),
    packKey: game.pack_key,
    strikeLimit: strikeLimitOf(game),
    words: await rebuildClientWords(waiting),
  };
}

/**
 * Turn stored history rows back into the questions the client was sent: the
 * same options in the same order, with the hints already used on them.
 */
async function rebuildClientWords(
  rows: Array<IssuedOptions & {
    wordigoHistoryID: number;
    band: number | null;
    hints_used: number;
    divulged: boolean;
    wordigoTts: number | null;
    questionType: string;
    promptSenseId: number | null;
    multiplier: number;
    riskState: string | null;
  }>
): Promise<ResumedWord[]> {
  if (rows.length === 0) return [];

  const senseIds = new Set<number>();
  for (const row of rows) {
    for (const senseId of storedDisplayOrder(row)) senseIds.add(senseId);
    if (row.promptSenseId !== null) senseIds.add(row.promptSenseId);
  }

  // Bank questions have everything stored; anything built live is read from the dictionary
  const banked = await getBankOptions(Array.from(senseIds));
  const missing = Array.from(senseIds).filter(senseId => !banked.has(senseId));
  const fromDictionary = missing.length === 0 ? [] : await prisma.senses.findMany({
    where: { senseid: { in: missing } },
    include: { words: true, synsets: true, casedwords: true },
  });
  const dictionary = new Map(fromDictionary.map(sense => [sense.senseid, sense]));

  const factsOf = (senseId: number): OptionFacts | undefined => {
    const option = banked.get(senseId);
    if (option) {
      return { word: option.word, definition: option.definition, pos: option.pos, posName: option.posName ?? posName(option.pos), pronunciation: option.pronunciation };
    }

    const sense = dictionary.get(senseId);
    if (!sense) return undefined;
    return {
      word: displayWordOfSense(sense),
      definition: sense.synsets.definition,
      pos: sense.synsets.pos,
      posName: posName(sense.synsets.pos),
    };
  };

  const words: ResumedWord[] = [];
  for (const row of rows) {
    // A risk word not yet taken is still only an offer
    if (row.riskState === RISK_OFFERED) {
      words.push({ ...riskOffer(row.wordigoHistoryID, clampBand(row.band), row.multiplier), winnowed: [], divulged: false });
      continue;
    }

    const order = storedDisplayOrder(row);
    const subjectId = row.promptSenseId ?? row.senseid;
    const subject = factsOf(subjectId);
    if (!subject) continue; // the sense no longer exists: skip the question

    // A word that is not in the bank has no stored pronunciation: look it up
    const facts = new Map<number, OptionFacts | undefined>(order.map(senseId => [senseId, factsOf(senseId)]));
    facts.set(subjectId, banked.has(subjectId)
      ? subject
      : { ...subject, pronunciation: await fetchPronunciationData(subject.word) });

    const removed = winnowOrder(row.wordigoHistoryID, storedWrongSenseIds(row)).slice(0, row.hints_used);

    words.push({
      ...layOutQuestion({
        historyId: row.wordigoHistoryID,
        type: row.questionType,
        band: clampBand(row.band ?? banked.get(subjectId)?.difficulty_band),
        timer: timerForDefinition(subject.definition),
        order,
        subjectId,
        facts: senseId => facts.get(senseId),
      }),
      ...(row.riskState === RISK_TAKEN && { risk: { multiplier: row.multiplier, taken: true } }),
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
function strikesOf(game: { wordsCompleted: number; correctWords: number; extra_strikes?: number | null }): number {
  return Math.min(Math.max(0, game.wordsCompleted - game.correctWords), strikeLimitOf(game));
}

/** The strikes that end a game: three, or four for a game granted a spare one. */
function strikeLimitOf(game: { extra_strikes?: number | null }): number {
  return MAX_STRIKES + Math.max(0, game.extra_strikes ?? 0);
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
  reason?: 'strikes' | 'timeout' | 'completed';
  /** The answer arrived after time was up and was not counted */
  expired?: boolean;
  pointsEarned: number;       // Points earned for this word
  hintsRemaining: number;     // Updated hint count after this answer
  sessionScore: number;       // Running total score for the game
  streak: number;             // Right answers in a row, after this one
  band: number;               // The band the game is drawing words from now
  bandChanged: boolean;       // Adaptive difficulty moved with this answer
  gameResults?: CompleteGameResult; // Present when this answer ended the game
  /**
   * The word the question was about, for a guest's lexicon (kept on their
   * device). An account's lexicon is read from the server's own record.
   */
  entry?: LexiconEntry;
}

/** A word as the lexicon lists it. */
export interface LexiconEntry {
  senseId: number;
  word: string;
  posName?: string;
  definition: string;
}

async function lexiconEntryOf(senseId: number): Promise<LexiconEntry | undefined> {
  const sense = await prisma.senses.findUnique({
    where: { senseid: senseId },
    include: { words: true, synsets: true, casedwords: true },
  });
  if (!sense) return undefined;

  return {
    senseId,
    word: displayWordOfSense(sense),
    posName: posName(sense.synsets.pos),
    definition: sense.synsets.definition,
  };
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

  // The server keeps the clock. An answer that arrives after time is up is
  // not counted: the game is closed with the score it had, and the reply says so.
  if (game.gameStatus === 'in_progress' && isTimeUp(game.ends_at, new Date(), ANSWER_GRACE_MS)) {
    await finalizeGame(gameId, 'timeout');
    const gameResults = await buildGameResults(gameId);
    return {
      correct: false,
      correctIndex: -1,
      selectedIndex,
      strikes: gameResults.strikes,
      gameOver: true,
      reason: 'timeout',
      expired: true,
      pointsEarned: 0,
      hintsRemaining: 0,
      sessionScore: gameResults.finalScore,
      streak: 0,
      band: clampBand(game.band),
      bandChanged: false,
      gameResults,
    };
  }

  if (game.gameStatus !== 'in_progress') {
    throw new GameError(409, 'This game is already finished');
  }

  if (!record) {
    throw new GameError(404, 'That word is not part of this game');
  }

  if (record.riskState === RISK_OFFERED) {
    throw new GameError(409, 'Take the risk or pass on it first');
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
        strikeLimit: strikeLimitOf(game),
        hintsRemaining: game.hints_remaining || 0,
        // Hints are earned back by players with an account, but never in the
        // daily challenge: everyone plays that on the same terms
        isGuest: !game.userID || hasNoHints(game.mode),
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
        // A risk word is worth more
        multiplier: record.multiplier,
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

  const [entry] = await Promise.all([
    // A guest keeps their own list of the words they have met
    game.userID ? Promise.resolve(undefined) : lexiconEntryOf(record.promptSenseId ?? record.senseid).catch(() => undefined),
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
  let endedBy: 'strikes' | 'completed' | undefined;

  // Practice has no strikes: missing words is what placement and review are for
  if (outcome.struckOut && !isPractice(game.mode)) {
    endedBy = 'strikes';
  } else if (hasFixedWords(game.mode)) {
    // A game with a fixed list of words: answering the last one ends it
    const waiting = await prisma.wordigo_history.count({
      where: { wordigoGameID: gameId, senseidSelected: null },
    });
    if (waiting === 0) endedBy = 'completed';
  }

  if (endedBy) {
    await finalizeGame(gameId, endedBy);
    gameResults = await buildGameResults(gameId);
  }

  return {
    correct: isCorrect,
    correctIndex: order.indexOf(record.senseid),
    selectedIndex,
    strikes: outcome.strikes,
    gameOver: !!endedBy,
    reason: endedBy,
    pointsEarned: outcome.points,
    hintsRemaining: outcome.hintsRemaining,
    sessionScore: outcome.sessionScore,
    streak: outcome.streak,
    band: outcome.band,
    bandChanged: outcome.bandChanged,
    gameResults,
    entry,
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
    reason: !finished ? undefined
      : strikes >= strikeLimitOf(game) ? 'strikes'
      : game.failReason === 'timeout' ? 'timeout'
      : undefined,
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

  if (isTimeUp(game.ends_at, new Date())) {
    throw new GameError(409, 'Time is up');
  }

  // Everyone plays the daily challenge on the same terms, and placement is a measurement: no hints
  if (hasNoHints(game.mode)) {
    throw new GameError(409, 'This game has no hints');
  }

  if (record.riskState === RISK_OFFERED) {
    throw new GameError(409, 'Take the risk or pass on it first');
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

    if (isTimeUp(game.ends_at, new Date())) {
      throw new GameError(409, 'Time is up');
    }

    // No looking first where everyone plays on the same terms, or in placement
    if (hasNoHints(game.mode)) {
      throw new GameError(409, 'This game has no hints');
    }

    if (record.riskState === RISK_OFFERED) {
      throw new GameError(409, 'Take the risk or pass on it first');
    }

    await prisma.wordigo_history.updateMany({
      where: { wordigoHistoryID: record.wordigoHistoryID, senseidSelected: null },
      data: { divulged: true },
    });
  }

  return {
    options: await loadOptionDetails(record.senseid, storedDisplayOrder(record), {
      questionType: record.questionType,
      subjectSenseId: record.promptSenseId ?? record.senseid,
    }),
  };
}

export type CompleteReason = 'completed' | 'timeout' | 'strikes' | 'quit';

interface CompleteGameParams {
  gameId: number;
  /** What the client believes ended the game. The server checks it against its own record. */
  reason?: CompleteReason;
}

interface CompleteGameResult {
  mode: string;
  finalScore: number;
  sessionScore: number;          // Same as finalScore
  correctWords: number;
  wordsCompleted: number;        // Words the player actually answered
  totalWords: number;            // Words issued for the game (answered or not)
  strikes: number;
  reason: CompleteReason;
  bestStreak: number;            // Longest run of right answers in the game
  missedWords: MissedWord[];     // What the player got wrong, in the order they met it
  /** Each answer in order: true for right */
  sequence: boolean[];
  /** Seconds left on the clock when a timed game ended (0 when time ran out) */
  timeRemaining: number;
  totalPointsAllTime?: number;   // Only for logged-in users
  /** For the daily challenge: the result to share, and the player's place */
  daily?: { date: string; shareText: string; rank?: number };
  /** For placement seen through to the end: the level it found */
  placement?: { band: number };
  /** For a pack: which one */
  packKey?: string;
  /** For a pack: its name and size, and for an account how many of its words they now know */
  pack?: PackResult;
}

/** A word the player got wrong, with what it means and what they took it for. */
interface MissedWord {
  /** The kind of question it was */
  questionType: string;
  /** The word the question was about */
  word: string;
  posName?: string;
  definition: string;
  /** For "pick the opposite" and "not a meaning": the right pick, and its definition */
  answerWord?: string;
  answerDefinition?: string;
  /** The definition the player picked instead, and the word it really belongs to */
  chosenDefinition?: string;
  chosenWord?: string;
}

/**
 * Close a game and bank its score. Safe to call more than once: only the call
 * that actually closes the game adds the score to the player's all-time total.
 *
 * `requested` is why the caller thinks the game is ending. The server's own
 * record has the last word: a timed game whose clock has run out ended on
 * time whatever was asked, and nobody can claim time ran out while it has not.
 */
async function finalizeGame(gameId: number, requested: CompleteReason): Promise<void> {
  const open = await prisma.wordigo_games.findUnique({ where: { id: gameId } });
  if (!open || open.gameStatus !== 'in_progress') {
    return; // Already closed by an earlier call - nothing more to bank
  }

  const now = new Date();

  let reason: CompleteReason = requested;
  if (requested !== 'strikes') {
    if (isTimeUp(open.ends_at, now)) {
      reason = 'timeout';
    } else if (requested === 'timeout') {
      reason = 'quit';
    } else if (requested === 'completed') {
      // Only true if every word issued has been answered
      const waiting = await prisma.wordigo_history.count({
        where: { wordigoGameID: gameId, senseidSelected: null },
      });
      if (waiting > 0) reason = 'quit';
    }
  }

  // Close the game. Once this succeeds no further answers are accepted, so
  // the score read below is final. Striking out is the only way to fail: a
  // timed game running out of time is how it is meant to end.
  const closed = await prisma.wordigo_games.updateMany({
    where: { id: gameId, gameStatus: 'in_progress' },
    data: {
      gameStatus: reason === 'strikes' ? 'failed' : 'completed',
      failReason: reason === 'completed' ? null : reason,
      timeRemaining: secondsLeft(open.ends_at, now),
      completedAt: now,
    },
  });

  if (closed.count === 0) {
    return; // Closed by another request in the meantime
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

  // Placement sets where a player's adaptive difficulty starts, if they saw it through
  if (game.mode === 'placement' && game.userID) {
    const answers = await answerSequence(gameId);
    if (answers.length >= PLACEMENT_BANDS.length) {
      await saveAdaptiveBand(game.userID, placementBand(answers))
        .catch(error => console.error('Error saving the placement level:', error));
    }
  }

  // Update all-time score for logged-in users. Practice earns nothing: placement
  // is a measurement, and review would pay a player for having missed words.
  if (game.userID && finalScore > 0 && !isPractice(game.mode)) {
    await prisma.users.update({
      where: { id: game.userID },
      data: {
        total_points_all_time: {
          increment: finalScore,
        },
      },
    });
  }

  // A signed-in player's daily game goes on the day's leaderboard. Never
  // fails the request: the game itself is already banked.
  if (game.mode === 'daily') {
    await recordCompletion({ ...game, finalScore })
      .catch(error => console.error('Error recording the daily result:', error));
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

  const [user, answered] = await Promise.all([
    game.userID
      ? prisma.users.findUnique({
          where: { id: game.userID },
          select: { total_points_all_time: true },
        })
      : Promise.resolve(null),
    // Every word answered, in order, with the definition that was picked
    prisma.wordigo_history.findMany({
      where: {
        wordigoGameID: gameId,
        senseidSelected: { not: null },
        wordigoResult: { gte: 1 },
      },
      orderBy: { wordigoHistoryID: 'asc' },
      include: {
        correctSense: { include: { words: true, synsets: true, casedwords: true } },
        selectedSense: { include: { words: true, synsets: true, casedwords: true } },
      },
    }),
  ]);

  const missed = answered.filter(row => row.wordigoResult !== CORRECT_RESULT);

  // The word a missed question was about, when that is not its right answer
  const promptIds = missed.map(row => row.promptSenseId).filter((id): id is number => id !== null);
  const prompts = promptIds.length === 0 ? [] : await prisma.senses.findMany({
    where: { senseid: { in: promptIds } },
    include: { words: true, synsets: true, casedwords: true },
  });
  const promptById = new Map(prompts.map(sense => [sense.senseid, sense]));

  const results: CompleteGameResult = {
    mode: game.mode,
    finalScore,
    sessionScore: finalScore,
    correctWords: game.correctWords,
    wordsCompleted: game.wordsCompleted,
    totalWords: game.totalWords,
    strikes: strikesOf(game),
    reason: (game.failReason as CompleteReason) || 'completed',
    bestStreak: game.best_streak,
    missedWords: missed.map(row => {
      const subject = (row.promptSenseId !== null ? promptById.get(row.promptSenseId) : undefined) ?? row.correctSense;
      const aboutAnotherWord = subject !== row.correctSense;

      return {
        questionType: row.questionType,
        word: displayWordOfSense(subject),
        posName: posName(subject.synsets.pos),
        definition: subject.synsets.definition,
        answerWord: aboutAnotherWord ? displayWordOfSense(row.correctSense) : undefined,
        answerDefinition: aboutAnotherWord ? row.correctSense.synsets.definition : undefined,
        chosenDefinition: row.selectedSense?.synsets.definition,
        chosenWord: row.selectedSense ? displayWordOfSense(row.selectedSense) : undefined,
      };
    }),
    sequence: answered.map(row => row.wordigoResult === CORRECT_RESULT),
    timeRemaining: game.timeRemaining ?? 0,
    totalPointsAllTime: game.userID ? user?.total_points_all_time || 0 : undefined,
  };

  if (game.mode === 'daily' && game.challenge_date) {
    const daily = await dailyResultOf(game);
    results.daily = { date: utcDateKey(game.challenge_date), shareText: daily.shareText, rank: daily.rank };
  }

  if (game.mode === 'placement' && results.sequence.length >= PLACEMENT_BANDS.length) {
    results.placement = { band: placementBand(results.sequence) };
  }

  if (game.pack_key) {
    results.packKey = game.pack_key;
    // Where the player stands in the pack now that this run is in their lexicon. Best effort: the results matter more.
    results.pack = (await packResult(game.pack_key, game.userID ?? undefined).catch(() => null)) ?? undefined;
  }

  return results;
}

/**
 * Complete a game and return its results.
 *
 * Used when the player ends a run themselves, or when the browser's countdown
 * reaches zero. A game that ended on strikes was already closed when the last
 * answer was submitted; calling this again just returns the same results.
 */
export async function completeGame(
  params: CompleteGameParams,
  caller: GameCaller
): Promise<CompleteGameResult> {
  const { gameId, reason = 'quit' } = params;

  const game = await prisma.wordigo_games.findUnique({
    where: { id: gameId },
  });

  if (!game) {
    throw new GameError(404, 'Game not found');
  }

  assertGameAccess(game, caller);

  // Striking out is something only the server can decide
  await finalizeGame(gameId, reason === 'strikes' ? 'quit' : reason);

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

  if (hasFixedWords(game.mode)) {
    throw new GameError(409, "This game's words are fixed");
  }

  if (isTimeUp(game.ends_at, new Date())) {
    throw new GameError(409, 'Time is up');
  }

  // Get all sense IDs already issued in this game to avoid duplicates
  const usedHistory = await prisma.wordigo_history.findMany({
    where: { wordigoGameID: gameId },
    select: { senseid: true, promptSenseId: true },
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
    // The word each question was about, which is not always its right answer
    usedHistory.map(h => h.promptSenseId ?? h.senseid),
    { risk: game.mode === 'endless' }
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

/**
 * Getting a game ready to play.
 *
 * Opening a game means carrying on the player's open run if they have one,
 * and otherwise starting a new one with their settings. That takes a few
 * requests, so the start screen begins it ahead of the click: as soon as the
 * pointer reaches the endless card (or it gets keyboard focus, or a finger
 * lands on it), the game is fetched in the background, and the game screen
 * picks up whatever has arrived instead of asking again.
 *
 * Nothing is fetched merely by looking at the start screen, so visitors who
 * never play leave no games behind. Timed games are never fetched ahead:
 * their clock starts on the server the moment they are created.
 */

import {
  startGame,
  getCurrentGame,
  fetchNextBatch,
  completeGame,
} from './api';
import { loadSettings, getGuestBand, DEFAULT_SETTINGS } from './settings';
import { deviceMissedSenseIds, deviceWordStatuses } from './lexicon';
import { recallStart } from './startMemory';
import type { PreloadedWord } from '../types/index';

/** What the player chose for a new game, where the mode has choices (a sprint). */
export interface GameOptions {
  /** Difficulty for this game; the player's own setting if not given */
  difficulty?: string;
  /** How long a sprint lasts, in seconds */
  durationSeconds?: number;
  /** Which pack, for a pack run */
  packKey?: string;
}

/** A game ready to be played, whether it was just started or is being carried on. */
export interface OpenedGame {
  gameId: number;
  mode: string;
  adaptive: boolean;
  /** The words waiting to be asked, in order */
  words: PreloadedWord[];
  strikes: number;
  correctWords: number;
  /** Words answered before now (0 for a new run) */
  wordsCompleted: number;
  sessionScore: number;
  streak: number;
  hintsRemaining: number;
  /**
   * When the clock runs out, as a time on this device's clock (milliseconds),
   * or null for a game with no clock. For display: the server decides.
   */
  deadline: number | null;
  /** The strikes that end the game: three, or four for one granted a spare */
  strikeLimit: number;
}

/** Words asked for each time the queue runs low. */
export const BATCH_SIZE = 10;

/** A game fetched ahead of the click is handed over only while it is this fresh. */
const PREPARED_LIFETIME_MS = 5 * 60 * 1000;

/**
 * The server's deadline as a moment on this device's clock. The two clocks
 * need not agree: what is carried over is how long was left when the server
 * replied.
 */
export function localDeadline(endsAt?: string | null, serverNow?: string): number | null {
  if (!endsAt) return null;

  const end = Date.parse(endsAt);
  const server = serverNow ? Date.parse(serverNow) : NaN;
  if (Number.isNaN(end)) return null;

  return Number.isNaN(server) ? end : Date.now() + (end - server);
}

/**
 * Carry on the player's open run in a mode, or start a new one.
 * `userId` is the logged-in player's id, or undefined for a guest.
 */
export async function openGame(mode: string, userId?: number, options: GameOptions = {}): Promise<OpenedGame> {
  // The player's settings: an account's from the server, a guest's from this
  // device. Loaded alongside the check for an open run; they also decide the
  // sounds, so they are loaded even when a run is being carried on.
  const [found, settings] = await Promise.all([
    getCurrentGame(mode).catch(() => null),
    loadSettings(userId).catch(() => DEFAULT_SETTINGS),
  ]);

  // A run through another pack is not the one being asked for: a new one is
  // started, and the server closes the old one
  const open = found && mode === 'pack' && options.packKey && found.packKey !== options.packKey ? null : found;

  if (open) {
    let words = open.words;
    if (words.length === 0 && mode !== 'endless' && mode !== 'sprint') {
      // A game with a fixed list has nothing more to fetch
      throw new Error('That game has no words left');
    }
    if (words.length === 0) {
      // Every word sent so far was answered: fetch the next ones first
      words = (await fetchNextBatch({ gameId: open.gameId, batchSize: BATCH_SIZE })).words;
    }

    return {
      gameId: open.gameId,
      mode,
      adaptive: open.adaptive,
      words,
      strikes: open.strikes,
      correctWords: open.correctWords,
      wordsCompleted: open.wordsCompleted,
      sessionScore: open.sessionScore,
      streak: open.streak,
      hintsRemaining: open.hintsRemaining,
      deadline: localDeadline(open.endsAt, open.serverNow),
      strikeLimit: open.strikeLimit ?? 3,
    };
  }

  // The server works out who is playing from the login token. An account's
  // Word Categories and word length are already on the server; a guest's are
  // sent along from the device. The daily challenge takes none of it: it is
  // the same game for everyone.
  if (mode === 'pack' && !options.packKey) {
    throw new Error('No pack was chosen');
  }

  const started = mode === 'daily' || mode === 'placement'
    ? await startGame(mode)
    : mode === 'review'
      // An account's missed words are on the server; a guest's are on this device
      ? await startGame('review', userId ? {} : { senseIds: deviceMissedSenseIds() })
    : mode === 'pack'
      // A run brings the words not met first. An account's lexicon is on the server; a guest's is on this device.
      ? await startGame('pack', { packKey: options.packKey, ...(userId ? {} : guestPackProgress(options.packKey)) })
      : await startGame(mode, {
        difficulty: options.difficulty ?? settings.defaultDifficulty,
        durationSeconds: options.durationSeconds,
        ...(userId
          ? {}
          : {
              settings: { categories: settings.categories, wordLengthFilter: settings.wordLengthFilter },
              startBand: getGuestBand(),
            }),
      });

  return {
    gameId: started.gameId,
    mode,
    adaptive: started.adaptive ?? false,
    words: started.words,
    strikes: 0,
    correctWords: 0,
    wordsCompleted: 0,
    sessionScore: 0,
    streak: 0,
    hintsRemaining: started.hintsRemaining ?? 0,
    deadline: localDeadline(started.endsAt, started.serverNow),
    strikeLimit: 3,
  };
}

/**
 * What a guest's device knows of a pack's words, to send with a run of it:
 * the ones its lexicon has as known and as missed. The pack's words are the
 * ones the start screen was last given; without them the whole lexicon is
 * sent, and the server keeps what belongs to the pack.
 */
function guestPackProgress(packKey?: string): { knownSenseIds: number[]; missedSenseIds: number[] } {
  const pack = recallStart(undefined).packs.find(candidate => candidate.key === packKey);
  const { known, missed } = deviceWordStatuses(pack?.senseIds);
  return { knownSenseIds: known, missedSenseIds: missed };
}

interface Prepared {
  mode: string;
  userId: number | undefined;
  startedAt: number;
  game: Promise<OpenedGame>;
}

let prepared: Prepared | null = null;

function matches(candidate: Prepared | null, mode: string, userId?: number): candidate is Prepared {
  return !!candidate
    && candidate.mode === mode
    && candidate.userId === userId
    && Date.now() - candidate.startedAt < PREPARED_LIFETIME_MS;
}

/**
 * Begin fetching an endless game before the player has asked for it. Safe to
 * call as often as the pointer moves: one fetch is kept per player.
 */
export function prepareGame(mode: string, userId?: number): void {
  // A timed game's clock starts when it is created: never ahead of the player
  if (mode !== 'endless') return;
  if (matches(prepared, mode, userId)) return;

  const game = openGame(mode, userId);
  const mine: Prepared = { mode, userId, startedAt: Date.now(), game };
  prepared = mine;

  // A failed fetch is forgotten, so the game screen simply asks again
  game.catch(() => {
    if (prepared === mine) prepared = null;
  });
}

/**
 * The game to play: the one fetched ahead of the click if there is one, a
 * fresh fetch otherwise. A prepared game is handed over once.
 */
export function takeGame(mode: string, userId?: number, options: GameOptions = {}): Promise<OpenedGame> {
  if (matches(prepared, mode, userId)) {
    const ready = prepared.game;
    prepared = null;
    // If the early fetch failed after all, try once more now
    return ready.catch(() => openGame(mode, userId, options));
  }

  return openGame(mode, userId, options);
}

/**
 * Throw away a run that was fetched but never played, because the settings it
 * was made with have changed. A run the player has answered a word in is not
 * touched: new settings apply from their next run.
 */
export async function discardUntouchedRun(mode: string): Promise<void> {
  const stale = prepared;
  prepared = null;

  try {
    // Let an early fetch finish first, so the run it creates is seen below
    if (stale) await stale.game.catch(() => undefined);

    const open = await getCurrentGame(mode);
    if (open && open.wordsCompleted === 0) {
      await completeGame({ gameId: open.gameId, reason: 'quit' });
    }
  } catch {
    // Not being able to tidy up is harmless: the server stops offering an
    // unplayed run after half an hour, and closes it when the next one starts
  }
}

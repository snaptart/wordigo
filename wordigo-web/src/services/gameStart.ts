/**
 * Getting a game ready to play.
 *
 * Opening a game means carrying on the player's open run if they have one,
 * and otherwise starting a new one with their settings. That takes a few
 * requests, so the start screen begins it ahead of the click: as soon as the
 * pointer reaches a mode's card (or it gets keyboard focus, or a finger lands
 * on it), the game is fetched in the background, and the game screen picks up
 * whatever has arrived instead of asking again.
 *
 * Nothing is fetched merely by looking at the start screen, so visitors who
 * never play leave no games behind.
 */

import {
  startGame,
  getCurrentGame,
  fetchNextBatch,
  completeGame,
} from './api';
import { loadSettings, getGuestBand, DEFAULT_SETTINGS } from './settings';
import type { PreloadedWord } from '../types/index';

/** A game ready to be played, whether it was just started or is being carried on. */
export interface OpenedGame {
  gameId: number;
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
}

/** Words asked for each time the queue runs low. */
export const BATCH_SIZE = 10;

/** A game fetched ahead of the click is handed over only while it is this fresh. */
const PREPARED_LIFETIME_MS = 5 * 60 * 1000;

/**
 * Carry on the player's open run in a mode, or start a new one.
 * `userId` is the logged-in player's id, or undefined for a guest.
 */
export async function openGame(mode: string, userId?: number): Promise<OpenedGame> {
  // The player's settings: an account's from the server, a guest's from this
  // device. Loaded alongside the check for an open run; they also decide the
  // sounds, so they are loaded even when a run is being carried on.
  const [open, settings] = await Promise.all([
    getCurrentGame(mode).catch(() => null),
    loadSettings(userId).catch(() => DEFAULT_SETTINGS),
  ]);

  if (open) {
    let words = open.words;
    if (words.length === 0) {
      // Every word sent so far was answered: fetch the next ones first
      words = (await fetchNextBatch({ gameId: open.gameId, batchSize: BATCH_SIZE })).words;
    }

    return {
      gameId: open.gameId,
      adaptive: open.adaptive,
      words,
      strikes: open.strikes,
      correctWords: open.correctWords,
      wordsCompleted: open.wordsCompleted,
      sessionScore: open.sessionScore,
      streak: open.streak,
      hintsRemaining: open.hintsRemaining,
    };
  }

  // The server works out who is playing from the login token. An account's
  // Word Categories and word length are already on the server; a guest's are
  // sent along from the device.
  const started = await startGame(
    mode,
    settings.defaultDifficulty,
    userId
      ? {}
      : {
          settings: { categories: settings.categories, wordLengthFilter: settings.wordLengthFilter },
          startBand: getGuestBand(),
        }
  );

  return {
    gameId: started.gameId,
    adaptive: started.adaptive ?? false,
    words: started.words,
    strikes: 0,
    correctWords: 0,
    wordsCompleted: 0,
    sessionScore: 0,
    streak: 0,
    hintsRemaining: started.hintsRemaining ?? 0,
  };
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
 * Begin fetching a game before the player has asked for it. Safe to call as
 * often as the pointer moves: one fetch is kept per mode and player.
 */
export function prepareGame(mode: string, userId?: number): void {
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
export function takeGame(mode: string, userId?: number): Promise<OpenedGame> {
  if (matches(prepared, mode, userId)) {
    const ready = prepared.game;
    prepared = null;
    // If the early fetch failed after all, try once more now
    return ready.catch(() => openGame(mode, userId));
  }

  prepared = null;
  return openGame(mode, userId);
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
      await completeGame({ gameId: open.gameId, timeRemaining: 0, reason: 'quit' });
    }
  } catch {
    // Not being able to tidy up is harmless: the server stops offering an
    // unplayed run after half an hour, and closes it when the next one starts
  }
}

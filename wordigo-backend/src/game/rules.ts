/**
 * What one answer does to a game: strikes, streak, points, hints and (for an
 * adaptive game) the difficulty band.
 *
 * Pure. The game service loads the game, calls applyAnswer, and stores the
 * result; nothing here touches the database, so the rules can be tested on
 * their own.
 */

import { scoreWord, nextStreak, clampBand } from './scoring';
import { stepAdaptive } from './adaptive';

export const MAX_STRIKES = 3;
export const MAX_HINTS = 3;

/** What wordigo_history.wordigo_result holds for a right answer; 1-3 is the strike number. */
export const CORRECT_RESULT = 4;

/** The parts of a game that an answer can change. */
export interface GameSnapshot {
  /** Wrong answers so far */
  strikes: number;
  /** Strikes that end the game: three, or four for a game granted a spare one. Default three. */
  strikeLimit?: number;
  /** Winnow hints in hand (guests have none) */
  hintsRemaining: number;
  isGuest: boolean;
  /** Right answers in a row so far */
  streak: number;
  bestStreak: number;
  sessionScore: number;
  /** The band words are being drawn from */
  band: number;
  /** Whether that band follows the player's answers */
  adaptive: boolean;
  windowAnswers: number;
  windowCorrect: number;
}

export interface AnswerFacts {
  correct: boolean;
  /** The answer was shown before it was given */
  divulged: boolean;
  /** Winnow hints used on this word */
  hintsUsed: number;
  /** The word's own difficulty band */
  wordBand: number | null | undefined;
  /** Score multiplier for special words (default 1) */
  multiplier?: number;
}

export interface AnswerOutcome {
  /** Value for wordigo_history.wordigo_result */
  result: number;
  points: number;
  strikes: number;
  /** This answer was the last strike */
  struckOut: boolean;
  streak: number;
  bestStreak: number;
  hintsRemaining: number;
  sessionScore: number;
  band: number;
  /** The adaptive band moved with this answer */
  bandChanged: boolean;
  windowAnswers: number;
  windowCorrect: number;
}

export function applyAnswer(game: GameSnapshot, answer: AnswerFacts): AnswerOutcome {
  const strikeLimit = Math.max(MAX_STRIKES, game.strikeLimit ?? MAX_STRIKES);
  const strikes = answer.correct
    ? Math.max(0, game.strikes)
    : Math.min(Math.max(0, game.strikes) + 1, strikeLimit);

  const streak = nextStreak(game.streak, answer.correct, answer.divulged);

  const points = answer.correct
    ? scoreWord({
        band: answer.wordBand,
        streak,
        hintsUsed: answer.hintsUsed,
        divulged: answer.divulged,
        multiplier: answer.multiplier,
      })
    : 0;

  // Hints were taken from the game as they were used. A right answer earns
  // one back, up to the cap. Guests play without hints.
  let hintsRemaining = game.isGuest ? 0 : Math.min(MAX_HINTS, Math.max(0, game.hintsRemaining));
  if (answer.correct && !game.isGuest) {
    hintsRemaining = Math.min(hintsRemaining + 1, MAX_HINTS);
  }

  // A word whose answer was shown first tells us nothing about the player's
  // level, so for adaptive difficulty it counts as not known
  let band = clampBand(game.band);
  let windowAnswers = game.windowAnswers;
  let windowCorrect = game.windowCorrect;
  let bandChanged = false;

  if (game.adaptive) {
    const step = stepAdaptive(
      { band, answers: windowAnswers, correct: windowCorrect },
      answer.correct && !answer.divulged
    );
    band = step.state.band;
    windowAnswers = step.state.answers;
    windowCorrect = step.state.correct;
    bandChanged = step.changed;
  }

  return {
    // A wrong answer is recorded as its strike number, never as high as the value that means "right"
    result: answer.correct ? CORRECT_RESULT : Math.min(strikes, MAX_STRIKES),
    points,
    strikes,
    struckOut: strikes >= strikeLimit,
    streak,
    bestStreak: Math.max(game.bestStreak, streak),
    hintsRemaining,
    sessionScore: Math.max(0, game.sessionScore) + points,
    band,
    bandChanged,
    windowAnswers,
    windowCorrect,
  };
}

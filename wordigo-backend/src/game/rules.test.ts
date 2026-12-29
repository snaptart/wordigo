/**
 * Tests for what an answer does to a game. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyAnswer, GameSnapshot, AnswerFacts, MAX_STRIKES, MAX_HINTS, CORRECT_RESULT } from './rules';

const newGame = (overrides: Partial<GameSnapshot> = {}): GameSnapshot => ({
  strikes: 0,
  hintsRemaining: 3,
  isGuest: false,
  streak: 0,
  bestStreak: 0,
  sessionScore: 0,
  band: 3,
  adaptive: false,
  windowAnswers: 0,
  windowCorrect: 0,
  ...overrides,
});

const right = (overrides: Partial<AnswerFacts> = {}): AnswerFacts => ({
  correct: true, divulged: false, hintsUsed: 0, wordBand: 3, ...overrides,
});
const wrong = (overrides: Partial<AnswerFacts> = {}): AnswerFacts => ({
  correct: false, divulged: false, hintsUsed: 0, wordBand: 3, ...overrides,
});

/** Play a list of answers in order, feeding each outcome into the next. */
function play(start: GameSnapshot, answers: AnswerFacts[]) {
  let game = start;
  const outcomes = [];
  for (const answer of answers) {
    const outcome = applyAnswer(game, answer);
    outcomes.push(outcome);
    game = {
      ...game,
      strikes: outcome.strikes,
      hintsRemaining: outcome.hintsRemaining,
      streak: outcome.streak,
      bestStreak: outcome.bestStreak,
      sessionScore: outcome.sessionScore,
      band: outcome.band,
      windowAnswers: outcome.windowAnswers,
      windowCorrect: outcome.windowCorrect,
    };
  }
  return { game, outcomes, last: outcomes[outcomes.length - 1] };
}

test('a right answer scores, extends the streak and is not a strike', () => {
  const outcome = applyAnswer(newGame(), right());
  assert.equal(outcome.result, CORRECT_RESULT);
  assert.equal(outcome.points, 30);
  assert.equal(outcome.strikes, 0);
  assert.equal(outcome.streak, 1);
  assert.equal(outcome.sessionScore, 30);
  assert.equal(outcome.struckOut, false);
});

test('a wrong answer is a strike, scores nothing and ends the streak', () => {
  const outcome = applyAnswer(newGame({ streak: 6, bestStreak: 6, sessionScore: 200 }), wrong());
  assert.equal(outcome.result, 1);
  assert.equal(outcome.points, 0);
  assert.equal(outcome.strikes, 1);
  assert.equal(outcome.streak, 0);
  assert.equal(outcome.bestStreak, 6);
  assert.equal(outcome.sessionScore, 200);
});

test('the third wrong answer ends the game, and the result records which strike it was', () => {
  const { outcomes } = play(newGame(), [wrong(), right(), wrong(), wrong()]);
  assert.deepEqual(outcomes.map(o => o.result), [1, CORRECT_RESULT, 2, 3]);
  assert.deepEqual(outcomes.map(o => o.struckOut), [false, false, false, true]);
  assert.equal(outcomes[3].strikes, MAX_STRIKES);
});

test('strikes never go past three', () => {
  assert.equal(applyAnswer(newGame({ strikes: 3 }), wrong()).strikes, 3);
});

test('a right answer does not remove a strike', () => {
  assert.equal(applyAnswer(newGame({ strikes: 2 }), right()).strikes, 2);
});

test('guests and logged-in players score the same', () => {
  const answer = right({ wordBand: 4 });
  assert.equal(
    applyAnswer(newGame({ isGuest: true, hintsRemaining: 0, streak: 2 }), answer).points,
    applyAnswer(newGame({ isGuest: false, streak: 2 }), answer).points
  );
});

test("points follow the word's band, not the band the game is set to", () => {
  assert.equal(applyAnswer(newGame({ band: 1 }), right({ wordBand: 5 })).points, 50);
  assert.equal(applyAnswer(newGame({ band: 5 }), right({ wordBand: 1 })).points, 10);
});

test('the streak raises the value of each word in a run of right answers', () => {
  const { outcomes, game } = play(newGame(), [right(), right(), right(), wrong(), right()]);
  assert.deepEqual(outcomes.map(o => o.points), [30, 33, 36, 0, 30]);
  assert.equal(game.bestStreak, 3);
  assert.equal(game.sessionScore, 129);
});

test('a right answer earns a hint back, up to three; a wrong one does not', () => {
  assert.equal(applyAnswer(newGame({ hintsRemaining: 1 }), right()).hintsRemaining, 2);
  assert.equal(applyAnswer(newGame({ hintsRemaining: 3 }), right()).hintsRemaining, MAX_HINTS);
  assert.equal(applyAnswer(newGame({ hintsRemaining: 1 }), wrong()).hintsRemaining, 1);
});

test('guests never hold hints', () => {
  const guest = newGame({ isGuest: true, hintsRemaining: 0 });
  assert.equal(applyAnswer(guest, right()).hintsRemaining, 0);
  assert.equal(applyAnswer({ ...guest, hintsRemaining: 2 }, right()).hintsRemaining, 0);
});

test('hints used on the word lower its points', () => {
  assert.equal(applyAnswer(newGame(), right({ hintsUsed: 2 })).points, 15);
});

test('a divulged word scores nothing, ends the streak, and is not a strike', () => {
  const outcome = applyAnswer(newGame({ streak: 4, bestStreak: 4 }), right({ divulged: true }));
  assert.equal(outcome.points, 0);
  assert.equal(outcome.streak, 0);
  assert.equal(outcome.strikes, 0);
  assert.equal(outcome.result, CORRECT_RESULT);
});

test('a fixed-difficulty game never changes band', () => {
  const { game, outcomes } = play(newGame({ band: 2 }), Array.from({ length: 12 }, () => right()));
  assert.equal(game.band, 2);
  assert.ok(outcomes.every(o => !o.bandChanged));
  assert.equal(game.windowAnswers, 0);
});

test('an adaptive game steps up after five answers with four right, then starts a new window', () => {
  const { outcomes, game } = play(
    newGame({ adaptive: true, band: 2 }),
    [right(), right(), wrong(), right(), right(), right()]
  );
  assert.deepEqual(outcomes.map(o => o.bandChanged), [false, false, false, false, true, false]);
  assert.equal(game.band, 3);
  assert.equal(game.windowAnswers, 1);
  assert.equal(game.windowCorrect, 1);
});

test('an adaptive game steps down after a poor window', () => {
  const { game, last } = play(newGame({ adaptive: true, band: 4 }), [wrong(), right(), right(), right({ divulged: true }), right({ divulged: true })]);
  // Two unaided right answers of five: the divulged ones do not count as known
  assert.equal(game.band, 3);
  assert.equal(last.bandChanged, true);
});

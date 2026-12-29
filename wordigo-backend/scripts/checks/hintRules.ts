/**
 * Logged-in rule checks: hints, their effect on the score, and adaptive
 * difficulty. Played through the game service directly (no HTTP, no login) as
 * a fixture account.
 *
 *   npm run check:hints                 as the `testuser` fixture
 *   npm run check:hints -- claudetest1  as another test account
 *
 * Only ever runs as `testuser` or an account whose name starts `claudetest`
 * or `localtest`. It adds the games' points to that account and, for the
 * adaptive part, moves and then restores its adaptive band.
 */

import { prisma, section, check, note, run, questionRecord } from './support';
import {
  startGame,
  submitWordAnswer,
  winnowWord,
  divulgeWord,
  completeGame,
  fetchNextBatch,
  GameError,
} from '../../src/services/gameService';

const username = process.argv[2] || 'testuser';

async function statusOf(action: () => Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await action();
    return { status: 200, message: '' };
  } catch (error) {
    if (error instanceof GameError) return { status: error.status, message: error.message };
    throw error;
  }
}

run(async () => {
  if (!/^(testuser$|claudetest|localtest)/.test(username)) {
    console.log(`"${username}" is not a test account; not running.`);
    process.exit(3);
  }

  const user = await prisma.users.findUnique({ where: { username } });
  if (!user) {
    console.log(`No account called "${username}"; not running.`);
    process.exit(3);
  }
  const pointsBefore = user.total_points_all_time;

  const me = { userId: user.id, sessionId: 'session_hint_check' };
  // These checks walk through a game word by word, so they want one without a risk word in it
  const startWithoutRisk = async (difficulty: string) => {
    let started = await startGame({ difficulty, userId: user.id, sessionId: me.sessionId, timerEnabled: false });
    for (let attempt = 0; attempt < 12 && started.words.some(word => word.risk); attempt++) {
      await completeGame({ gameId: started.gameId, reason: 'quit' }, me);
      started = await startGame({ difficulty, userId: user.id, sessionId: me.sessionId, timerEnabled: false });
    }
    return started;
  };

  const game = await startWithoutRisk('medium');
  const { gameId, words } = game;
  const hintsLeft = async () => (await prisma.wordigo_games.findUniqueOrThrow({ where: { id: gameId } })).hints_remaining;

  section('Start');
  check('logged-in player starts with three hints', game.hintsRemaining === 3, game.hintsRemaining);
  check('medium is band 3 whatever the account prefers', game.band === 3 && game.adaptive === false, { band: game.band, adaptive: game.adaptive });

  section('Three hints on one word');
  const w0 = words[0];
  const q0 = await questionRecord(w0.historyId);
  const removed: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const result = await winnowWord({ gameId, historyId: w0.historyId }, me);
    removed.push(result.removedIndex);
    check(`hint ${i}: a wrong definition goes, ${3 - i} left`, result.removedIndex !== q0.correctIndex && result.removedIndex >= 0 && result.removedIndex <= 3 && result.hintsRemaining === 3 - i, result);
  }
  check('three different definitions were removed, never the right one', new Set(removed).size === 3 && !removed.includes(q0.correctIndex), { removed, correct: q0.correctIndex });
  let refusal = await statusOf(() => winnowWord({ gameId, historyId: w0.historyId }, me));
  check('a fourth hint is refused', refusal.status === 409, refusal);
  check('hint count on record is 0', (await hintsLeft()) === 0);
  let row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: w0.historyId } });
  check('the word records three hints used', row.hints_used === 3, row.hints_used);

  let answer = await submitWordAnswer({ gameId, historyId: w0.historyId, selectedIndex: q0.correctIndex }, me);
  check('right answer after three hints scores a quarter of the word, earns a hint back', answer.correct && answer.pointsEarned === Math.floor(10 * q0.band * 0.25) && answer.hintsRemaining === 1 && answer.streak === 1, answer);
  note(`points: ${answer.pointsEarned} (word "${w0.word}", band ${q0.band})`);

  section('Hint then wrong answer');
  const w1 = words[1];
  const q1 = await questionRecord(w1.historyId);
  const hint = await winnowWord({ gameId, historyId: w1.historyId }, me);
  check('hint spent', hint.hintsRemaining === 0 && hint.removedIndex !== q1.correctIndex, hint);
  answer = await submitWordAnswer({ gameId, historyId: w1.historyId, selectedIndex: (q1.correctIndex + 1) % 4 }, me);
  check('wrong answer: strike, no hint back, no points, streak over', !answer.correct && answer.strikes === 1 && answer.hintsRemaining === 0 && answer.pointsEarned === 0 && answer.streak === 0, answer);
  refusal = await statusOf(() => winnowWord({ gameId, historyId: w1.historyId }, me));
  check('no hint on a word already answered', refusal.status === 409, refusal);

  section('No hints');
  const w2 = words[2];
  const q2 = await questionRecord(w2.historyId);
  refusal = await statusOf(() => winnowWord({ gameId, historyId: w2.historyId }, me));
  check('no hints left: refused', refusal.status === 409 && /No hints left/.test(refusal.message), refusal);
  row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: w2.historyId } });
  check('the refused hint is not recorded on the word', row.hints_used === 0, row.hints_used);
  answer = await submitWordAnswer({ gameId, historyId: w2.historyId, selectedIndex: q2.correctIndex }, me);
  check('right answer without hints scores the full 10 x band, earns a hint back', answer.correct && answer.pointsEarned === 10 * q2.band && answer.hintsRemaining === 1, answer);

  section('One hint, and the streak');
  const w3 = words[3];
  const q3 = await questionRecord(w3.historyId);
  await winnowWord({ gameId, historyId: w3.historyId }, me);
  answer = await submitWordAnswer({ gameId, historyId: w3.historyId, selectedIndex: q3.correctIndex }, me);
  // Second right answer in a row (11 per band), one hint (three quarters)
  check('one hint on a streak of two: 11 x band, less a quarter', answer.pointsEarned === Math.floor(11 * q3.band * 0.75) && answer.streak === 2, answer);

  section('Hints cap at three');
  for (const index of [4, 5, 6]) {
    const word = words[index];
    answer = await submitWordAnswer({ gameId, historyId: word.historyId, selectedIndex: (await questionRecord(word.historyId)).correctIndex }, me);
  }
  check('three more right answers: hints stop at 3, streak at 5', answer.hintsRemaining === 3 && (await hintsLeft()) === 3 && answer.streak === 5, answer);
  check('fifth in a row scores 14 x band', answer.pointsEarned === 14 * (await questionRecord(words[6].historyId)).band, answer.pointsEarned);

  section('Divulge');
  const w7 = words[7];
  const q7 = await questionRecord(w7.historyId);
  const scoreBefore = answer.sessionScore;
  const entries = await divulgeWord({ gameId, historyId: w7.historyId }, me);
  // The right pick is the word itself in a classic question, the word the definition belongs to in
  // "which word is this?", and another word in "opposite" and "not a meaning"
  const rightEntry = entries.options[q7.correctIndex];
  const namesRightPick = w7.type === 'word'
    ? rightEntry.definition === w7.prompt
    : w7.type === 'definition'
      ? rightEntry.word.toLowerCase() === w7.word.toLowerCase()
      : rightEntry.word.toLowerCase() !== w7.word.toLowerCase();
  check('divulge names the right pick at the right position', namesRightPick && rightEntry.strategy === 'correct', { entry: rightEntry.word, word: w7.word, type: w7.type });
  answer = await submitWordAnswer({ gameId, historyId: w7.historyId, selectedIndex: q7.correctIndex }, me);
  check('divulged word scores nothing and ends the streak', answer.correct && answer.pointsEarned === 0 && answer.sessionScore === scoreBefore && answer.streak === 0, answer);

  section('Ownership');
  const w8 = words[8];
  for (const [who, caller] of [['a guest', { sessionId: 'session_hint_check' }], ['another account', { userId: user.id + 100000 }]] as const) {
    refusal = await statusOf(() => winnowWord({ gameId, historyId: w8.historyId }, caller));
    check(`${who} cannot use this game's hints`, refusal.status === 403, refusal);
  }
  check('hint count unchanged by refused callers', (await hintsLeft()) === 3);

  const results = await completeGame({ gameId, timeRemaining: 0, reason: 'quit' }, me);
  check('run banked', results.finalScore === scoreBefore && results.wordsCompleted === 8 && results.correctWords === 7 && results.bestStreak === 5 && results.missedWords.length === 1, results);
  let after = await prisma.users.findUniqueOrThrow({ where: { id: user.id } });
  check('all-time total went up by the run score, once', after.total_points_all_time === pointsBefore + results.finalScore, { before: pointsBefore, after: after.total_points_all_time, run: results.finalScore });

  section('Adaptive difficulty');
  const savedPreferences = await prisma.user_preferences.findUnique({ where: { user_id: user.id } });
  // Start from a known band: 2
  await prisma.user_preferences.upsert({
    where: { user_id: user.id },
    update: { adaptive_difficulty_data: { currentBand: 2, performanceHistory: [], adjustmentTimestamp: new Date() } },
    create: { user_id: user.id, adaptive_difficulty_data: { currentBand: 2, performanceHistory: [], adjustmentTimestamp: new Date() } },
  });

  const adaptive = await startWithoutRisk('adaptive');
  const adaptiveWords = adaptive.words;
  const adaptiveBands = (await Promise.all(adaptiveWords.map(w => questionRecord(w.historyId)))).map(q => q.band);
  check("an adaptive game starts at the account's band, with words from it", adaptive.adaptive === true && adaptive.band === 2 && adaptiveBands.every(band => band === 2), { band: adaptive.band, adaptiveBands });

  const play = async (index: number, right: boolean) => {
    const word = adaptiveWords[index];
    const q = await questionRecord(word.historyId);
    return submitWordAnswer({ gameId: adaptive.gameId, historyId: word.historyId, selectedIndex: right ? q.correctIndex : (q.correctIndex + 1) % 4 }, me);
  };

  const steps = [];
  for (const [index, right] of [[0, true], [1, true], [2, false], [3, true]] as const) {
    steps.push(await play(index, right));
  }
  check('four answers in: the band has not moved', steps.every(step => step.band === 2 && step.bandChanged === false), steps.map(step => step.band));
  const fifth = await play(4, true);
  check('fifth answer, four of five right: steps up to band 3', fifth.band === 3 && fifth.bandChanged === true, { band: fifth.band, changed: fifth.bandChanged });
  const stored = await prisma.user_preferences.findUniqueOrThrow({ where: { user_id: user.id } });
  check("the account's adaptive band is saved for the next game", (stored.adaptive_difficulty_data as any)?.currentBand === 3, stored.adaptive_difficulty_data);

  const batch = await fetchNextBatch({ gameId: adaptive.gameId, batchSize: 5 }, me);
  const batchBands = (await Promise.all(batch.words.map(w => questionRecord(w.historyId)))).map(q => q.band);
  // (A risk word, if the batch has one, is from the band above)
  check('the next words fetched are at the new band', batchBands.length === 5 && batch.words.every((word, i) => batchBands[i] === (word.risk ? 4 : 3)), batchBands);

  const sixth = await play(5, true);
  check('the answer after a move starts a new window: no second move', sixth.band === 3 && sixth.bandChanged === false, { band: sixth.band, changed: sixth.bandChanged });
  check("a band 2 word still scores as band 2 after the game has moved to 3", sixth.pointsEarned === (10 + sixth.streak - 1) * 2, { points: sixth.pointsEarned, streak: sixth.streak });

  const adaptiveResults = await completeGame({ gameId: adaptive.gameId, timeRemaining: 0, reason: 'quit' }, me);
  after = await prisma.users.findUniqueOrThrow({ where: { id: user.id } });
  check('adaptive run banked too', after.total_points_all_time === pointsBefore + results.finalScore + adaptiveResults.finalScore, { total: after.total_points_all_time });

  // Put the account's preferences back as they were
  if (savedPreferences) {
    await prisma.user_preferences.update({
      where: { user_id: user.id },
      data: { adaptive_difficulty_data: savedPreferences.adaptive_difficulty_data ?? undefined },
    });
  } else {
    await prisma.user_preferences.deleteMany({ where: { user_id: user.id } });
  }

  note(`games ${gameId} and ${adaptive.gameId}; ${username} +${results.finalScore + adaptiveResults.finalScore} points`);
});

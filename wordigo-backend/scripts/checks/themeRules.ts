/**
 * Rule checks for the themed runs: what each theme's words are, that a run
 * asks one word per meaning and moves the player forward through the theme,
 * and that progress and completion follow the personal lexicon, for a guest
 * and for an account.
 *
 *   npm run check:themes                                   the themes' word lists, and a guest (http://localhost:3000/api)
 *   npm run check:themes -- localtest1                     also the account side
 *   npm run check:themes -- localtest1 http://localhost:3000/api
 *   npm run check:themes -- --lists                        only print each theme's word list (reads only, no API needed)
 *
 * The guest is played over HTTP against a running API, the way a browser
 * plays: its lexicon is kept here in the script, as a device keeps it, and
 * sent with each run. The account part is played through the services
 * directly (no login) and only ever as `testuser` or an account whose name
 * starts `claudetest` or `localtest`. So that it starts from nothing each
 * time, it first deletes that account's own answers to the words of the one
 * theme it plays; it adds a few games to that account.
 *
 * The script and the API must use the same database.
 */

import { prisma, section, check, note, run, questionRecord } from './support';
import { startGame, submitWordAnswer, completeGame } from '../../src/services/gameService';
import { getLexicon, getWordStatuses } from '../../src/services/lexiconService';
import { getPackWords, listPacks, resolvePackWords, ResolvedPackWord } from '../../src/services/packService';
import { THEME_PACKS, MIN_PACK_WORDS, PACK_RUN_LENGTH, PackRoot } from '../../src/packs';
import { WordStatus, packProgress } from '../../src/game/packRun';
import { retiredWordIn } from '../../src/questionBank/retiredWords';

const args = process.argv.slice(2);
const listsOnly = args.includes('--lists');
const base = args.find(arg => arg.startsWith('http')) || 'http://localhost:3000/api';
const username = args.find(arg => !arg.startsWith('http') && !arg.startsWith('--'));

/** The theme the guest plays: it has spelling variants and synonyms, so "one word per meaning" has something to do. */
const GUEST_THEME = 'deceivers';
/** The theme the account plays: a small one, so it can be played to the end. */
const ACCOUNT_THEME = 'faultfinding';

async function call(method: 'GET' | 'POST', path: string, sessionId: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Session-Id': sessionId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: any = await response.json().catch(() => ({}));
  return { status: response.status, data: json.data, text: JSON.stringify(json) };
}

/** How many synsets a concept's description picks out. It should be exactly one. */
async function conceptsMatching(root: PackRoot): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(DISTINCT sy.synsetid)::int AS n
       FROM words w JOIN senses s ON s.wordid = w.wordid JOIN synsets sy ON sy.synsetid = s.synsetid
      WHERE w.lemma = $1 AND sy.pos = $2 AND position($3 in sy.definition) > 0`,
    root.lemma, root.pos, root.definitionIncludes
  );
  return rows[0]?.n ?? 0;
}

/** The sense each issued word of a game is about, in the order issued. */
async function sensesOf(gameId: number, words: Array<{ historyId: number }>): Promise<number[]> {
  const rows = await prisma.wordigo_history.findMany({ where: { wordigoGameID: gameId } });
  const byHistory = new Map(rows.map(row => [row.wordigoHistoryID, row.senseid]));
  return words.map(word => byHistory.get(word.historyId) ?? -1);
}

/**
 * What a run should be made of, given the lexicon: how many of its words are
 * not met, missed and known. Not met first, then missed, then known, one word
 * to a meaning.
 */
function expectedMix(words: ResolvedPackWord[], lexicon: Map<number, WordStatus>) {
  const best = new Map<number, number>(); // meaning -> the most-needed kind among its words (0 not met, 1 missed, 2 known)
  for (const word of words) {
    const status = lexicon.get(word.senseId);
    const kind = status === undefined ? 0 : status === 'missed' ? 1 : 2;
    best.set(word.synsetId, Math.min(best.get(word.synsetId) ?? 2, kind));
  }
  const counts = [0, 0, 0];
  for (const kind of best.values()) counts[kind]++;
  const unmet = Math.min(PACK_RUN_LENGTH, counts[0]);
  const missed = Math.min(PACK_RUN_LENGTH - unmet, counts[1]);
  const known = Math.min(PACK_RUN_LENGTH - unmet - missed, counts[2]);
  return { unmet, missed, known, length: unmet + missed + known };
}

function actualMix(senseIds: number[], lexicon: Map<number, WordStatus>) {
  const mix = { unmet: 0, missed: 0, known: 0, length: senseIds.length };
  for (const senseId of senseIds) {
    const status = lexicon.get(senseId);
    if (status === undefined) mix.unmet++;
    else if (status === 'missed') mix.missed++;
    else mix.known++;
  }
  return mix;
}

const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

run(async () => {
  const stamp = Date.now();

  // ------------------------------------------------------------ the themes and their words

  section('The themes');
  const wordsByTheme = new Map<string, ResolvedPackWord[]>();
  for (const pack of THEME_PACKS) {
    const words = await getPackWords(pack.key);
    wordsByTheme.set(pack.key, words);
    const meanings = new Set(words.map(word => word.synsetId)).size;

    note('');
    note(`${pack.headword} (${pack.key}): ${words.length} words, ${meanings} meanings`);
    note(`  : ${pack.definition}`);
    note(`  ${words.map(word => word.word).sort().join(', ')}`);
    if (listsOnly) continue;

    check(`${pack.key}: enough words to be offered`, words.length >= MIN_PACK_WORDS, words.length);
    check(`${pack.key}: every word is asked once`, new Set(words.map(word => word.senseId)).size === words.length);
    const retired = words.filter(word => retiredWordIn(word.word)).map(word => word.word);
    check(`${pack.key}: no retired word`, retired.length === 0, retired);

    for (const root of pack.roots ?? []) {
      const found = await conceptsMatching(root);
      check(`${pack.key}: "${root.lemma}" picks out one concept`, found === 1, { found, definitionIncludes: root.definitionIncludes });
    }

    // What the theme leaves out must be there to leave out: a misspelt exclusion would silently do nothing
    if (pack.without || pack.withoutWords) {
      const unpruned = await resolvePackWords({ ...pack, without: undefined, withoutWords: undefined });
      const kept = new Set(words.map(word => word.senseId));
      for (const root of pack.without ?? []) {
        const found = await conceptsMatching(root);
        const alone = await resolvePackWords({ ...pack, without: [root], withoutWords: undefined });
        check(`${pack.key}: leaving out "${root.lemma}" picks out one concept and removes words`, found === 1 && alone.length < unpruned.length, { found, removed: unpruned.length - alone.length });
      }
      for (const word of pack.withoutWords ?? []) {
        check(`${pack.key}: "${word}" would be in the theme, and is left out`, unpruned.some(entry => entry.word === word) && !words.some(entry => entry.word === word));
      }
      note(`  left out: ${unpruned.filter(entry => !kept.has(entry.senseId)).map(entry => entry.word).sort().join(', ')}`);
    }
  }
  if (listsOnly) return;

  check('there are eleven themes', THEME_PACKS.length === 11, THEME_PACKS.length);

  // ------------------------------------------------------------ a guest

  section('A guest: the list of themes');
  const guest = `session_themes_${stamp}`;
  let r = await call('GET', '/packs', guest);
  const listed: any[] = r.data?.packs ?? [];
  check('every theme is listed, none locked', r.status === 200 && THEME_PACKS.every(pack => listed.some(entry => entry.key === pack.key && entry.locked === false)), listed.map(entry => entry.key));
  check('each comes with its words, for the device to count its progress against', listed.every(entry => Array.isArray(entry.senseIds) && entry.senseIds.length === entry.words && entry.words >= MIN_PACK_WORDS));
  check('a guest is told nothing of what it knows: its lexicon is on the device', listed.every(entry => entry.known === undefined));
  check('a run is as long as the theme has meanings for, up to twenty', listed.every(entry => {
    const words = wordsByTheme.get(entry.key) ?? [];
    return entry.runLength === Math.min(PACK_RUN_LENGTH, new Set(words.map(word => word.synsetId)).size);
  }), listed.map(entry => `${entry.key} ${entry.runLength}`));

  section(`A guest plays "${GUEST_THEME}" to the end`);
  const theme = wordsByTheme.get(GUEST_THEME)!;
  const themeIds = theme.map(word => word.senseId);
  const meaningOf = new Map(theme.map(word => [word.senseId, word.synsetId]));
  const wordOf = new Map(theme.map(word => [word.senseId, word.word]));
  const sharedMeanings = theme.length - new Set(theme.map(word => word.synsetId)).size;
  note(`${theme.length} words; ${sharedMeanings} of them share a meaning with another`);

  // The device's lexicon, as this script keeps it
  const device = new Map<number, WordStatus>();
  const sent = () => ({
    knownSenseIds: themeIds.filter(id => device.get(id) === 'known'),
    missedSenseIds: themeIds.filter(id => device.get(id) === 'missed'),
  });

  /** Play one run as the guest. `miss` says which of its words (by position) to get wrong. Returns what was asked. */
  const guestRun = async (miss: number[] = []) => {
    const expected = expectedMix(theme, device);
    const before = new Map(device);
    const started = await call('POST', '/game/start', guest, { mode: 'pack', packKey: GUEST_THEME, sessionId: guest, ...sent() });
    const words: any[] = started.data?.words ?? [];
    const senses = await sensesOf(started.data?.gameId, words);
    let last: any = null;
    for (let i = 0; i < words.length; i++) {
      const record = await questionRecord(words[i].historyId);
      const wrong = miss.includes(i);
      last = await call('POST', '/game/submit-word', guest, {
        gameId: started.data.gameId,
        historyId: words[i].historyId,
        selectedIndex: wrong ? (record.correctIndex + 1) % 4 : record.correctIndex,
      });
      device.set(senses[i], wrong ? 'missed' : 'known');
    }
    return { status: started.status, words, senses, expected, mix: actualMix(senses, before), before, results: last?.data?.gameResults };
  };

  const first = await guestRun();
  check('the first run starts, with twenty words', first.status === 200 && first.words.length === PACK_RUN_LENGTH, first.words.length);
  check('every word is one of the theme\'s', first.senses.every(id => meaningOf.has(id)));
  check('no meaning comes up twice', new Set(first.senses.map(id => meaningOf.get(id))).size === first.senses.length, first.senses.map(id => wordOf.get(id)));
  check('easiest first', first.words.every((word, i) => i === 0 || first.words[i - 1].band <= word.band), first.words.map(word => word.band));
  check('its last word ends the run, and the results name the theme', first.results?.pack?.key === GUEST_THEME && typeof first.results.pack.headword === 'string' && first.results.pack.words === theme.length, first.results?.pack && { ...first.results.pack, senseIds: undefined });
  check('the results carry the theme\'s words, and no count: a guest\'s device does the counting', same(first.results?.pack?.senseIds, themeIds) && first.results.pack.known === undefined);
  check('the device now knows twenty of them', packProgress(themeIds, device).known === PACK_RUN_LENGTH, packProgress(themeIds, device));

  const second = await guestRun([0, 1]);
  // New words first. A theme with fewer than forty meanings has fewer than twenty new ones to give by its
  // second run (a meaning is asked once a run), and the run is made up to twenty with words already known.
  note(`the second run: ${second.mix.unmet} words not met before, ${second.mix.known} already known`);
  check('the second run brings new words: every meaning that has one the guest has not met', second.mix.unmet === second.expected.unmet && second.mix.unmet > 0, { asked: second.mix, expected: second.expected });
  check('a word already known is only there to make up the twenty', same(second.mix, second.expected) && (second.mix.known === 0 || second.mix.unmet + second.mix.missed < PACK_RUN_LENGTH), { asked: second.mix, expected: second.expected });
  check('no meaning comes up twice in it either', new Set(second.senses.map(id => meaningOf.get(id))).size === second.senses.length);
  const missedIds = [second.senses[0], second.senses[1]];

  // Keep playing until nothing is left unmet or missed
  let runs = 2;
  let mixedRunsRight = true;
  let detail: unknown;
  let missedCameBack = false;
  while (packProgress(themeIds, device).known < theme.length && runs < 12) {
    const next = await guestRun();
    runs++;
    if (!same(next.mix, next.expected)) { mixedRunsRight = false; detail = { run: runs, asked: next.mix, expected: next.expected }; }
    if (new Set(next.senses.map(id => meaningOf.get(id))).size !== next.senses.length) { mixedRunsRight = false; detail = { run: runs, repeatedMeaning: true }; }
    if (missedIds.every(id => next.senses.includes(id))) missedCameBack = true;
  }
  check('every later run is made the same way: not met first, then missed, then known', mixedRunsRight, detail);
  check('the two words got wrong came back once the new words ran out', missedCameBack);
  const done = packProgress(themeIds, device);
  check(`after ${runs} runs every word is known: the theme is complete`, done.complete && done.known === theme.length, done);

  const refresher = await guestRun();
  check('a complete theme can still be played, as a refresher', refresher.status === 200 && refresher.words.length === refresher.expected.length && refresher.mix.known === refresher.words.length, refresher.mix);

  const slip = await guestRun([0]);
  const slipped = slip.senses[0];
  check('a miss makes the word not known again, and the theme incomplete', packProgress(themeIds, device).known === theme.length - 1 && !packProgress(themeIds, device).complete, packProgress(themeIds, device));
  const after = await guestRun();
  check('the next run asks that word', after.senses.includes(slipped), wordOf.get(slipped));
  check('and getting it right completes the theme again', packProgress(themeIds, device).complete);

  // What the device sends is checked, not trusted
  r = await call('POST', '/game/start', `${guest}_b`, { mode: 'pack', packKey: GUEST_THEME, sessionId: `${guest}_b`, knownSenseIds: 'everything', missedSenseIds: [1, -5, 'x', null] });
  check('nonsense in place of the device\'s lexicon is ignored: the run starts as for a new player', r.status === 200 && r.data.words.length === PACK_RUN_LENGTH, r.status);
  await call('POST', '/game/complete', `${guest}_b`, { gameId: r.data?.gameId, reason: 'quit' });

  // ------------------------------------------------------------ an account

  if (!username) {
    note('');
    note('No test account given: the account checks were not run.');
    return;
  }
  if (!/^(testuser$|claudetest|localtest)/.test(username)) {
    console.log(`"${username}" is not a test account; not running the account checks.`);
    process.exit(3);
  }
  const user = await prisma.users.findUnique({ where: { username } });
  if (!user) {
    console.log(`No account called "${username}"; not running the account checks.`);
    process.exit(3);
  }

  section(`Signed in as ${username}: "${ACCOUNT_THEME}"`);
  const me = { userId: user.id, sessionId: `session_themes_account_${stamp}` };
  const mine = wordsByTheme.get(ACCOUNT_THEME)!;
  const mineIds = mine.map(word => word.senseId);
  const myMeaning = new Map(mine.map(word => [word.senseId, word.synsetId]));

  // Start from nothing: forget this test account's own answers to this theme's words
  const forgotten = await prisma.wordigo_history.deleteMany({
    where: { userID: user.id, OR: [{ senseid: { in: mineIds } }, { promptSenseId: { in: mineIds } }] },
  });
  note(`${forgotten.count} earlier answers of this account to the theme's words were removed`);

  const card = async () => (await listPacks(user.id)).find(entry => entry.key === ACCOUNT_THEME)!;
  let mine0 = await card();
  check('the card starts at nothing known', mine0.known === 0 && mine0.words === mine.length, { known: mine0.known, words: mine0.words });

  /** Play one run as the account, through the services. */
  const accountRun = async (miss: number[] = []) => {
    const before = await getWordStatuses(user.id, mineIds);
    const expected = expectedMix(mine, before);
    const game = await startGame({ difficulty: 'pack', mode: 'pack', packKey: ACCOUNT_THEME, userId: user.id, sessionId: me.sessionId });
    const senses = await sensesOf(game.gameId, game.words);
    let last: any = null;
    for (let i = 0; i < game.words.length; i++) {
      const record = await questionRecord(game.words[i].historyId);
      last = await submitWordAnswer({
        gameId: game.gameId,
        historyId: game.words[i].historyId,
        selectedIndex: miss.includes(i) ? (record.correctIndex + 1) % 4 : record.correctIndex,
      }, me);
    }
    const results = last?.gameResults ?? await completeGame({ gameId: game.gameId, reason: 'quit' }, me);
    return { game, senses, expected, mix: actualMix(senses, before), results };
  };

  const one = await accountRun([0]);
  check('the first run is all words not met, one to a meaning, easiest first',
    same(one.mix, one.expected) && one.mix.unmet === one.senses.length
    && new Set(one.senses.map(id => myMeaning.get(id))).size === one.senses.length
    && one.game.words.every((word, i) => i === 0 || one.game.words[i - 1].band <= word.band),
    { asked: one.mix, expected: one.expected });
  check('the results name the theme and say how many words are now known', one.results?.pack?.key === ACCOUNT_THEME && one.results.pack.known === one.senses.length - 1 && one.results.pack.words === mine.length, one.results?.pack && { ...one.results.pack, senseIds: undefined });
  mine0 = await card();
  check('the card says the same', mine0.known === one.senses.length - 1, mine0.known);
  const lexicon = await getLexicon(user.id, { filter: 'known', limit: 100 });
  const knownInLexicon = lexicon.words.filter(word => mineIds.includes(word.senseId)).length;
  check('and it is the lexicon\'s own count of the theme\'s words', knownInLexicon === mine0.known || lexicon.pagination.total > 100, { lexicon: knownInLexicon, card: mine0.known });

  let accountRuns = 1;
  let accountRunsRight = true;
  let accountDetail: unknown;
  while (((await card()).known ?? 0) < mine.length && accountRuns < 12) {
    const next = await accountRun();
    accountRuns++;
    if (!same(next.mix, next.expected)) { accountRunsRight = false; accountDetail = { run: accountRuns, asked: next.mix, expected: next.expected }; }
  }
  check('every run is made the same way: not met first, then missed, then known', accountRunsRight, accountDetail);
  const finished = await card();
  check(`after ${accountRuns} runs the theme is complete`, finished.known === mine.length, { known: finished.known, words: mine.length });

  const again = await accountRun([0]);
  check('it can still be played; a miss makes it incomplete again', again.senses.length > 0 && again.results?.pack?.known === mine.length - 1, again.results?.pack?.known);
  const back = await accountRun();
  check('the next run asks the word that was missed, and getting it right completes the theme again', back.senses.includes(again.senses[0]) && back.results?.pack?.known === mine.length, back.results?.pack?.known);
});

/**
 * Tests for a themed run's rules: which words a run asks, in what order, and
 * how progress through a pack is counted. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PackWord, WordStatus, choosePackRun, packProgress, statusesFromDevice, MAX_DEVICE_STATUS_IDS } from './packRun';
import { THEME_PACKS, ALL_PACKS, PACK_RUN_LENGTH, findPack } from '../packs';

/** A small seeded generator, so a failing case can be repeated. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` words, each its own meaning, bands cycling 1 to 5. Sense ids start at `from`. */
function plainWords(count: number, from: number = 1): PackWord[] {
  return Array.from({ length: count }, (_, i) => ({ senseId: from + i, synsetId: 1000 + from + i, band: (i % 5) + 1 }));
}

const statuses = (entries: Array<[number, WordStatus]>) => new Map<number, WordStatus>(entries);

// --- One word per meaning ---

test('a run asks at most one word for any one meaning', () => {
  // Four spellings of one word (one meaning), five of another, and thirty words on their own
  const words: PackWord[] = [
    ...[1, 2, 3, 4].map(senseId => ({ senseId, synsetId: 500, band: 3 })),      // emir, amir, ameer, emeer
    ...[5, 6, 7, 8, 9].map(senseId => ({ senseId, synsetId: 501, band: 4 })),   // borscht and its spellings
    ...plainWords(30, 10),
  ];

  for (let seed = 1; seed <= 200; seed++) {
    const run = choosePackRun(words, new Map(), 20, seeded(seed));
    const meanings = run.map(word => word.synsetId);
    assert.equal(new Set(meanings).size, run.length, `seed ${seed}: a meaning came up twice`);
    assert.equal(new Set(run.map(word => word.senseId)).size, run.length, `seed ${seed}: a word came up twice`);
    assert.equal(run.length, 20, `seed ${seed}`);
  }
});

test('a pack with fewer meanings than a run has places gives a shorter run, not a repeated meaning', () => {
  // Twelve words but only three meanings
  const words: PackWord[] = Array.from({ length: 12 }, (_, i) => ({ senseId: i + 1, synsetId: 700 + (i % 3), band: 2 }));
  const run = choosePackRun(words, new Map(), 20, seeded(4));
  assert.equal(run.length, 3);
  assert.equal(new Set(run.map(word => word.synsetId)).size, 3);
});

test('of the words for one meaning, the one the player most needs is the one asked', () => {
  // One meaning, three spellings: one known, one missed, one not met
  const words: PackWord[] = [
    { senseId: 1, synsetId: 500, band: 3 },
    { senseId: 2, synsetId: 500, band: 3 },
    { senseId: 3, synsetId: 500, band: 3 },
    ...plainWords(5, 10),
  ];
  for (let seed = 1; seed <= 50; seed++) {
    const run = choosePackRun(words, statuses([[1, 'known'], [2, 'missed']]), 20, seeded(seed));
    assert.ok(run.some(word => word.senseId === 3), `seed ${seed}: the spelling not met`);
    assert.ok(!run.some(word => word.senseId === 1 || word.senseId === 2), `seed ${seed}`);
  }
  // Once that one is known too, the missed spelling is the one asked
  for (let seed = 1; seed <= 50; seed++) {
    const run = choosePackRun(words, statuses([[1, 'known'], [2, 'missed'], [3, 'known']]), 20, seeded(seed));
    assert.ok(run.some(word => word.senseId === 2), `seed ${seed}: the spelling last got wrong`);
  }
});

// --- The order: not met, then missed, then known ---

test('words not met come before words missed, and those before words known', () => {
  const words = plainWords(60);
  // 1-25 known, 26-40 missed, 41-60 not met
  const lexicon = statuses([
    ...Array.from({ length: 25 }, (_, i): [number, WordStatus] => [i + 1, 'known']),
    ...Array.from({ length: 15 }, (_, i): [number, WordStatus] => [i + 26, 'missed']),
  ]);

  for (let seed = 1; seed <= 100; seed++) {
    const run = choosePackRun(words, lexicon, 20, seeded(seed));
    // Twenty words not met are available, so the run is exactly those
    assert.deepEqual(run.map(word => word.senseId).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 41), `seed ${seed}`);
  }

  // With only eight left unmet: those eight, then twelve of the missed, and none of the known
  const fewLeft = new Map(lexicon);
  for (let id = 41; id <= 52; id++) fewLeft.set(id, 'known');
  for (let seed = 1; seed <= 100; seed++) {
    const ids = choosePackRun(words, fewLeft, 20, seeded(seed)).map(word => word.senseId);
    assert.equal(ids.filter(id => id >= 53).length, 8, `seed ${seed}: every word not met`);
    assert.equal(ids.filter(id => id >= 26 && id <= 40).length, 12, `seed ${seed}: the rest from the missed`);
    assert.equal(ids.filter(id => fewLeft.get(id) === 'known').length, 0, `seed ${seed}: none known`);
  }
});

test('a pack that is all known can still be played, as a refresher', () => {
  const words = plainWords(48);
  const allKnown = statuses(words.map((word): [number, WordStatus] => [word.senseId, 'known']));
  const run = choosePackRun(words, allKnown, 20, seeded(2));
  assert.equal(run.length, 20);
  assert.equal(packProgress(words.map(word => word.senseId), allKnown).complete, true);
});

test('a second run brings new words until the pack runs out of them', () => {
  const words = plainWords(48);
  const lexicon = new Map<number, WordStatus>();
  const asked: number[][] = [];

  for (let runNumber = 0; runNumber < 3; runNumber++) {
    const run = choosePackRun(words, lexicon, 20, seeded(runNumber + 1));
    asked.push(run.map(word => word.senseId));
    for (const word of run) lexicon.set(word.senseId, 'known');
  }

  // 20 new, 20 new, then the last 8 new with 12 from those already known
  assert.equal(asked[1].filter(id => asked[0].includes(id)).length, 0, 'the second run repeats nothing');
  assert.equal(asked[2].filter(id => !asked[0].includes(id) && !asked[1].includes(id)).length, 8);
  assert.equal(packProgress(words.map(word => word.senseId), lexicon).known, 48);
});

test('within a run the order is easiest first, whatever the reason each word was chosen', () => {
  const words = plainWords(60);
  const lexicon = statuses([[1, 'known'], [2, 'missed'], [3, 'known'], [7, 'missed']]);

  for (let seed = 1; seed <= 100; seed++) {
    const bands = choosePackRun(words, lexicon, 20, seeded(seed)).map(word => word.band);
    assert.deepEqual(bands, bands.slice().sort((a, b) => a - b), `seed ${seed}`);
  }

  // A run that mixes all three kinds is still in band order, not grouped by kind
  const few = plainWords(6);
  const mixed = choosePackRun(few, statuses([[1, 'known'], [2, 'missed']]), 6, seeded(1));
  assert.deepEqual(mixed.map(word => word.band), [1, 1, 2, 3, 4, 5]);
});

test('which words of a group are picked varies from run to run', () => {
  const words = plainWords(60);
  const first = choosePackRun(words, new Map(), 20, seeded(1)).map(word => word.senseId).join();
  const second = choosePackRun(words, new Map(), 20, seeded(2)).map(word => word.senseId).join();
  assert.notEqual(first, second);
});

// --- Progress ---

test('progress counts the words whose last answer was right, as the lexicon does', () => {
  const ids = [1, 2, 3, 4, 5];
  assert.deepEqual(packProgress(ids, new Map()), { words: 5, known: 0, complete: false });
  assert.deepEqual(packProgress(ids, statuses([[1, 'known'], [2, 'missed'], [3, 'known']])), { words: 5, known: 2, complete: false });
  // Words known that are not in the pack count for nothing
  assert.deepEqual(packProgress(ids, statuses([[1, 'known'], [99, 'known']])), { words: 5, known: 1, complete: false });

  const all = statuses(ids.map((id): [number, WordStatus] => [id, 'known']));
  assert.deepEqual(packProgress(ids, all), { words: 5, known: 5, complete: true });
});

test('a later miss makes a word not known again, and the pack incomplete', () => {
  const ids = [1, 2, 3];
  const lexicon = statuses(ids.map((id): [number, WordStatus] => [id, 'known']));
  assert.equal(packProgress(ids, lexicon).complete, true);

  lexicon.set(2, 'missed');
  assert.deepEqual(packProgress(ids, lexicon), { words: 3, known: 2, complete: false });
  // ...and the next run asks it before the ones still known
  const words: PackWord[] = ids.map(senseId => ({ senseId, synsetId: 100 + senseId, band: 3 }));
  for (let seed = 1; seed <= 20; seed++) {
    assert.equal(choosePackRun(words, lexicon, 1, seeded(seed))[0].senseId, 2, `seed ${seed}`);
  }
});

test('if the pack\'s word list changes, progress is counted against the new list', () => {
  const lexicon = statuses([[1, 'known'], [2, 'known'], [3, 'known']]);
  assert.equal(packProgress([1, 2, 3], lexicon).complete, true);
  // A word joins the pack: no longer complete
  assert.deepEqual(packProgress([1, 2, 3, 4], lexicon), { words: 4, known: 3, complete: false });
  // A word leaves it (it was retired, say): the rest still counts
  assert.deepEqual(packProgress([1, 3], lexicon), { words: 2, known: 2, complete: true });
  // An empty pack is not "complete"
  assert.equal(packProgress([], lexicon).complete, false);
});

// --- What a guest's device sends ---

test('a guest\'s device says which of the pack\'s words it knows and has missed', () => {
  const pack = [10, 11, 12, 13];
  const sent = statusesFromDevice(pack, [10, 11], [12]);
  assert.deepEqual(Array.from(sent).sort(), [[10, 'known'], [11, 'known'], [12, 'missed']]);

  // Anything that is not one of the pack's words, or not a sense id at all, is ignored
  assert.deepEqual(Array.from(statusesFromDevice(pack, [10, 99, -1, 1.5, '11', null], 'nonsense')), [[10, 'known']]);
  assert.equal(statusesFromDevice(pack, undefined, undefined).size, 0);
  // A word sent as both is taken as missed: the run may repeat a word, it will not skip one
  assert.equal(statusesFromDevice(pack, [10], [10]).get(10), 'missed');
  // A flood of ids is cut off
  const many = Array.from({ length: MAX_DEVICE_STATUS_IDS * 3 }, () => 10);
  assert.equal(statusesFromDevice(pack, many, []).size, 1);
});

// --- The packs themselves ---

test('there are eleven themed runs, each with a name, a definition and a concept of its own', () => {
  assert.equal(THEME_PACKS.length, 11);
  assert.deepEqual(
    THEME_PACKS.map(pack => pack.key),
    ['nonsense', 'walking', 'talking', 'winds', 'sounds', 'deceivers', 'spirits', 'land', 'amounts', 'faultfinding', 'insults']
  );
  assert.equal(new Set(ALL_PACKS.map(pack => pack.key)).size, ALL_PACKS.length, 'a key is used twice');
  assert.equal(PACK_RUN_LENGTH, 20);

  for (const pack of THEME_PACKS) {
    assert.equal(pack.kind, 'theme', pack.key);
    assert.equal(pack.premium, true, `${pack.key}: marked as one of the subscription's themed lists`);
    assert.ok(pack.headword.length > 0 && pack.definition.length > 20, pack.key);
    assert.ok((pack.roots ?? []).length > 0, pack.key);
    for (const root of [...(pack.roots ?? []), ...(pack.without ?? [])]) {
      assert.ok(['n', 'v', 'a', 'r'].includes(root.pos), `${pack.key}: ${root.lemma}`);
      assert.ok(root.definitionIncludes.length >= 8, `${pack.key}: ${root.lemma} needs enough of the definition to pick one meaning`);
    }
    for (const word of pack.withoutWords ?? []) assert.equal(word, word.toLowerCase(), `${pack.key}: ${word}`);
    assert.equal(findPack(pack.key), pack);
  }
});

test('the four first themes are as they were: one concept each, nothing left out', () => {
  for (const key of ['nonsense', 'walking', 'talking', 'winds']) {
    const pack = findPack(key)!;
    assert.equal(pack.without, undefined, key);
    assert.equal(pack.withoutWords, undefined, key);
  }
  assert.deepEqual(findPack('nonsense')!.roots, [{ lemma: 'nonsense', pos: 'n', definitionIncludes: 'convey no meaning' }]);
  assert.deepEqual(findPack('walking')!.roots, [{ lemma: 'walk', pos: 'v', definitionIncludes: "use one's feet" }]);
  assert.equal(findPack('talking')!.roots!.length, 2);
  assert.deepEqual(findPack('winds')!.roots, [{ lemma: 'wind', pos: 'n', definitionIncludes: 'air moving' }]);
});

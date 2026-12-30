/**
 * Pack Service
 *
 * Works out which of the bank's words belong to each pack (see src/packs),
 * lists the packs a player can start, and says how far through each a player
 * has got.
 *
 * A themed pack's words are every bank question filed under the pack's
 * concept in WordNet, however far down, less whatever the pack says to leave
 * out. A list pack's are the bank questions for the words on its list. Either
 * way the answer is a set of senses that already have a classic question,
 * worked out once and kept in memory.
 *
 * Progress is not kept at all: it is read from the player's lexicon each
 * time (game/packRun.ts). An account's lexicon is on the server; a guest's is
 * on their device, so a guest is sent each pack's words and counts for itself.
 */

import prisma from '../utils/prisma';
import { ALL_PACKS, MIN_PACK_WORDS, PACK_RUN_LENGTH, PackDefinition, PackRoot, findPack } from '../packs';
import { PackWord, WordStatus, packProgress } from '../game/packRun';
import { canUse } from './planService';
import { getWordStatuses } from './lexiconService';
import { isRetiredSense, retirementStamp } from '../questionBank/retiredWords';
import { retirementsUpToDate } from './retirementService';

/** How deep under a concept to look. WordNet's trees are rarely deeper. */
const MAX_DEPTH = 8;

const REMEMBER_FOR_MS = 60 * 60 * 1000;

/** A pack's word, with the word itself (for listing a pack; a run only needs the ids). */
export interface ResolvedPackWord extends PackWord {
  word: string;
}

interface Resolved {
  words: ResolvedPackWord[];
  at: number;
  /** The admin's retirement decisions in force when this was worked out */
  stamp: string;
}

const resolved = new Map<string, Resolved>();

const lemmas = (roots: PackRoot[]) => roots.map(root => root.lemma);
const partsOfSpeech = (roots: PackRoot[]) => roots.map(root => root.pos);
const phrases = (roots: PackRoot[]) => roots.map(root => root.definitionIncludes);

async function resolveTheme(pack: PackDefinition): Promise<ResolvedPackWord[]> {
  const roots = pack.roots ?? [];
  if (roots.length === 0) return [];
  const without = pack.without ?? [];

  return prisma.$queryRawUnsafe<ResolvedPackWord[]>(
    `WITH RECURSIVE roots AS (
       SELECT DISTINCT sy.synsetid
         FROM unnest($1::text[], $2::text[], $3::text[]) AS wanted(lemma, pos, phrase)
         JOIN words w ON w.lemma = wanted.lemma
         JOIN senses s ON s.wordid = w.wordid
         JOIN synsets sy ON sy.synsetid = s.synsetid
        WHERE sy.pos = wanted.pos AND position(wanted.phrase in sy.definition) > 0
     ), tree AS (
       SELECT synsetid, 0 AS depth FROM roots
       UNION
       SELECT sl.synset2id, tree.depth + 1
         FROM tree
         JOIN semlinks sl ON sl.synset1id = tree.synsetid
         JOIN linktypes lt ON lt.linkid = sl.linkid
        WHERE lt.link = 'hyponym' AND tree.depth < $4
     ), cut_roots AS (
       -- The concepts the pack leaves out...
       SELECT DISTINCT sy.synsetid
         FROM unnest($5::text[], $6::text[], $7::text[]) AS unwanted(lemma, pos, phrase)
         JOIN words w ON w.lemma = unwanted.lemma
         JOIN senses s ON s.wordid = w.wordid
         JOIN synsets sy ON sy.synsetid = s.synsetid
        WHERE sy.pos = unwanted.pos AND position(unwanted.phrase in sy.definition) > 0
     ), cut AS (
       -- ...with everything beneath them
       SELECT synsetid, 0 AS depth FROM cut_roots
       UNION
       SELECT sl.synset2id, cut.depth + 1
         FROM cut
         JOIN semlinks sl ON sl.synset1id = cut.synsetid
         JOIN linktypes lt ON lt.linkid = sl.linkid
        WHERE lt.link = 'hyponym' AND cut.depth < $4
     )
     SELECT DISTINCT q.senseid AS "senseId", se.synsetid AS "synsetId", q.difficulty_band::int AS band, w.lemma AS word
       FROM tree
       JOIN senses se ON se.synsetid = tree.synsetid
       JOIN words w ON w.wordid = se.wordid
       JOIN wordigo_questions q ON q.senseid = se.senseid
      WHERE tree.depth > 0 AND q.question_type = 'definition' AND q.is_active
        AND tree.synsetid NOT IN (SELECT synsetid FROM cut)
        AND w.lemma <> ALL($8::text[])
      ORDER BY q.senseid`,
    lemmas(roots), partsOfSpeech(roots), phrases(roots),
    MAX_DEPTH,
    lemmas(without), partsOfSpeech(without), phrases(without),
    (pack.withoutWords ?? []).map(word => word.toLowerCase())
  );
}

async function resolveList(pack: PackDefinition): Promise<ResolvedPackWord[]> {
  const words = (pack.words ?? []).map(word => word.toLowerCase());
  if (words.length === 0) return [];

  return prisma.$queryRawUnsafe<ResolvedPackWord[]>(
    `SELECT DISTINCT q.senseid AS "senseId", se.synsetid AS "synsetId", q.difficulty_band::int AS band, w.lemma AS word
       FROM wordigo_questions q
       JOIN senses se ON se.senseid = q.senseid
       JOIN words w ON w.wordid = se.wordid
      WHERE q.question_type = 'definition' AND q.is_active AND w.lemma = ANY($1::text[])
      ORDER BY q.senseid`,
    words
  );
}

/** Work out a pack's words from its definition, afresh. (getPackWords remembers the answer; use that to play.) */
export function resolvePackWords(pack: PackDefinition): Promise<ResolvedPackWord[]> {
  return pack.kind === 'theme' ? resolveTheme(pack) : resolveList(pack);
}

/** The bank's words that belong to a pack, each with its meaning and band. Empty if the pack is unknown. */
export async function getPackWords(key: string): Promise<ResolvedPackWord[]> {
  const pack = findPack(key);
  if (!pack) return [];

  // A word retired in the admin leaves every pack, and one brought back
  // returns: what was worked out under other decisions is worked out again
  await retirementsUpToDate();
  const stamp = retirementStamp();

  const known = resolved.get(key);
  if (known && known.stamp === stamp && Date.now() - known.at < REMEMBER_FOR_MS) return known.words;

  // A retired word's question is switched off, so the query leaves it out;
  // the filter is for the moment between a decision and that switch
  const words = (await resolvePackWords(pack)).filter(word => !isRetiredSense(word.senseId));
  resolved.set(key, { words, at: Date.now(), stamp });
  return words;
}

/** How many words a run of a pack asks: one to a meaning, up to PACK_RUN_LENGTH. */
function runLengthOf(words: ResolvedPackWord[]): number {
  return Math.min(PACK_RUN_LENGTH, new Set(words.map(word => word.synsetId)).size);
}

/** The senses of the bank's words that belong to a pack. Empty if the pack is unknown. */
export async function getPackSenseIds(key: string): Promise<number[]> {
  return (await getPackWords(key)).map(word => word.senseId);
}

/** A pack as the app lists it. */
export interface PackSummary {
  key: string;
  kind: 'theme' | 'list';
  headword: string;
  pos: string;
  definition: string;
  /** How many of the bank's words the pack has */
  words: number;
  /** Words asked in one run: one to a meaning, so fewer than the usual twenty if the pack has fewer meanings */
  runLength: number;
  /**
   * The pack's words, as sense ids: what a guest's device counts its progress
   * against (its lexicon holds the same ids), and sends back when it starts a run.
   */
  senseIds: number[];
  /**
   * For an account: how many of the words it knows (its last answer was
   * right), from its lexicon. Not sent for a guest, whose lexicon is on the device.
   */
  known?: number;
  source?: string;
  licence?: string;
  /** One of the subscription's themed lists */
  premium: boolean;
  /** The caller cannot start it: it needs a subscription they do not have. Never true while the plan gate is off. */
  locked: boolean;
}

/** An account's lexicon, for the words of every pack at once. */
async function accountStatuses(userId: number | undefined, senseIds: number[]): Promise<Map<number, WordStatus> | null> {
  if (!userId || senseIds.length === 0) return null;
  // The list is still worth showing if the lexicon cannot be read: the cards then say how many words, not how many known
  return getWordStatuses(userId, senseIds).catch(() => null);
}

/** The packs that can be played: those with enough words in the bank. */
export async function listPacks(userId?: number): Promise<PackSummary[]> {
  const mayUsePremium = await canUse('themed_lists', userId);
  const packs = await Promise.all(ALL_PACKS.map(async pack => {
    const words = await getPackWords(pack.key).catch((): ResolvedPackWord[] => []);
    return { pack, words, senseIds: words.map(word => word.senseId) };
  }));
  const playable = packs.filter(entry => entry.senseIds.length >= MIN_PACK_WORDS);

  const statuses = await accountStatuses(userId, Array.from(new Set(playable.flatMap(entry => entry.senseIds))));

  return playable.map(({ pack, words, senseIds }): PackSummary => ({
    key: pack.key,
    kind: pack.kind,
    headword: pack.headword,
    pos: pack.pos,
    definition: pack.definition,
    words: senseIds.length,
    runLength: runLengthOf(words),
    senseIds,
    known: statuses ? packProgress(senseIds, statuses).known : undefined,
    source: pack.source,
    licence: pack.licence,
    premium: pack.premium ?? false,
    locked: !!pack.premium && !mayUsePremium,
  }));
}

/** What a finished run of a pack reports: which pack, and where the player now stands in it. */
export interface PackResult {
  key: string;
  headword: string;
  /** Words in the pack */
  words: number;
  /** The pack's words, for a guest's device to count against its own lexicon */
  senseIds: number[];
  /** For an account: how many it knows now, this run included */
  known?: number;
}

/** A pack as a results page names it, with an account's progress in it. Null if the pack is gone. */
export async function packResult(key: string, userId?: number): Promise<PackResult | null> {
  const pack = findPack(key);
  if (!pack) return null;

  const senseIds = await getPackSenseIds(key);
  const statuses = await accountStatuses(userId, senseIds);

  return {
    key: pack.key,
    headword: pack.headword,
    words: senseIds.length,
    senseIds,
    known: statuses ? packProgress(senseIds, statuses).known : undefined,
  };
}

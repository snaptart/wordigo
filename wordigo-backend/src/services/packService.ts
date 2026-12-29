/**
 * Pack Service
 *
 * Works out which of the bank's words belong to each pack (see src/packs),
 * and lists the packs a player can start.
 *
 * A themed pack's words are every bank question filed under the pack's
 * concept in WordNet, however far down. A list pack's are the bank questions
 * for the words on its list. Either way the answer is a set of senses that
 * already have a classic question, worked out once and kept in memory.
 */

import prisma from '../utils/prisma';
import { ALL_PACKS, MIN_PACK_WORDS, PACK_RUN_LENGTH, PackDefinition, findPack } from '../packs';
import { canUse } from './planService';

/** How deep under a concept to look. WordNet's trees are rarely deeper. */
const MAX_DEPTH = 8;

const REMEMBER_FOR_MS = 60 * 60 * 1000;

interface Resolved {
  senseIds: number[];
  at: number;
}

const resolved = new Map<string, Resolved>();

async function resolveTheme(pack: PackDefinition): Promise<number[]> {
  const roots = pack.roots ?? [];
  if (roots.length === 0) return [];

  const rows = await prisma.$queryRawUnsafe<Array<{ senseid: number }>>(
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
     )
     SELECT DISTINCT q.senseid
       FROM tree
       JOIN senses se ON se.synsetid = tree.synsetid
       JOIN wordigo_questions q ON q.senseid = se.senseid
      WHERE tree.depth > 0 AND q.question_type = 'definition' AND q.is_active
      ORDER BY q.senseid`,
    roots.map(root => root.lemma),
    roots.map(root => root.pos),
    roots.map(root => root.definitionIncludes),
    MAX_DEPTH
  );

  return rows.map(row => row.senseid);
}

async function resolveList(pack: PackDefinition): Promise<number[]> {
  const words = (pack.words ?? []).map(word => word.toLowerCase());
  if (words.length === 0) return [];

  const rows = await prisma.$queryRawUnsafe<Array<{ senseid: number }>>(
    `SELECT DISTINCT q.senseid
       FROM wordigo_questions q
       JOIN senses se ON se.senseid = q.senseid
       JOIN words w ON w.wordid = se.wordid
      WHERE q.question_type = 'definition' AND q.is_active AND w.lemma = ANY($1::text[])
      ORDER BY q.senseid`,
    words
  );

  return rows.map(row => row.senseid);
}

/** The senses of the bank's words that belong to a pack. Empty if the pack is unknown. */
export async function getPackSenseIds(key: string): Promise<number[]> {
  const pack = findPack(key);
  if (!pack) return [];

  const known = resolved.get(key);
  if (known && Date.now() - known.at < REMEMBER_FOR_MS) return known.senseIds;

  const senseIds = pack.kind === 'theme' ? await resolveTheme(pack) : await resolveList(pack);
  resolved.set(key, { senseIds, at: Date.now() });
  return senseIds;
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
  /** Words asked in one run */
  runLength: number;
  source?: string;
  licence?: string;
  /** One of the subscription's themed lists */
  premium: boolean;
  /** The caller cannot start it: it needs a subscription they do not have. Never true while the plan gate is off. */
  locked: boolean;
}

/** The packs that can be played: those with enough words in the bank. */
export async function listPacks(userId?: number): Promise<PackSummary[]> {
  const mayUsePremium = await canUse('themed_lists', userId);
  const summaries = await Promise.all(ALL_PACKS.map(async (pack): Promise<PackSummary | null> => {
    const senseIds = await getPackSenseIds(pack.key).catch(() => []);
    if (senseIds.length < MIN_PACK_WORDS) return null;

    return {
      key: pack.key,
      kind: pack.kind,
      headword: pack.headword,
      pos: pack.pos,
      definition: pack.definition,
      words: senseIds.length,
      runLength: Math.min(PACK_RUN_LENGTH, senseIds.length),
      source: pack.source,
      licence: pack.licence,
      premium: pack.premium ?? false,
      locked: !!pack.premium && !mayUsePremium,
    };
  }));

  return summaries.filter((summary): summary is PackSummary => summary !== null);
}

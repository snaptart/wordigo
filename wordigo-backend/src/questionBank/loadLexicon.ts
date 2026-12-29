/**
 * Loads the dictionary from the database into a Lexicon.
 *
 * Read-only. Eight queries, roughly a million small rows in all; used by the
 * offline generator, never by the API.
 *
 * Every query is ordered. The generator makes seeded random choices as it
 * walks the dictionary, so the order it meets things in decides those
 * choices; left to the database, that order can change from one run to the
 * next (a parallel scan, a table rewritten by maintenance), and with it which
 * borderline words find three fair wrong answers. Ordered, the same data and
 * the same seed always build the same bank.
 */

import type { PrismaClient } from '@prisma/client';
import { Lexicon, LexSense, LOADED_LINK_TYPES, LOADED_WORD_LINK_TYPES } from './lexicon';

export async function loadLexicon(prisma: PrismaClient): Promise<Lexicon> {
  const [synsets, senses, links, ipaRows, syllableRows, categoryRows, lexdomainRows, wordLinks] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ synsetId: number; pos: string; definition: string; lexdomainId: number }>>(`
      SELECT synsetid AS "synsetId", pos, definition, lexdomainid AS "lexdomainId"
      FROM synsets
      ORDER BY synsetid
    `),

    prisma.$queryRawUnsafe<LexSense[]>(`
      SELECT s.senseid AS "senseId",
             s.wordid AS "wordId",
             s.synsetid AS "synsetId",
             w.lemma,
             cw.cased,
             s.sensenum AS "senseNumber",
             s.tagcount AS "tagCount",
             d.difficulty_band AS band,
             d.overall_difficulty_score::float8 AS "difficultyScore",
             d.word_in_definition AS "wordInDefinition"
      FROM senses s
      JOIN words w ON w.wordid = s.wordid
      LEFT JOIN casedwords cw ON cw.casedwordid = s.casedwordid AND s.casedwordid > 0
      LEFT JOIN wordigo_difficulty_calculated d ON d.senseid = s.senseid
      ORDER BY s.senseid
    `),

    prisma.$queryRawUnsafe<Array<{ from: number; to: number; link: string }>>(`
      SELECT sl.synset1id AS "from", sl.synset2id AS "to", lt.link
      FROM semlinks sl
      JOIN linktypes lt ON lt.linkid = sl.linkid
      WHERE lt.link = ANY($1::text[])
      ORDER BY sl.synset1id, sl.linkid, sl.synset2id
    `, LOADED_LINK_TYPES),

    // Some words have several pronunciations; keep the first, as the live lookup does
    prisma.$queryRawUnsafe<Array<{ word: string; ipa: string }>>(`
      SELECT DISTINCT ON (word) word, ipa
      FROM wordigo_pronunciations
      ORDER BY word, id
    `),

    prisma.$queryRawUnsafe<Array<{ word: string; syllableCount: number }>>(`
      SELECT DISTINCT ON (word) word, syllable_count AS "syllableCount"
      FROM wordigo_cmudict_syllables
      ORDER BY word, id
    `),

    prisma.$queryRawUnsafe<Array<{ lexdomainId: number; displayName: string }>>(`
      SELECT DISTINCT ON (m.lexdomain_id) m.lexdomain_id AS "lexdomainId", g.display_name AS "displayName"
      FROM category_group_mappings m
      JOIN category_groups g ON g.id = m.group_id
      ORDER BY m.lexdomain_id, m.id
    `),

    prisma.$queryRawUnsafe<Array<{ lexdomainId: number; name: string }>>(`
      SELECT lexdomainid AS "lexdomainId", lexdomainname AS name
      FROM lexdomains
      ORDER BY lexdomainid
    `),

    // Links between words: derivations (germaneness -> germane), antonyms, pertainyms
    prisma.$queryRawUnsafe<Array<{ fromWord: number; fromSynset: number; toWord: number; toSynset: number; link: string }>>(`
      SELECT ll.word1id AS "fromWord", ll.synset1id AS "fromSynset",
             ll.word2id AS "toWord", ll.synset2id AS "toSynset", lt.link
      FROM lexlinks ll
      JOIN linktypes lt ON lt.linkid = ll.linkid
      WHERE lt.link = ANY($1::text[])
      ORDER BY ll.word1id, ll.synset1id, ll.linkid, ll.word2id, ll.synset2id
    `, LOADED_WORD_LINK_TYPES),
  ]);

  return new Lexicon({
    synsets,
    senses,
    links,
    wordLinks,
    ipaByWord: new Map(ipaRows.map(row => [row.word, row.ipa])),
    syllableCountByWord: new Map(syllableRows.map(row => [row.word, row.syllableCount])),
    categoryByLexdomain: new Map(categoryRows.map(row => [row.lexdomainId, row.displayName])),
    lexdomainNames: new Map(lexdomainRows.map(row => [row.lexdomainId, row.name])),
  });
}

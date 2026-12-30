/**
 * Loads the review file (docs/word-review.csv) into the word_decisions table,
 * where the admin's word review reads it.
 *
 *   npm run review:import                     Show what would be loaded; change nothing
 *   npm run review:import -- --apply          Load it
 *   npm run review:import -- path/to/file.csv Another file with the same columns
 *
 * Each row is matched to the dictionary's own word and meaning: the same
 * word, part of speech and definition, word for word. A row that matches
 * nothing is listed and left out.
 *
 * Safe to run again: a word and meaning already in the table is left exactly
 * as it is, whatever has been decided about it since. Nothing is ever
 * overwritten or removed, and no decision is made here: every row arrives
 * undecided.
 *
 * Needs the table (migrations/add_word_decisions.sql; npm run migrate:sql).
 */

import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config();

import prisma from '../src/utils/prisma';
import { DictionarySense, matchReviewFile, readReviewFile } from '../src/admin/reviewFile';

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const file = path.resolve(args.find(arg => !arg.startsWith('--')) ?? path.join(__dirname, '..', '..', 'docs', 'word-review.csv'));

  const rows = readReviewFile(fs.readFileSync(file, 'utf8'));
  console.log(`${path.basename(file)}: ${rows.length} rows`);

  const words = Array.from(new Set(rows.map(row => row.word.toLowerCase())));
  const senses = await prisma.$queryRawUnsafe<DictionarySense[]>(
    `SELECT s.senseid AS "senseId", w.lemma, cw.cased, sy.pos, sy.definition
       FROM words w
       JOIN senses s ON s.wordid = w.wordid
       JOIN synsets sy ON sy.synsetid = s.synsetid
       LEFT JOIN casedwords cw ON cw.casedwordid = s.casedwordid AND s.casedwordid > 0
      WHERE w.lemma = ANY($1::text[])
      ORDER BY s.senseid`,
    words
  );

  const { matched, unmatched, repeated } = matchReviewFile(rows, senses);
  console.log(`  matched to the dictionary:        ${matched.length}`);
  console.log(`  the same word and meaning twice:  ${repeated.length}`);
  console.log(`  not matched:                      ${unmatched.length}`);
  for (const row of repeated) console.log(`    repeated, line ${row.line}: ${row.word} (${row.partOfSpeech}): ${row.definition.slice(0, 70)}`);
  for (const row of unmatched) console.log(`    NOT MATCHED, line ${row.line}: ${row.word} (${row.partOfSpeech}): ${row.definition.slice(0, 70)}`);

  let already: Set<number>;
  try {
    const existing = await prisma.$queryRawUnsafe<Array<{ senseid: number }>>(
      `SELECT senseid FROM word_decisions WHERE senseid = ANY($1::int[])`, matched.map(match => match.sense.senseId)
    );
    already = new Set(existing.map(row => row.senseid));
  } catch {
    throw new Error('The word_decisions table is not there. Run the migrations first: npm run migrate:sql -- --all --apply');
  }

  const fresh = matched.filter(match => !already.has(match.sense.senseId));
  console.log(`  already in the table (left alone): ${already.size}`);
  console.log(`  to load:                           ${fresh.length}`);

  const byGroup = new Map<string, number>();
  for (const { row } of fresh) byGroup.set(row.group, (byGroup.get(row.group) ?? 0) + 1);
  for (const [group, count] of Array.from(byGroup).sort((a, b) => b[1] - a[1])) console.log(`    ${String(count).padStart(4)}  ${group}`);

  if (!apply) {
    console.log('\nDry run: nothing was changed. Pass --apply to load these rows.');
    return;
  }

  let loaded = 0;
  for (const { row, sense } of fresh) {
    // ON CONFLICT: a row that appeared since the check above is left as it is
    loaded += await prisma.$executeRawUnsafe(
      `INSERT INTO word_decisions (senseid, word, pos, definition, group_name, why, in_bank, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'review file')
       ON CONFLICT (senseid) DO NOTHING`,
      sense.senseId, sense.lemma, sense.pos, sense.definition, row.group.slice(0, 80), row.whyFlagged, row.inTheBank.slice(0, 30)
    );
  }

  const [{ n }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM word_decisions`);
  console.log(`\nLoaded ${loaded} rows. The table now holds ${n}.`);
}

main()
  .catch(error => {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

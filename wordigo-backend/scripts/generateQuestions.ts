/**
 * Builds the question bank (the wordigo_questions and wordigo_question_options tables).
 *
 *   npm run generate:questions                      Dry run: report and samples, writes nothing
 *   npm run generate:questions -- --write           Write the questions (tables must be empty)
 *   npm run generate:questions -- --write --replace Replace the questions already there
 *
 * Options:
 *   --collection people,places   only these collections (general, people, places; default all)
 *   --band 3,4                   only these difficulty bands
 *   --limit 500                  at most this many questions per collection and band
 *   --seed 7                     seed for the random choices (default 1; same seed, same questions)
 *   --samples 5                  how many sample questions to print per group (default 4)
 *   --allow-word-changes         with --replace: go ahead even though the set of words asked would change
 *   --compact                    after writing, give back the disk space the replaced rows held (see below)
 *
 * Replacing is safe while the game is live. The new questions are written
 * alongside the old ones, switched off; one statement then switches the new
 * set on and the old set off; only then are the old ones deleted. A game never
 * sees an empty or half-written bank.
 *
 * Replacing refuses to run if the words that would be asked differ from the
 * words asked now, unless --allow-word-changes is given: changing the bands or
 * the wrong answers must not quietly change which words are in the game.
 *
 * Replacing leaves the old rows' space behind as dead space inside the two
 * tables (about 80 MB for a full rebuild), which still counts toward the
 * database's size. --compact reclaims it with VACUUM FULL. That locks each
 * table for a few seconds, during which a game start waits, so it is not done
 * unless asked for.
 *
 * The dictionary is read once into memory, so a full run takes well under a
 * minute and puts almost no load on the database. The tables themselves are
 * created by migrations/add_question_bank.sql.
 */

import dotenv from 'dotenv';
dotenv.config();

import prisma from '../src/utils/prisma';
import { loadLexicon } from '../src/questionBank/loadLexicon';
import { generateQuestionBank, BankQuestion, BankOption, QUESTION_TYPE_DEFINITION } from '../src/questionBank/generator';
import { createRng } from '../src/questionBank/distractors';
import { drawFromPool } from '../src/questionBank/draw';
import { Collection, ALL_COLLECTIONS, CURATION_RULES_VERSION } from '../src/questionBank/curation';

const INSERT_BATCH_SIZE = 1000;

interface Args {
  write: boolean;
  replace: boolean;
  allowWordChanges: boolean;
  compact: boolean;
  collections: Collection[];
  bands?: number[];
  limitPerBand?: number;
  seed: number;
  samples: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { write: false, replace: false, allowWordChanges: false, compact: false, collections: ALL_COLLECTIONS, seed: 1, samples: 4 };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} needs a value`);
      return next;
    };

    switch (flag) {
      case '--write': args.write = true; break;
      case '--replace': args.replace = true; break;
      case '--allow-word-changes': args.allowWordChanges = true; break;
      case '--compact': args.compact = true; break;
      case '--collection': {
        const names = value().split(',');
        const unknown = names.filter(name => !ALL_COLLECTIONS.includes(name as Collection));
        if (unknown.length > 0) throw new Error(`Unknown collection: ${unknown.join(', ')} (choose from ${ALL_COLLECTIONS.join(', ')})`);
        args.collections = names as Collection[];
        break;
      }
      case '--band': args.bands = value().split(',').map(Number).filter(n => n >= 1 && n <= 5); break;
      case '--limit': args.limitPerBand = Number(value()); break;
      case '--seed': args.seed = Number(value()); break;
      case '--samples': args.samples = Number(value()); break;
      default: throw new Error(`Unknown option: ${flag}`);
    }
  }

  if (args.replace && !args.write) throw new Error('--replace only makes sense with --write');
  if (args.compact && !args.write) throw new Error('--compact only makes sense with --write');
  return args;
}

function printCounts(title: string, counts: Record<string, number>, sortByLabel = false) {
  const rows = Object.entries(counts);
  if (rows.length === 0) return;

  rows.sort(sortByLabel ? (a, b) => a[0].localeCompare(b[0]) : (a, b) => b[1] - a[1]);
  console.log(`\n${title}`);
  const width = Math.max(...rows.map(([label]) => label.length));
  for (const [label, count] of rows) {
    console.log(`  ${label.padEnd(width)}  ${count.toLocaleString()}`);
  }
}

/** Print a question with its whole pool; `*` marks the three one example draw would show. */
function printQuestion(question: BankQuestion, options: Map<number, BankOption>, rng: () => number) {
  const correct = options.get(question.senseId)!;
  const pool = question.distractorSenseIds.map((senseId, i) => ({
    option: options.get(senseId)!,
    strategy: question.distractorStrategies[i],
  }));
  const drawn = new Set(drawFromPool(pool, entry => entry.strategy, rng));

  console.log(`  ${correct.word} (${correct.posName}, band ${question.difficultyBand})`);
  console.log(`    + ${correct.definition}`);
  for (const entry of pool) {
    console.log(`    ${drawn.has(entry) ? '*' : ' '} ${entry.option.definition}   [${entry.option.word}; ${entry.strategy}]`);
  }
}

function printSamples(questions: BankQuestion[], options: Map<number, BankOption>, perGroup: number, seed: number) {
  if (perGroup <= 0) return;
  const rng = createRng(seed + 1000);

  for (const collection of ALL_COLLECTIONS) {
    for (const band of [1, 2, 3, 4, 5]) {
      const group = questions.filter(q => q.collection === collection && q.difficultyBand === band);
      if (group.length === 0) continue;

      console.log(`\nSample questions: ${collection}, band ${band}   (+ right answer, then the pool; * = one possible draw)`);
      for (let i = 0; i < perGroup; i++) {
        printQuestion(group[Math.floor(rng() * group.length)], options, rng);
      }
    }
  }

  // Look-alike traps are the point of bands 4 and 5: show some
  const withLookalike = questions.filter(q => q.distractorStrategies.some(strategy => strategy.endsWith('_lookalike')));
  if (withLookalike.length > 0) {
    console.log(`\nSample questions with a look-alike wrong answer (${withLookalike.length.toLocaleString()} questions have one)`);
    for (let i = 0; i < perGroup * 2; i++) {
      printQuestion(withLookalike[Math.floor(rng() * withLookalike.length)], options, rng);
    }
  }
}

interface ExistingQuestion {
  senseid: number;
  collection: string;
  difficulty_band: number;
}

/** The questions in the bank now, for the collections being built. Null if the tables cannot be read. */
async function readExisting(collections: Collection[]): Promise<ExistingQuestion[] | null> {
  try {
    return await prisma.$queryRawUnsafe<ExistingQuestion[]>(
      `SELECT senseid, collection, difficulty_band
         FROM wordigo_questions
        WHERE question_type = $1 AND collection = ANY($2::text[]) AND is_active`,
      QUESTION_TYPE_DEFINITION,
      collections
    );
  } catch {
    return null;
  }
}

/**
 * Compare the new questions with the ones in the bank now: are the same words
 * asked, and how do their bands move? Returns how many words differ.
 */
function compareWithExisting(existing: ExistingQuestion[], questions: BankQuestion[]): number {
  const before = new Map(existing.map(row => [row.senseid, row]));
  const after = new Map(questions.map(question => [question.senseId, question]));

  const added = questions.filter(question => !before.has(question.senseId)).length;
  const removed = existing.filter(row => !after.has(row.senseid)).length;
  const kept = questions.length - added;

  console.log('\nCompared with the bank as it is now');
  console.log(`  words asked now:        ${existing.length.toLocaleString()}`);
  console.log(`  words asked after:      ${questions.length.toLocaleString()}`);
  console.log(`  the same word in both:  ${kept.toLocaleString()}`);
  console.log(`  would be added:         ${added.toLocaleString()}`);
  console.log(`  would be removed:       ${removed.toLocaleString()}`);

  // How the bands move: rows are the band now, columns the band after
  const moves = new Map<string, number>();
  for (const [senseId, row] of before) {
    const question = after.get(senseId);
    if (!question) continue;
    const key = `${row.difficulty_band}>${question.difficultyBand}`;
    moves.set(key, (moves.get(key) ?? 0) + 1);
  }
  console.log('\n  Band now (rows) to band after (columns), words in both:');
  console.log(`  ${''.padEnd(8)}${[1, 2, 3, 4, 5].map(band => `to ${band}`.padStart(8)).join('')}`);
  for (const from of [1, 2, 3, 4, 5]) {
    console.log(`  ${`from ${from}`.padEnd(8)}${[1, 2, 3, 4, 5].map(to => (moves.get(`${from}>${to}`) ?? 0).toLocaleString().padStart(8)).join('')}`);
  }

  return added + removed;
}

async function writeBank(
  questions: BankQuestion[],
  options: Map<number, BankOption>,
  collections: Collection[],
  replace: boolean
) {
  const replacingEverything = ALL_COLLECTIONS.every(collection => collections.includes(collection));

  let existing: number;
  let nextVariant: number;
  try {
    existing = await prisma.wordigo_questions.count({
      where: { question_type: QUESTION_TYPE_DEFINITION, collection: { in: collections as string[] } },
    });
    await prisma.wordigo_question_options.count();

    // Each generation is written under its own variant number, so the new set
    // can sit beside the old one until it is switched on
    const newest = await prisma.wordigo_questions.aggregate({
      where: { question_type: QUESTION_TYPE_DEFINITION },
      _max: { variant: true },
    });
    nextVariant = (newest._max.variant ?? -1) + 1;
  } catch (error) {
    throw new Error(
      'Could not read the question bank tables. Create them first with migrations/add_question_bank.sql.\n'
      + `(${error instanceof Error ? error.message.split('\n').pop() : error})`
    );
  }

  if (existing > 0 && !replace) {
    throw new Error(
      `wordigo_questions already holds ${existing.toLocaleString()} questions in ${collections.join(', ')}. `
      + 'Pass --replace to write the new set in their place.'
    );
  }

  // 1. Options first, so a question never points at an option that is not
  //    there. Existing options are updated in place: an option is the same
  //    word and definition whichever generation wrote it.
  const optionRows = Array.from(options.values());
  console.log(`\nWriting ${optionRows.length.toLocaleString()} answer options...`);
  for (let offset = 0; offset < optionRows.length; offset += INSERT_BATCH_SIZE) {
    const batch = optionRows.slice(offset, offset + INSERT_BATCH_SIZE);
    await prisma.$executeRawUnsafe(
      `INSERT INTO wordigo_question_options (senseid, payload)
       SELECT id, payload::jsonb
         FROM unnest($1::int[], $2::text[]) AS incoming(id, payload)
       ON CONFLICT (senseid) DO UPDATE SET payload = EXCLUDED.payload
       -- Leave an unchanged option untouched: rewriting every row on every
       -- run would leave as many dead rows behind in a nearly full database
       WHERE wordigo_question_options.payload IS DISTINCT FROM EXCLUDED.payload`,
      batch.map(option => option.senseid),
      batch.map(option => JSON.stringify(option))
    );
    logProgress(offset, optionRows.length);
  }

  // 2. The new questions, switched off for now
  console.log(`\nWriting ${questions.length.toLocaleString()} questions (generation ${nextVariant})...`);
  for (let offset = 0; offset < questions.length; offset += INSERT_BATCH_SIZE) {
    await prisma.wordigo_questions.createMany({
      data: questions.slice(offset, offset + INSERT_BATCH_SIZE).map(question => ({
        question_type: question.questionType,
        collection: question.collection,
        senseid: question.senseId,
        variant: nextVariant,
        difficulty_band: question.difficultyBand,
        pos: question.pos,
        lexdomainid: question.lexdomainId,
        word_length: question.wordLength,
        distractor_sense_ids: question.distractorSenseIds,
        distractor_strategies: question.distractorStrategies,
        rules_version: question.rulesVersion,
        is_active: false,
      })),
    });
    logProgress(offset, questions.length);
  }

  // 3. Switch over: one statement turns the new set on and the old set off,
  //    so every game sees either all of the old bank or all of the new one
  console.log('\nSwitching to the new questions...');
  const switched = await prisma.$executeRawUnsafe(
    `UPDATE wordigo_questions
        SET is_active = (variant = $1)
      WHERE question_type = $2 AND collection = ANY($3::text[])`,
    nextVariant,
    QUESTION_TYPE_DEFINITION,
    collections
  );
  console.log(`  ${switched.toLocaleString()} rows updated`);

  // 4. The old questions are no longer served: remove them
  const removed = await prisma.wordigo_questions.deleteMany({
    where: {
      question_type: QUESTION_TYPE_DEFINITION,
      collection: { in: collections as string[] },
      variant: { not: nextVariant },
    },
  });
  console.log(`  ${removed.count.toLocaleString()} old questions removed`);

  // 5. Options nothing refers to any more. Only safe to work out when the
  //    whole bank was rebuilt: then the options just written are all there is.
  if (replacingEverything) {
    const orphans = await prisma.$executeRawUnsafe(
      `DELETE FROM wordigo_question_options WHERE senseid <> ALL($1::int[])`,
      optionRows.map(option => option.senseid)
    );
    console.log(`  ${orphans.toLocaleString()} answer options no longer used were removed`);
  }
}

function logProgress(offset: number, total: number) {
  const done = Math.min(offset + INSERT_BATCH_SIZE, total);
  if (done % 20000 < INSERT_BATCH_SIZE || done === total) {
    console.log(`  ${done.toLocaleString()} / ${total.toLocaleString()}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  console.log(`Question bank generator (curation rules v${CURATION_RULES_VERSION}, seed ${args.seed})`);
  console.log(`Collections: ${args.collections.join(', ')}`);
  console.log(args.write ? 'Mode: WRITE' : 'Mode: dry run (nothing will be written)');

  let started = Date.now();
  console.log('\nLoading the dictionary...');
  const lexicon = await loadLexicon(prisma);
  console.log(`  ${lexicon.synsets.size.toLocaleString()} meanings loaded in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  started = Date.now();
  const { questions, options, report } = generateQuestionBank(lexicon, {
    collections: args.collections,
    bands: args.bands,
    limitPerBand: args.limitPerBand,
    seed: args.seed,
  });
  console.log(`  ${report.questionsBuilt.toLocaleString()} questions and ${report.optionsBuilt.toLocaleString()} answer options built in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  printCounts('Questions by collection', report.questionsByCollection);
  printCounts('Questions by collection and band', report.questionsByCollectionAndBand, true);
  printCounts(`Ordinary words removed by curation rule (of ${report.sensesConsidered.toLocaleString()} senses)`, report.rejectedByReason);
  printCounts('Named entities removed by curation rule', report.properNounsRejectedByReason);
  console.log(`\nDropped for lack of three fair wrong answers: ${report.droppedForLackOfDistractors.toLocaleString()}`);
  console.log(`Average wrong answers stored per question: ${report.averagePoolSize.toFixed(1)}`);
  printCounts('How many different sets of three a question can show', report.questionsByVariety);
  printCounts('Stored wrong answers by the rule that found them', report.distractorsByStrategy);

  if (options.size > 0) {
    let optionBytes = 0;
    let sampled = 0;
    for (const option of options.values()) {
      if (sampled++ % 50 === 0) optionBytes += JSON.stringify(option).length * 50;
    }
    console.log(`\nApproximate stored size: ${Math.round(optionBytes / 1048576)} MB of answer options`);
  }

  // A partial build (some bands, or a limit) is not comparable with the bank
  const isFullBuild = !args.bands && !args.limitPerBand;
  const existing = await readExisting(args.collections);
  let wordsThatDiffer = 0;
  if (existing && existing.length > 0 && isFullBuild) {
    wordsThatDiffer = compareWithExisting(existing, questions);
  }

  printSamples(questions, options, args.samples, args.seed);

  if (!args.write) {
    console.log('\nDry run only. Re-run with --write to store these questions.');
    return;
  }

  if (args.replace && wordsThatDiffer > 0 && !args.allowWordChanges) {
    throw new Error(
      `Not written: ${wordsThatDiffer.toLocaleString()} words would be added to or removed from the game (see the comparison above). `
      + 'If that is intended, re-run with --allow-word-changes.'
    );
  }

  await writeBank(questions, options, args.collections, args.replace);

  if (args.compact) {
    console.log('\nCompacting the question bank tables...');
    await prisma.$executeRawUnsafe('VACUUM FULL wordigo_questions');
    await prisma.$executeRawUnsafe('VACUUM FULL wordigo_question_options');
  }

  const size = await prisma.$queryRawUnsafe<Array<{ size: string }>>(
    'SELECT pg_size_pretty(pg_database_size(current_database())) AS size'
  );
  console.log(`\nDone. The database is now ${size[0].size}.`);
}

main()
  .catch(error => {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

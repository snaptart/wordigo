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
import { Collection, DEFAULT_COLLECTION, OPTIONAL_COLLECTIONS, CURATION_RULES_VERSION } from '../src/questionBank/curation';

const INSERT_BATCH_SIZE = 1000;
const ALL_COLLECTIONS: Collection[] = [DEFAULT_COLLECTION, ...OPTIONAL_COLLECTIONS];

interface Args {
  write: boolean;
  replace: boolean;
  collections: Collection[];
  bands?: number[];
  limitPerBand?: number;
  seed: number;
  samples: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { write: false, replace: false, collections: ALL_COLLECTIONS, seed: 1, samples: 4 };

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
}

async function writeBank(
  questions: BankQuestion[],
  options: Map<number, BankOption>,
  collections: Collection[],
  replace: boolean
) {
  const scope = { question_type: QUESTION_TYPE_DEFINITION, collection: { in: collections as string[] } };
  const replacingEverything = ALL_COLLECTIONS.every(collection => collections.includes(collection));

  let existing: number;
  try {
    existing = await prisma.wordigo_questions.count({ where: scope });
    await prisma.wordigo_question_options.count();
  } catch (error) {
    throw new Error(
      'Could not read the question bank tables. Create them first with migrations/add_question_bank.sql.\n'
      + `(${error instanceof Error ? error.message.split('\n').pop() : error})`
    );
  }

  if (existing > 0 && !replace) {
    throw new Error(
      `wordigo_questions already holds ${existing.toLocaleString()} questions in ${collections.join(', ')}. `
      + 'Pass --replace to delete them and write the new set.'
    );
  }

  if (existing > 0) {
    console.log(`\nDeleting ${existing.toLocaleString()} existing questions...`);
    await prisma.wordigo_questions.deleteMany({ where: scope });
  }
  if (replacingEverything) {
    // Nothing refers to the old options any more
    await prisma.wordigo_question_options.deleteMany({});
  }

  // Options first, so a question never points at an option that is not there yet
  const optionRows = Array.from(options.values());
  console.log(`\nWriting ${optionRows.length.toLocaleString()} answer options...`);
  for (let offset = 0; offset < optionRows.length; offset += INSERT_BATCH_SIZE) {
    await prisma.wordigo_question_options.createMany({
      data: optionRows.slice(offset, offset + INSERT_BATCH_SIZE).map(option => ({
        senseid: option.senseid,
        payload: option as any,
      })),
      // When only some collections are rewritten, shared options are already there
      skipDuplicates: true,
    });
    logProgress(offset, optionRows.length);
  }

  console.log(`\nWriting ${questions.length.toLocaleString()} questions...`);
  for (let offset = 0; offset < questions.length; offset += INSERT_BATCH_SIZE) {
    await prisma.wordigo_questions.createMany({
      data: questions.slice(offset, offset + INSERT_BATCH_SIZE).map(question => ({
        question_type: question.questionType,
        collection: question.collection,
        senseid: question.senseId,
        difficulty_band: question.difficultyBand,
        pos: question.pos,
        lexdomainid: question.lexdomainId,
        word_length: question.wordLength,
        distractor_sense_ids: question.distractorSenseIds,
        distractor_strategies: question.distractorStrategies,
        rules_version: question.rulesVersion,
      })),
    });
    logProgress(offset, questions.length);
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

  printSamples(questions, options, args.samples, args.seed);

  if (args.write) {
    await writeBank(questions, options, args.collections, args.replace);
    console.log('\nDone.');
  } else {
    console.log('\nDry run only. Re-run with --write to store these questions.');
  }
}

main()
  .catch(error => {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

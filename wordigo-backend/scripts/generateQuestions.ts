/**
 * Builds the question bank (the wordigo_questions and wordigo_question_options tables).
 *
 *   npm run generate:questions                      Dry run: report and samples, writes nothing
 *   npm run generate:questions -- --write           Write the questions (tables must be empty)
 *   npm run generate:questions -- --write --replace Replace the questions already there
 *
 * Options:
 *   --collection people,places   only these collections (general, people, places; default all)
 *   --types word,antonym         only these question types (definition, word, not_meaning, antonym; default all)
 *   --band 3,4                   only these difficulty bands
 *   --limit 500                  at most this many questions per collection and band
 *   --seed 7                     seed for the random choices (default 1; same seed, same questions)
 *   --samples 5                  how many sample questions to print per group (default 4)
 *   --allow-word-changes         with --replace: go ahead even though the set of words asked would change
 *   --allow-retirements          with --replace: go ahead when the only change to the words asked is that
 *                                retired words (src/questionBank/retiredWords.ts) leave. No word is added.
 *   --compact                    after writing, give back the disk space the replaced rows held (see below)
 *
 * Replacing is safe while the game is live. Each type is swapped in one
 * transaction: its old questions are removed and the new ones written
 * together, so a game sees all of the old set or all of the new one, never an
 * empty or half-written bank, and a run that fails part-way changes nothing.
 *
 * A rebuild keeps the word list as it is: it builds questions for exactly the
 * words the bank has now. Words that qualify but are not in the bank (a few
 * dozen narrowly missed finding three fair wrong answers when it was first
 * built) are left out and counted in the report. Pass --allow-word-changes to
 * let the word list follow the rules instead. Either way, replacing refuses to
 * run if the words asked would differ from the words asked now without that
 * flag: changing the bands or the wrong answers must not quietly change which
 * words are in the game.
 *
 * Retiring words is the one change to the word list a rebuild is meant to
 * make without opening it up. With --allow-retirements the word list is still
 * kept as it is (no word that narrowly missed is let in), and the rebuild goes
 * ahead if, and only if, every word that would leave is on the retired list.
 * The words leaving are printed, by group. A word lost for any other reason
 * (say, no three fair wrong answers left for it) still stops the run.
 *
 * The other question types (word, not_meaning, antonym) are built from the
 * classic type's words and written one type at a time, each with its own
 * switch-over. Nothing is written if the database is already at its size
 * limit (450 MB): a full database stops the game, an incomplete bank does not.
 *
 * Space is given back as the run goes: after every few batches of answer
 * options, and after each type's old questions are removed, an ordinary VACUUM
 * marks the replaced rows' space as free, and the rows written next reuse it.
 * That keeps the database within a few tens of MB of its starting size
 * throughout, and it does not lock the tables, so it is safe while the game
 * is live.
 *
 * What is left afterwards is some free space inside the two tables (reused by
 * the next rebuild). --compact also returns that to the
 * database with VACUUM FULL. That writes a whole new copy of each table before
 * dropping the old one (so the database is briefly larger by the size of the
 * table) and locks the table for a few seconds, during which a game start
 * waits. Do not use it on a database close to its size limit.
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
import { Collection, ALL_COLLECTIONS, DEFAULT_COLLECTION, CURATION_RULES_VERSION } from '../src/questionBank/curation';
import { RETIRED_GROUPS, retirement, retirementStamp } from '../src/questionBank/retiredWords';
import { retirementsUpToDate } from '../src/services/retirementService';
import { Lexicon } from '../src/questionBank/lexicon';
import { DATABASE_STOP_BYTES } from '../src/config/limits';
import {
  QUESTION_TYPES,
  QUESTION_TYPE_NOT_MEANING,
  QUESTION_TYPE_ANTONYM,
  QuestionType,
  isQuestionType,
  TRUE_MEANINGS_SHOWN,
} from '../src/questionBank/questionTypes';

const INSERT_BATCH_SIZE = 1000;

/** Replaced answer options are vacuumed away after this many batches, so their space is reused by the next ones. */
const VACUUM_EVERY_BATCHES = 10;

/** Mark the space of replaced or deleted rows as free for reuse. Does not lock the table against the game. */
async function reclaim(table: 'wordigo_questions' | 'wordigo_question_options') {
  await prisma.$executeRawUnsafe(`VACUUM ${table}`);
}

/** Nothing more is written once the database is this big (the plan allows 512 MB). */
const MAX_DATABASE_BYTES = DATABASE_STOP_BYTES;

interface Args {
  write: boolean;
  replace: boolean;
  allowWordChanges: boolean;
  allowRetirements: boolean;
  compact: boolean;
  collections: Collection[];
  types: QuestionType[];
  bands?: number[];
  limitPerBand?: number;
  seed: number;
  samples: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { write: false, replace: false, allowWordChanges: false, allowRetirements: false, compact: false, collections: ALL_COLLECTIONS, types: [...QUESTION_TYPES], seed: 1, samples: 4 };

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
      case '--allow-retirements': args.allowRetirements = true; break;
      case '--compact': args.compact = true; break;
      case '--collection': {
        const names = value().split(',');
        const unknown = names.filter(name => !ALL_COLLECTIONS.includes(name as Collection));
        if (unknown.length > 0) throw new Error(`Unknown collection: ${unknown.join(', ')} (choose from ${ALL_COLLECTIONS.join(', ')})`);
        args.collections = names as Collection[];
        break;
      }
      case '--types': {
        const names = value().split(',');
        const unknown = names.filter(name => !isQuestionType(name));
        if (unknown.length > 0) throw new Error(`Unknown question type: ${unknown.join(', ')} (choose from ${QUESTION_TYPES.join(', ')})`);
        args.types = names as QuestionType[];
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

/** Print a question of one of the other types the way a player would meet it. */
function printTypedQuestion(question: BankQuestion, options: Map<number, BankOption>, rng: () => number) {
  const subject = options.get(question.senseId)!;
  const pool = question.distractorSenseIds.map((senseId, i) => ({
    option: options.get(senseId)!,
    strategy: question.distractorStrategies[i],
  }));
  const answers = (question.answerSenseIds ?? []).map(senseId => options.get(senseId)!);

  if (question.questionType === QUESTION_TYPE_NOT_MEANING) {
    const real = [subject, ...pool.slice(0, TRUE_MEANINGS_SHOWN - 1).map(entry => entry.option)];
    console.log(`  Which is NOT a meaning of "${subject.word}"? (band ${question.difficultyBand}; ${pool.length + 1} real meanings, ${answers.length} odd ones out stored)`);
    for (const option of real) console.log(`      ${option.definition}`);
    console.log(`    + ${answers[0].definition}   [${answers[0].word}]`);
    return;
  }

  const drawn = drawFromPool(pool, entry => entry.strategy, rng);
  if (question.questionType === QUESTION_TYPE_ANTONYM) {
    console.log(`  The opposite of "${subject.word}" (${subject.definition.slice(0, 60)}; band ${question.difficultyBand})`);
    console.log(`    + ${answers.map(answer => answer.word).join(' / ')}`);
  } else {
    console.log(`  "${subject.definition}" (${subject.posName}, band ${question.difficultyBand})`);
    console.log(`    + ${subject.word}`);
  }
  console.log(`      ${drawn.map(entry => `${entry.option.word} [${entry.strategy}]`).join(', ')}`);
}

function printTypedSamples(questions: BankQuestion[], options: Map<number, BankOption>, perGroup: number, seed: number) {
  if (perGroup <= 0) return;
  const rng = createRng(seed + 2000);

  for (const type of QUESTION_TYPES) {
    if (type === QUESTION_TYPE_DEFINITION) continue;
    for (const band of [1, 2, 3, 4, 5]) {
      const group = questions.filter(q => q.questionType === type && q.difficultyBand === band);
      if (group.length === 0) continue;

      console.log(`\nSample questions: type ${type}, band ${band}   (+ right answer)`);
      for (let i = 0; i < perGroup; i++) {
        printTypedQuestion(group[Math.floor(rng() * group.length)], options, rng);
      }
    }
  }
}

function printSamples(allQuestions: BankQuestion[], options: Map<number, BankOption>, perGroup: number, seed: number) {
  if (perGroup <= 0) return;
  const rng = createRng(seed + 1000);
  const questions = allQuestions.filter(question => question.questionType === QUESTION_TYPE_DEFINITION);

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

/** How the words asked would change: how many arrive, and which leave. */
interface WordListChange {
  added: number;
  removedSenseIds: number[];
}

/**
 * Compare the new questions with the ones in the bank now: are the same words
 * asked, and how do their bands move? Returns the words that differ.
 */
function compareWithExisting(existing: ExistingQuestion[], questions: BankQuestion[]): WordListChange {
  const before = new Map(existing.map(row => [row.senseid, row]));
  const after = new Map(questions.map(question => [question.senseId, question]));

  const added = questions.filter(question => !before.has(question.senseId)).length;
  const removedSenseIds = existing.filter(row => !after.has(row.senseid)).map(row => row.senseid);
  const removed = removedSenseIds.length;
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

  return { added, removedSenseIds };
}

/**
 * Of the words that would leave the bank, which are leaving because they are
 * retired, and which for some other reason? Prints the retired ones by group.
 */
function sortRemovedWords(lexicon: Lexicon, removedSenseIds: number[]): { retired: number; others: string[] } {
  if (removedSenseIds.length === 0) return { retired: 0, others: [] };

  const wanted = new Set(removedSenseIds);
  const byGroup = new Map<string, string[]>();
  const others: string[] = [];

  for (const sense of lexicon.allSenses()) {
    if (!wanted.has(sense.senseId)) continue;
    wanted.delete(sense.senseId);

    const synset = lexicon.synsets.get(sense.synsetId)!;
    const word = sense.cased || sense.lemma;
    const entry = retirement({ lemma: sense.lemma, cased: sense.cased, pos: synset.pos, definition: synset.definition });
    if (!entry) {
      others.push(`${word} (${synset.pos}): ${synset.definition}`);
      continue;
    }
    const label = `${word} (${synset.pos})`;
    const list = byGroup.get(entry.group);
    if (list) list.push(label);
    else byGroup.set(entry.group, [label]);
  }
  // A sense the dictionary no longer has at all
  for (const senseId of wanted) others.push(`sense ${senseId} (not in the dictionary)`);

  const retired = removedSenseIds.length - others.length;
  console.log(`\nWords that would leave the bank: ${removedSenseIds.length.toLocaleString()}`);
  console.log(`  retired (src/questionBank/retiredWords.ts, and decisions made in the admin): ${retired.toLocaleString()}`);
  // The built-in groups first, then whatever groups the admin's decisions are filed under
  const groups = [...RETIRED_GROUPS, ...Array.from(byGroup.keys()).filter(group => !(RETIRED_GROUPS as string[]).includes(group)).sort()];
  for (const group of groups) {
    const words = (byGroup.get(group) ?? []).sort();
    if (words.length > 0) console.log(`    ${group} (${words.length}): ${words.join(', ')}`);
  }
  console.log(`  for any other reason: ${others.length.toLocaleString()}`);
  for (const line of others.slice(0, 50)) console.log(`    ${line}`);
  if (others.length > 50) console.log(`    ...and ${others.length - 50} more`);

  return { retired, others };
}

async function databaseBytes(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ bytes: bigint }>>(
    'SELECT pg_database_size(current_database()) AS bytes'
  );
  return Number(rows[0].bytes);
}

/** Refuse to add data to a database that is at its size limit. */
async function assertRoomToWrite(what: string) {
  const bytes = await databaseBytes();
  if (bytes >= MAX_DATABASE_BYTES) {
    throw new Error(
      `Stopped before writing ${what}: the database is ${Math.round(bytes / 1048576)} MB, `
      + `at or over the ${Math.round(MAX_DATABASE_BYTES / 1048576)} MB limit. `
      + 'Free some space (re-run with --compact, or VACUUM FULL the question bank tables) and run it again.'
    );
  }
}

/** The collections a question type has rows in: names are only asked the classic way. */
function collectionsOf(type: QuestionType, collections: Collection[]): Collection[] {
  return type === QUESTION_TYPE_DEFINITION ? collections : collections.filter(collection => collection === DEFAULT_COLLECTION);
}

async function writeBank(
  questions: BankQuestion[],
  options: Map<number, BankOption>,
  collections: Collection[],
  types: QuestionType[],
  replace: boolean,
  compact: boolean
) {
  const replacingEverything = ALL_COLLECTIONS.every(collection => collections.includes(collection))
    && QUESTION_TYPES.every(type => types.includes(type));

  try {
    await prisma.wordigo_question_options.count();
    for (const type of types) {
      const existing = await prisma.wordigo_questions.count({
        where: { question_type: type, collection: { in: collectionsOf(type, collections) as string[] } },
      });
      if (existing > 0 && !replace) {
        throw new Error(
          `wordigo_questions already holds ${existing.toLocaleString()} questions of type ${type}. `
          + 'Pass --replace to write the new set in their place.'
        );
      }
    }
    // The column the other types need (migrations/add_question_types.sql)
    await prisma.$queryRawUnsafe('SELECT answer_sense_ids FROM wordigo_questions LIMIT 1');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('wordigo_questions already holds')) throw error;
    throw new Error(
      'Could not read the question bank tables. Create them first with migrations/add_question_bank.sql '
      + 'and migrations/add_question_types.sql (npm run migrate:sql -- --all --apply).\n'
      + `(${error instanceof Error ? error.message.split('\n').pop() : error})`
    );
  }

  await assertRoomToWrite('anything');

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

    // Updated options leave their old versions behind: clear them out as we
    // go, so the next batches reuse the space instead of growing the table
    if ((offset / INSERT_BATCH_SIZE + 1) % VACUUM_EVERY_BATCHES === 0) {
      await reclaim('wordigo_question_options');
    }
  }
  await reclaim('wordigo_question_options');

  // 2 to 4, one question type at a time: each type is switched over on its
  //    own, so the space the old rows held can be given back before the next
  for (const type of types) {
    await writeQuestionsOfType(
      type,
      questions.filter(question => question.questionType === type),
      collectionsOf(type, collections)
    );

    if (compact) {
      await prisma.$executeRawUnsafe('VACUUM FULL wordigo_questions');
    }
  }

  // 5. Options nothing refers to any more. Only safe to work out when the
  //    whole bank was rebuilt: then the options just written are all there is.
  if (replacingEverything) {
    const orphans = await prisma.$executeRawUnsafe(
      `DELETE FROM wordigo_question_options WHERE senseid <> ALL($1::int[])`,
      optionRows.map(option => option.senseid)
    );
    console.log(`\n${orphans.toLocaleString()} answer options no longer used were removed`);
    await reclaim('wordigo_question_options');
  }
}

/** Replace one type's questions with the new set, in one transaction. */
async function writeQuestionsOfType(type: QuestionType, questions: BankQuestion[], collections: Collection[]) {
  if (collections.length === 0) return;

  await assertRoomToWrite(`the ${type} questions`);

  // Each generation is written under its own variant number
  const newest = await prisma.wordigo_questions.aggregate({
    where: { question_type: type },
    _max: { variant: true },
  });
  const nextVariant = (newest._max.variant ?? -1) + 1;

  const rowsOf = (batch: BankQuestion[]) => batch.map(question => ({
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
    answer_sense_ids: question.answerSenseIds ?? [],
    rules_version: question.rulesVersion,
    is_active: true,
  }));

  console.log(`\nWriting ${questions.length.toLocaleString()} ${type} questions (generation ${nextVariant})...`);

  // 2 to 4. The swap is one transaction: the old questions of this type go and
  //    the new ones arrive together. Until it commits every game sees the old
  //    set, afterwards the new one, never a mixture or a gap; and if anything
  //    fails part-way the bank is left exactly as it was. Rows are written
  //    once, already switched on, so nothing has to be rewritten afterwards.
  const removed = await prisma.$transaction(async tx => {
    const old = await tx.wordigo_questions.deleteMany({
      where: { question_type: type, collection: { in: collections as string[] } },
    });

    for (let offset = 0; offset < questions.length; offset += INSERT_BATCH_SIZE) {
      await tx.wordigo_questions.createMany({ data: rowsOf(questions.slice(offset, offset + INSERT_BATCH_SIZE)) });
      logProgress(offset, questions.length);
    }

    return old.count;
  }, { maxWait: 30_000, timeout: 20 * 60_000 });

  console.log(`  switched over; ${removed.toLocaleString()} old questions removed`);

  // The removed rows' space is free for the next type's questions
  await reclaim('wordigo_questions');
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
  console.log(`Question types: ${args.types.join(', ')}`);
  console.log(args.write ? 'Mode: WRITE' : 'Mode: dry run (nothing will be written)');

  // The words retired in the admin (the word_decisions table) count exactly as
  // the built-in list does: none becomes a question, and none goes into a pool.
  // Their questions are switched off in the bank, so they are not among "the
  // words the bank has now", and a rebuild does not report them as lost.
  await retirementsUpToDate({ now: true });
  const decisionsInForce = retirementStamp() ? retirementStamp().split(',').length : 0;
  console.log(`Retired words: the built-in list, and ${decisionsInForce.toLocaleString()} decision(s) made in the admin`);

  let started = Date.now();
  console.log('\nLoading the dictionary...');
  const lexicon = await loadLexicon(prisma);
  console.log(`  ${lexicon.synsets.size.toLocaleString()} meanings loaded in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  // The words the bank has now. A full rebuild keeps to them unless told otherwise.
  const existing = await readExisting(args.collections);
  const isFullBuild = !args.bands && !args.limitPerBand && args.types.includes(QUESTION_TYPE_DEFINITION);
  const keepWordList = !!existing && existing.length > 0 && !args.allowWordChanges && !args.bands && !args.limitPerBand;

  started = Date.now();
  const { questions, options, report } = generateQuestionBank(lexicon, {
    keepSenseIds: keepWordList ? new Set(existing!.map(row => row.senseid)) : undefined,
    collections: args.collections,
    types: args.types,
    bands: args.bands,
    limitPerBand: args.limitPerBand,
    seed: args.seed,
  });
  console.log(`  ${report.questionsBuilt.toLocaleString()} questions and ${report.optionsBuilt.toLocaleString()} answer options built in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  printCounts('Questions by collection', report.questionsByCollection);
  printCounts('Questions by collection and band', report.questionsByCollectionAndBand, true);
  printCounts('Questions by type and band', report.questionsByTypeAndBand, true);
  printCounts(`Ordinary words removed by curation rule (of ${report.sensesConsidered.toLocaleString()} senses)`, report.rejectedByReason);
  printCounts('Named entities removed by curation rule', report.properNounsRejectedByReason);
  console.log(`\nDropped for lack of three fair wrong answers: ${report.droppedForLackOfDistractors.toLocaleString()}`);
  if (keepWordList) {
    console.log(
      `Qualifying words not in the bank now, left out to keep the word list as it is: ${report.leftOutToKeepWordList.toLocaleString()}`
      + ' (--allow-word-changes lets them in)'
    );
  }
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
  let change: WordListChange = { added: 0, removedSenseIds: [] };
  let removed = { retired: 0, others: [] as string[] };
  if (existing && existing.length > 0 && isFullBuild) {
    change = compareWithExisting(
      existing,
      questions.filter(question => question.questionType === QUESTION_TYPE_DEFINITION)
    );
    removed = sortRemovedWords(lexicon, change.removedSenseIds);
  }
  const wordsThatDiffer = change.added + change.removedSenseIds.length;

  printSamples(questions, options, args.samples, args.seed);
  printTypedSamples(questions, options, args.samples, args.seed);

  if (!args.write) {
    console.log('\nDry run only. Re-run with --write to store these questions.');
    return;
  }

  if (args.replace && wordsThatDiffer > 0 && !args.allowWordChanges) {
    // Retired words leaving, and nothing else changing, is what --allow-retirements is for
    const onlyRetirements = change.added === 0 && removed.others.length === 0;
    if (!(args.allowRetirements && onlyRetirements)) {
      throw new Error(
        `Not written: ${wordsThatDiffer.toLocaleString()} words would be added to or removed from the game (see the comparison above). `
        + (onlyRetirements
          ? `All ${removed.retired.toLocaleString()} are retired words leaving. If that is intended, re-run with --allow-retirements.`
          : args.allowRetirements
            ? `--allow-retirements only covers retired words leaving: ${change.added.toLocaleString()} would be added and `
              + `${removed.others.length.toLocaleString()} would leave for another reason. Nothing was written.`
            : 'If that is intended, re-run with --allow-word-changes.')
      );
    }
    console.log(`\n--allow-retirements: ${removed.retired.toLocaleString()} retired words leave the bank; no other word is added or lost.`);
  }

  await writeBank(questions, options, args.collections, args.types, args.replace, args.compact);

  if (args.compact) {
    console.log('\nCompacting the answer options table...');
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

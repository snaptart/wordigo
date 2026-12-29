/**
 * Turns the dictionary into ready-to-serve questions.
 *
 * Pure: takes a loaded Lexicon and returns the questions, the answer options
 * they refer to, and a report of what the curation rules removed. Writing
 * them to the database is the generator script's job
 * (scripts/generateQuestions.ts).
 *
 * A question is a word plus a pool of fair wrong answers - more than are
 * shown at once, so the word does not come back with the same three every
 * time (see draw.ts). Each option (a word with its definition) is stored
 * once and shared by every question that uses it.
 *
 * Questions carry a collection label saying how they were built: 'general'
 * is ordinary vocabulary, 'people' and 'places' are proper names. Games draw
 * on all of them; a player's Word Categories decide what appears.
 */

import { Lexicon, LexSense, LexSynset } from './lexicon';
import {
  headwordRejection,
  Collection,
  DEFAULT_COLLECTION,
  OPTIONAL_COLLECTIONS,
  CURATION_RULES_VERSION,
} from './curation';
import { pickDistractors, DistractorPick, Rng, createRng } from './distractors';
import { buildProperIndex, pickProperDistractors } from './properNouns';
import { DISTRACTORS_PER_QUESTION, POOL_SIZE, countPossibleDraws } from './draw';
import { buildPronunciationData, PronunciationData } from '../utils/pronunciationBuilder';

export const QUESTION_TYPE_DEFINITION = 'definition';

/**
 * One answer option: a word in one meaning, with everything the client needs
 * to show it. Whether it is the right answer or a wrong one depends on the
 * question it is used in.
 */
export interface BankOption {
  senseid: number;
  synsetid: number;
  word: string;
  definition: string;
  pos: string;
  posName?: string;
  difficulty_band: number | null;
  overall_difficulty_score: number | null;
  word_in_definition: boolean | null;
  simpleCategory: string | null;
  pronunciation?: PronunciationData;
}

/** A row for the wordigo_questions table. */
export interface BankQuestion {
  questionType: string;
  collection: Collection;
  /** The sense being asked about (an option's senseid) */
  senseId: number;
  difficultyBand: number;
  pos: string;
  lexdomainId: number;
  wordLength: number;
  /** The pool of wrong answers, in tier order: closest relatives first */
  distractorSenseIds: number[];
  /** The rule that found each pool entry, e.g. "level3_sibling" (same order) */
  distractorStrategies: string[];
  rulesVersion: number;
}

export interface GenerationReport {
  sensesConsidered: number;
  questionsBuilt: number;
  optionsBuilt: number;
  /** How many senses each curation rule removed from the general collection */
  rejectedByReason: Record<string, number>;
  /** How many named entities each rule kept out of the people and places questions */
  properNounsRejectedByReason: Record<string, number>;
  /** Eligible words dropped because three fair wrong answers could not be found */
  droppedForLackOfDistractors: number;
  /** Keyed "collection, band N" */
  questionsByCollectionAndBand: Record<string, number>;
  questionsByCollection: Record<string, number>;
  /** Pool entries by the rule that found them */
  distractorsByStrategy: Record<string, number>;
  /** How many different sets of three each question can show, bucketed */
  questionsByVariety: Record<string, number>;
  averagePoolSize: number;
}

export interface GenerationOptions {
  /** Which collections to build (default: all of them) */
  collections?: Collection[];
  /** Only build questions for these difficulty bands */
  bands?: number[];
  /** Stop after this many questions per collection and band */
  limitPerBand?: number;
  /** Seed for the random choices, so a run can be repeated exactly */
  seed?: number;
  /** Wrong answers to store per question (default POOL_SIZE) */
  poolSize?: number;
}

export interface GenerationResult {
  questions: BankQuestion[];
  /** Every option the questions refer to, by senseid */
  options: Map<number, BankOption>;
  report: GenerationReport;
}

const POS_NAMES: Record<string, string> = {
  n: 'noun',
  v: 'verb',
  a: 'adjective',
  r: 'adverb',
  s: 'adjective',
};

/** Suggested seconds to answer, from the length of the definition. */
export function timerForDefinition(definition: string): number {
  // Short (< 40 chars) = 15s, Medium (40-80) = 30s, Long (> 80) = 45s
  return definition.length < 40 ? 15 : definition.length < 80 ? 30 : 45;
}

/** Build the stored form of one answer option. */
export function buildOption(lexicon: Lexicon, sense: LexSense, synset: LexSynset, isName: boolean): BankOption {
  const word = sense.cased || sense.lemma;
  const ipa = lexicon.ipaByWord.get(word);

  return {
    senseid: sense.senseId,
    synsetid: synset.synsetId,
    word,
    definition: synset.definition,
    pos: synset.pos,
    posName: POS_NAMES[synset.pos] || synset.pos,
    difficulty_band: sense.band,
    overall_difficulty_score: sense.difficultyScore,
    word_in_definition: sense.wordInDefinition,
    simpleCategory: lexicon.categoryByLexdomain.get(synset.lexdomainId) ?? null,
    // Guessing syllable breaks works for ordinary words but mangles names,
    // so a name only gets a pronunciation when a real transcription exists
    pronunciation: isName && !ipa
      ? undefined
      : buildPronunciationData(word, ipa, lexicon.syllableCountByWord.get(word)),
  };
}

/** Build one question row from a word and its pool of wrong answers. */
export function buildQuestion(
  lexicon: Lexicon,
  target: LexSense,
  pool: DistractorPick[],
  collection: Collection = DEFAULT_COLLECTION
): BankQuestion {
  const targetSynset = lexicon.synsets.get(target.synsetId)!;

  return {
    questionType: QUESTION_TYPE_DEFINITION,
    collection,
    senseId: target.senseId,
    // A named entity's senses are scored separately; any of them will do
    difficultyBand: target.band ?? targetSynset.members.find(member => member.band)?.band ?? 3,
    pos: targetSynset.pos,
    lexdomainId: targetSynset.lexdomainId,
    wordLength: (target.cased || target.lemma).length,
    distractorSenseIds: pool.map(pick => pick.sense.senseId),
    distractorStrategies: pool.map(pick => pick.strategy),
    rulesVersion: CURATION_RULES_VERSION,
  };
}

function varietyBucket(possibleDraws: number): string {
  if (possibleDraws <= 1) return '1 set (always the same three)';
  if (possibleDraws <= 9) return '2-9 sets';
  if (possibleDraws <= 30) return '10-30 sets';
  return 'more than 30 sets';
}

/**
 * Build every question the curation rules allow.
 */
export function generateQuestionBank(lexicon: Lexicon, options: GenerationOptions = {}): GenerationResult {
  const rng: Rng = createRng(options.seed ?? 1);
  const poolSize = Math.max(options.poolSize ?? POOL_SIZE, DISTRACTORS_PER_QUESTION);
  const bands = options.bands && options.bands.length > 0 ? new Set(options.bands) : null;
  const collections = new Set<Collection>(
    options.collections && options.collections.length > 0
      ? options.collections
      : [DEFAULT_COLLECTION, ...OPTIONAL_COLLECTIONS]
  );

  const questions: BankQuestion[] = [];
  const bankOptions = new Map<number, BankOption>();
  let poolEntries = 0;

  const report: GenerationReport = {
    sensesConsidered: 0,
    questionsBuilt: 0,
    optionsBuilt: 0,
    rejectedByReason: {},
    properNounsRejectedByReason: {},
    droppedForLackOfDistractors: 0,
    questionsByCollectionAndBand: {},
    questionsByCollection: {},
    distractorsByStrategy: {},
    questionsByVariety: {},
    averagePoolSize: 0,
  };

  const hasRoom = (collection: Collection, band: number): boolean => {
    if (bands && !bands.has(band)) return false;
    if (!options.limitPerBand) return true;
    return (report.questionsByCollectionAndBand[`${collection}, band ${band}`] || 0) < options.limitPerBand;
  };

  const add = (target: LexSense, pool: DistractorPick[], collection: Collection) => {
    const isName = collection !== DEFAULT_COLLECTION;
    const question = buildQuestion(lexicon, target, pool, collection);
    questions.push(question);

    const remember = (sense: LexSense, synset: LexSynset) => {
      if (!bankOptions.has(sense.senseId)) {
        bankOptions.set(sense.senseId, buildOption(lexicon, sense, synset, isName));
      }
    };
    remember(target, lexicon.synsets.get(target.synsetId)!);
    for (const pick of pool) remember(pick.sense, pick.synset);

    report.questionsBuilt++;
    poolEntries += pool.length;
    const key = `${collection}, band ${question.difficultyBand}`;
    report.questionsByCollectionAndBand[key] = (report.questionsByCollectionAndBand[key] || 0) + 1;
    report.questionsByCollection[collection] = (report.questionsByCollection[collection] || 0) + 1;
    for (const pick of pool) {
      report.distractorsByStrategy[pick.strategy] = (report.distractorsByStrategy[pick.strategy] || 0) + 1;
    }
    const variety = varietyBucket(countPossibleDraws(question.distractorStrategies));
    report.questionsByVariety[variety] = (report.questionsByVariety[variety] || 0) + 1;
  };

  // --- Ordinary vocabulary ---

  if (collections.has(DEFAULT_COLLECTION)) {
    for (const sense of lexicon.allSenses()) {
      report.sensesConsidered++;

      const synset = lexicon.synsets.get(sense.synsetId)!;
      const rejection = headwordRejection({
        lemma: sense.lemma,
        isCased: !!sense.cased,
        senseNumber: sense.senseNumber,
        band: sense.band,
        definition: synset.definition,
      });

      if (rejection) {
        report.rejectedByReason[rejection] = (report.rejectedByReason[rejection] || 0) + 1;
        continue;
      }

      const band = sense.band!;
      if (!hasRoom(DEFAULT_COLLECTION, band)) continue;

      const pool = pickDistractors(lexicon, sense, band, rng, poolSize);
      if (pool.length < DISTRACTORS_PER_QUESTION) {
        report.droppedForLackOfDistractors++;
        continue;
      }

      add(sense, pool, DEFAULT_COLLECTION);
    }
  }

  // --- Named people and places ---

  if (OPTIONAL_COLLECTIONS.some(collection => collections.has(collection))) {
    const properIndex = buildProperIndex(lexicon);
    report.properNounsRejectedByReason = properIndex.rejectedByReason;

    for (const entry of properIndex.entries) {
      if (!collections.has(entry.collection)) continue;

      const band = entry.sense.band ?? entry.synset.members.find(member => member.band)?.band ?? 3;
      if (!hasRoom(entry.collection, band)) continue;

      const pool = pickProperDistractors(lexicon, properIndex, entry, band, rng, poolSize);
      if (pool.length < DISTRACTORS_PER_QUESTION) {
        report.droppedForLackOfDistractors++;
        continue;
      }

      add(entry.sense, pool, entry.collection);
    }
  }

  report.optionsBuilt = bankOptions.size;
  report.averagePoolSize = questions.length > 0 ? poolEntries / questions.length : 0;

  return { questions, options: bankOptions, report };
}

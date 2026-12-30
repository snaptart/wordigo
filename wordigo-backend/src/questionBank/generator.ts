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

import { Lexicon, LexSense, LexSynset, namesOf } from './lexicon';
import {
  headwordRejection,
  Collection,
  DEFAULT_COLLECTION,
  OPTIONAL_COLLECTIONS,
  CURATION_RULES_VERSION,
} from './curation';
import { pickDistractors, DistractorPick, LookalikeFinder, Rng, createRng } from './distractors';
import { BandCalculator } from './rarity';
import { LookalikeIndex } from './lookalikes';
import { isUsableDistractorDefinition, isUsableDistractorSense, normalizePos } from './curation';
import { buildProperIndex, pickProperDistractors, ProperIndex } from './properNouns';
import { DISTRACTORS_PER_QUESTION, POOL_SIZE, countPossibleDraws } from './draw';
import { buildPronunciationData, PronunciationData } from '../utils/pronunciationBuilder';
import { posName } from '../utils/words';
import {
  QUESTION_TYPE_DEFINITION,
  QUESTION_TYPE_WORD,
  QUESTION_TYPE_NOT_MEANING,
  QUESTION_TYPE_ANTONYM,
  QUESTION_TYPES,
  QuestionType,
  TypedQuestionParts,
  buildWordQuestion,
  buildAntonymQuestion,
  buildNotMeaningQuestion,
} from './questionTypes';

export { QUESTION_TYPE_DEFINITION };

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
  /**
   * The senses that are the right pick, for the types where that is not the
   * word itself (see questionTypes.ts). Not set for the classic type.
   */
  answerSenseIds?: number[];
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
  /** Words that qualify but were left out because the word list is being kept as it is (see keepSenseIds) */
  leftOutToKeepWordList: number;
  /** Keyed "collection, band N"; the classic type only */
  questionsByCollectionAndBand: Record<string, number>;
  /** Every type, keyed "type, band N" */
  questionsByTypeAndBand: Record<string, number>;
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
  /** Which question types to build (default: all of them). The others are built from the classic one's words. */
  types?: QuestionType[];
  /** Only build questions for these difficulty bands */
  bands?: number[];
  /** Stop after this many questions per collection and band */
  limitPerBand?: number;
  /** Seed for the random choices, so a run can be repeated exactly */
  seed?: number;
  /** Wrong answers to store per question (default POOL_SIZE) */
  poolSize?: number;
  /**
   * Keep the word list as it is: build questions only for these senses (the
   * ones the bank has now).
   *
   * Whether a borderline word finds three fair wrong answers depends on the
   * luck of the random probes, so a rebuild could otherwise let in a few
   * words that narrowly missed last time, or lose a few that narrowly made
   * it. With this set, the first are left out and the second are tried again
   * until they succeed, so a rebuild changes bands and wrong answers and
   * never which words are asked.
   */
  keepSenseIds?: Set<number>;
}

export interface GenerationResult {
  questions: BankQuestion[];
  /** Every option the questions refer to, by senseid */
  options: Map<number, BankOption>;
  report: GenerationReport;
}

/** Suggested seconds to answer, from the length of the definition. */
export function timerForDefinition(definition: string): number {
  // Short (< 40 chars) = 15s, Medium (40-80) = 30s, Long (> 80) = 45s
  return definition.length < 40 ? 15 : definition.length < 80 ? 30 : 45;
}

/**
 * Build the stored form of one answer option. `band` is the word's
 * difficulty band (see rarity.ts).
 */
export function buildOption(lexicon: Lexicon, sense: LexSense, synset: LexSynset, isName: boolean, band: number | null = sense.band): BankOption {
  const word = sense.cased || sense.lemma;
  const ipa = lexicon.ipaByWord.get(word);

  return {
    senseid: sense.senseId,
    synsetid: synset.synsetId,
    word,
    definition: synset.definition,
    pos: synset.pos,
    posName: posName(synset.pos),
    difficulty_band: band,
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
  collection: Collection = DEFAULT_COLLECTION,
  /** The question's difficulty band (see rarity.ts) */
  band?: number
): BankQuestion {
  const targetSynset = lexicon.synsets.get(target.synsetId)!;

  return {
    questionType: QUESTION_TYPE_DEFINITION,
    collection,
    senseId: target.senseId,
    difficultyBand: band ?? target.band ?? targetSynset.members.find(member => member.band)?.band ?? 3,
    pos: targetSynset.pos,
    lexdomainId: targetSynset.lexdomainId,
    wordLength: (target.cased || target.lemma).length,
    distractorSenseIds: pool.map(pick => pick.sense.senseId),
    distractorStrategies: pool.map(pick => pick.strategy),
    rulesVersion: CURATION_RULES_VERSION,
  };
}

/**
 * Words that can be offered as a look-alike: plain single words in their
 * main sense, with a definition fit to be a wrong answer.
 */
export function buildLookalikeFinder(lexicon: Lexicon): LookalikeFinder {
  const entries: Array<{ word: string; pos: string; value: LexSense }> = [];

  for (const sense of lexicon.allSenses()) {
    if (sense.cased || sense.senseNumber !== 1 || !/^[a-z]+$/.test(sense.lemma)) continue;

    const synset = lexicon.synsets.get(sense.synsetId)!;
    if (!isUsableDistractorDefinition(synset.definition, namesOf(synset))) continue;
    // A retired word is never offered, so it should not take up one of a word's few look-alike places
    if (!isUsableDistractorSense(sense, synset)) continue;

    entries.push({ word: sense.lemma, pos: normalizePos(synset.pos), value: sense });
  }

  const index = new LookalikeIndex(entries);

  return (target: LexSense) => {
    const synset = lexicon.synsets.get(target.synsetId);
    if (!synset) return [];
    // A few more than a question stores, since some will be ruled out as unfair
    return index.find(target.lemma.toLowerCase(), normalizePos(synset.pos), 8).map(entry => entry.value);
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
  const types = new Set<QuestionType>(options.types && options.types.length > 0 ? options.types : QUESTION_TYPES);
  // The other types have their own random choices, so building them (or not)
  // never changes which wrong answers a classic question gets
  const typedRng: Rng = createRng((options.seed ?? 1) + 7919);

  // Bands come from how common a word is, not from the scores in the database
  const rarity = new BandCalculator(lexicon);
  const lookalikes = buildLookalikeFinder(lexicon);

  // Built further down, if names are wanted; an option needs it to know how well known a name is
  let properIndex: ProperIndex | null = null;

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
    leftOutToKeepWordList: 0,
    questionsByCollectionAndBand: {},
    questionsByTypeAndBand: {},
    questionsByCollection: {},
    distractorsByStrategy: {},
    questionsByVariety: {},
    averagePoolSize: 0,
  };

  const keep = options.keepSenseIds;
  const seed = options.seed ?? 1;
  // A word being kept that was unlucky with its wrong answers gets fresh draws
  const RETRIES_FOR_KEPT_WORDS = 8;

  const hasRoom = (collection: Collection, band: number): boolean => {
    if (bands && !bands.has(band)) return false;
    if (!options.limitPerBand) return true;
    return (report.questionsByCollectionAndBand[`${collection}, band ${band}`] || 0) < options.limitPerBand;
  };

  /** Store an option once, however many questions use it. */
  const remember = (sense: LexSense, synset: LexSynset, isName: boolean) => {
    if (!bankOptions.has(sense.senseId)) {
      const optionBand = isName
        ? rarity.ofName(synset, properIndex?.bySynset.get(synset.synsetId)?.mentions)
        : rarity.ofWord(sense);
      bankOptions.set(sense.senseId, buildOption(lexicon, sense, synset, isName, optionBand));
    }
  };

  const countByType = (type: string, band: number) => {
    const key = `${type}, band ${band}`;
    report.questionsByTypeAndBand[key] = (report.questionsByTypeAndBand[key] || 0) + 1;
  };

  /** Add a question of one of the other types, about a word that has a classic question. */
  const addTyped = (type: QuestionType, target: LexSense, parts: TypedQuestionParts | null, band: number) => {
    if (!parts) return;

    const question = buildQuestion(lexicon, target, parts.pool, DEFAULT_COLLECTION, band);
    question.questionType = type;
    if (parts.answers.length > 0) question.answerSenseIds = parts.answers.map(answer => answer.senseId);
    questions.push(question);

    remember(target, lexicon.synsets.get(target.synsetId)!, false);
    for (const pick of parts.pool) remember(pick.sense, pick.synset, false);
    for (const answer of parts.answers) remember(answer, lexicon.synsets.get(answer.synsetId)!, false);

    report.questionsBuilt++;
    countByType(type, band);
  };

  const add = (target: LexSense, pool: DistractorPick[], collection: Collection, band: number) => {
    const isName = collection !== DEFAULT_COLLECTION;
    const question = buildQuestion(lexicon, target, pool, collection, band);
    questions.push(question);

    remember(target, lexicon.synsets.get(target.synsetId)!, isName);
    for (const pick of pool) remember(pick.sense, pick.synset, isName);

    report.questionsBuilt++;
    countByType(QUESTION_TYPE_DEFINITION, question.difficultyBand);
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
        pos: synset.pos,
        isCased: !!sense.cased,
        senseNumber: sense.senseNumber,
        band: sense.band,
        definition: synset.definition,
        names: namesOf(synset),
      });

      if (rejection) {
        report.rejectedByReason[rejection] = (report.rejectedByReason[rejection] || 0) + 1;
        continue;
      }

      if (keep && !keep.has(sense.senseId)) {
        report.leftOutToKeepWordList++;
        continue;
      }

      // The band sets how close the wrong answers are, and what the word is worth
      const band = rarity.ofWord(sense);
      if (!hasRoom(DEFAULT_COLLECTION, band)) continue;

      let pool = pickDistractors(lexicon, sense, band, rng, poolSize, lookalikes);
      for (let attempt = 1; keep && pool.length < DISTRACTORS_PER_QUESTION && attempt <= RETRIES_FOR_KEPT_WORDS; attempt++) {
        pool = pickDistractors(lexicon, sense, band, createRng(seed + sense.senseId * 31 + attempt), poolSize, lookalikes);
      }
      if (pool.length < DISTRACTORS_PER_QUESTION) {
        report.droppedForLackOfDistractors++;
        continue;
      }

      // The classic question is what puts a word in the game. Its pool is
      // always worked out, so the other types can be built from the same words
      // even when the classic type itself is not being rebuilt.
      if (types.has(QUESTION_TYPE_DEFINITION)) add(sense, pool, DEFAULT_COLLECTION, band);

      if (types.has(QUESTION_TYPE_WORD)) {
        addTyped(QUESTION_TYPE_WORD, sense, buildWordQuestion(lexicon, sense, pool), band);
      }
      if (types.has(QUESTION_TYPE_ANTONYM)) {
        addTyped(QUESTION_TYPE_ANTONYM, sense, buildAntonymQuestion(lexicon, sense, band, typedRng, poolSize), band);
      }
      if (types.has(QUESTION_TYPE_NOT_MEANING)) {
        addTyped(QUESTION_TYPE_NOT_MEANING, sense, buildNotMeaningQuestion(lexicon, sense, band, typedRng, lookalikes, poolSize), band);
      }
    }
  }

  // --- Named people and places ---

  if (types.has(QUESTION_TYPE_DEFINITION) && OPTIONAL_COLLECTIONS.some(collection => collections.has(collection))) {
    properIndex = buildProperIndex(lexicon);
    report.properNounsRejectedByReason = properIndex.rejectedByReason;

    for (const entry of properIndex.entries) {
      if (!collections.has(entry.collection)) continue;

      if (keep && !keep.has(entry.sense.senseId)) {
        report.leftOutToKeepWordList++;
        continue;
      }

      const band = rarity.ofName(entry.synset, entry.mentions);
      if (!hasRoom(entry.collection, band)) continue;

      let pool = pickProperDistractors(lexicon, properIndex, entry, band, rng, poolSize);
      for (let attempt = 1; keep && pool.length < DISTRACTORS_PER_QUESTION && attempt <= RETRIES_FOR_KEPT_WORDS; attempt++) {
        pool = pickProperDistractors(lexicon, properIndex, entry, band, createRng(seed + entry.sense.senseId * 31 + attempt), poolSize);
      }
      if (pool.length < DISTRACTORS_PER_QUESTION) {
        report.droppedForLackOfDistractors++;
        continue;
      }

      add(entry.sense, pool, entry.collection, band);
    }
  }

  report.optionsBuilt = bankOptions.size;
  const classicCount = questions.filter(question => question.questionType === QUESTION_TYPE_DEFINITION).length;
  report.averagePoolSize = classicCount > 0 ? poolEntries / classicCount : 0;

  return { questions, options: bankOptions, report };
}

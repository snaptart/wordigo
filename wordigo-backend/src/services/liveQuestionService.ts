/**
 * Live Question Service
 *
 * Builds a question straight from the dictionary, one word at a time. This is
 * the fallback for when the question bank cannot supply enough (it has not
 * been generated, it is switched off, or a player's filters leave too few):
 * it costs dozens of queries per question and applies almost none of the
 * bank's curation, so it is never the first choice. It does apply the two
 * rules that are about what a player must never be shown: a retired word
 * (questionBank/retiredWords.ts) and a definition the dictionary marks as
 * offensive are skipped, as the word asked and as a wrong answer.
 *
 * Wrong answers come from the five-level scheme in difficulty_rules.md
 * (linguistWrongDefinitionService), the same scheme the bank is built with.
 */

import prisma from '../utils/prisma';
import { GameWord, WordData, fetchPronunciationData, getSimpleCategoryDisplayName } from './wordService';
import { getLinguistWrongDefinitions } from './linguistWrongDefinitionService';
import { ResolvedWordSelection, WORD_LENGTH_THRESHOLDS } from './wordSelectionService';
import { timerForDefinition } from '../questionBank/generator';
import { DISTRACTORS_PER_QUESTION } from '../questionBank/draw';
import { posName, displayWord } from '../utils/words';
import { isOffensiveDefinition } from '../questionBank/curation';
import { isRetired } from '../questionBank/retiredWords';
import { retirementsUpToDate } from './retirementService';

/**
 * Can this word, in this meaning, be shown at all: as the word asked, or as
 * the word behind a wrong answer?
 */
export function isFitToShow(word: { lemma: string; cased?: string | null; pos?: string; definition: string }): boolean {
  return !isOffensiveDefinition(word.definition)
    && !isRetired({ lemma: word.lemma, cased: word.cased, pos: word.pos, definition: word.definition });
}

const SENSE_INCLUDE = {
  words: true,
  synsets: {
    include: {
      lexdomains: true
    }
  },
  casedwords: true,
  wordigo_difficulty_calculated: true
} as const;

// Words tried before giving up on a set of filters (a random word may be the
// wrong length, or have no three fair wrong answers)
const MAX_ATTEMPTS = 50;

let senseIdRange: Promise<{ min: number; max: number }> | null = null;

function getSenseIdRange(): Promise<{ min: number; max: number }> {
  if (!senseIdRange) {
    senseIdRange = prisma.senses
      .aggregate({ _min: { senseid: true }, _max: { senseid: true } })
      .then(result => ({
        min: result._min.senseid ?? 1,
        max: result._max.senseid ?? 1
      }));
    senseIdRange.catch(() => {
      // Don't cache a failed lookup
      senseIdRange = null;
    });
  }
  return senseIdRange;
}

/**
 * Pick a random sense matching the filters.
 *
 * Jumps to a random sense id and takes the next matching sense, wrapping round
 * to the start if there is none after it. This is a single indexed lookup and
 * can reach every matching sense.
 */
async function pickRandomSense(whereClause: object) {
  const { min, max } = await getSenseIdRange();
  const pivot = min + Math.floor(Math.random() * (max - min + 1));

  const atOrAfterPivot = await prisma.senses.findFirst({
    where: { AND: [whereClause, { senseid: { gte: pivot } }] },
    orderBy: { senseid: 'asc' },
    include: SENSE_INCLUDE
  });

  if (atOrAfterPivot) return atOrAfterPivot;

  return prisma.senses.findFirst({
    where: { AND: [whereClause, { senseid: { lt: pivot } }] },
    orderBy: { senseid: 'asc' },
    include: SENSE_INCLUDE
  });
}

/**
 * Build one question for a player's filters.
 *
 * Throws if no word matching the filters can be given three fair wrong
 * answers; the caller decides whether to try again.
 */
export async function buildLiveQuestion(selection: ResolvedWordSelection): Promise<GameWord> {
  const { difficultyBand, wordLengthFilter, allowObscureWords, categoryDomainIds } = selection;

  // isFitToShow asks whether a word is retired: make sure it knows of the words retired in the admin
  await retirementsUpToDate();

  const whereClause: Record<string, unknown> = {};

  if (difficultyBand) {
    whereClause.wordigo_difficulty_calculated = { difficulty_band: difficultyBand };
  }

  // The player's Word Categories
  if (categoryDomainIds && categoryDomainIds.length > 0) {
    whereClause.synsets = { lexdomainid: { in: categoryDomainIds } };
  }

  if (!allowObscureWords) {
    whereClause.AND = [
      {
        OR: [
          { wordigo_difficulty_calculated: { word_in_definition: false } },
          { wordigo_difficulty_calculated: { word_in_definition: null } }
        ]
      }
    ];
  }

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const sense = await pickRandomSense(whereClause);

    if (!sense) {
      throw new Error('No words match these filters');
    }

    if (wordLengthFilter !== 'all') {
      const threshold = WORD_LENGTH_THRESHOLDS[wordLengthFilter];
      const length = sense.words.lemma.length;
      if (length < threshold.min || length > threshold.max) continue;
    }

    // Never a retired word or an offensive definition, whatever else the fallback lets through
    if (!isFitToShow({
      lemma: sense.words.lemma,
      cased: sense.casedwords?.cased,
      pos: sense.synsets.pos,
      definition: sense.synsets.definition,
    })) continue;

    const difficulty = sense.wordigo_difficulty_calculated;

    const correct: WordData = {
      wordid: sense.words.wordid,
      lemma: sense.words.lemma,
      cased: sense.casedwords?.cased,
      definition: sense.synsets.definition,
      casedwordid: sense.casedwordid,
      synsetid: sense.synsetid,
      senseid: sense.senseid,
      lexdomainid: sense.synsets.lexdomainid,
      lexdomainname: sense.synsets.lexdomains.lexdomainname,
      simpleCategory: await getSimpleCategoryDisplayName(difficulty?.lexdomain_category),
      pos: sense.synsets.pos,
      posName: posName(sense.synsets.pos),
      word_in_definition: difficulty?.word_in_definition ?? null,
      def_num_chars: difficulty?.def_char_count ?? null,
      overall_difficulty_score: difficulty?.overall_difficulty_score ? Number(difficulty.overall_difficulty_score) : null,
      difficulty_band: difficulty?.difficulty_band ?? null,
    };

    const word = displayWord(correct);

    // The wrong definitions and the headword's pronunciation don't depend on
    // each other, so fetch them together
    const [wrongWords, pronunciation] = await Promise.all([
      findWrongWords(correct, selection),
      fetchPronunciationData(word)
    ]);

    // A word the dictionary cannot find three wrong answers for is skipped
    if (wrongWords.length < DISTRACTORS_PER_QUESTION) continue;

    return {
      correctWord: {
        ...correct,
        word,
        goodDefinition: correct.definition,
        strategy: 'correct',
        pronunciation,
      },
      wrongWords,
      // Random definition order (0-3, which position has the correct answer)
      defOrder: Math.floor(Math.random() * 4),
      timer: timerForDefinition(correct.definition),
    };
  }

  throw new Error('Could not build a question for these filters');
}

/** Three wrong answers for a word, at the difficulty the selection asks for. */
async function findWrongWords(
  correct: WordData,
  selection: ResolvedWordSelection
): Promise<GameWord['wrongWords']> {
  const results = await getLinguistWrongDefinitions(
    correct,
    selection.difficultyBand || correct.difficulty_band || 3,
    {
      wordLengthFilter: selection.wordLengthFilter,
      categoryDomainIds: selection.categoryDomainIds,
      allowObscureWords: selection.allowObscureWords,
      excludeSynsetIds: [correct.synsetid],
      excludeLemmas: [correct.lemma.toLowerCase()]
    }
  );

  const chosen = results
    .filter(result => isFitToShow({
      lemma: result.word.lemma,
      cased: result.word.cased,
      pos: result.word.pos,
      definition: result.word.definition,
    }))
    .slice(0, DISTRACTORS_PER_QUESTION);
  const pronunciations = await Promise.all(
    chosen.map(result => fetchPronunciationData(displayWord(result.word)))
  );

  return chosen.map((result, index) => ({
    ...result.word,
    word: displayWord(result.word),
    badDefinition: result.word.definition,
    strategy: result.strategy,
    pronunciation: pronunciations[index],
  }));
}

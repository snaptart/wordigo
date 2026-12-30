/**
 * Option Detail Service
 *
 * The "dictionary entry" behind each of a question's definitions: which word
 * it really defines, how that word is pronounced, and - for the word the
 * question asked about - an example sentence and its synonyms.
 *
 * This is the information that gives a question away, so it is never sent
 * with the question. It is looked up only when the player asks for it (the
 * divulge button) or once the word has been answered (the reveal), from the
 * senses the server recorded for the question.
 */

import prisma from '../utils/prisma';
import { getBankOptionDetails } from './questionBankService';
import { fetchPronunciationData, getSimpleCategoryDisplayName } from './wordService';
import { posName, displayWordOfSense } from '../utils/words';
import { retiredWordIn } from '../questionBank/retiredWords';
import { retirementsUpToDate } from './retirementService';

export interface OptionDetail {
  word: string;
  /** What the word means in this sense. Shown when the options were words. */
  definition?: string;
  pos?: string;
  posName?: string;
  ipa?: string;
  syllables?: string[];
  /** The word with its syllable breaks marked, e.g. "a·ban·don" */
  formattedSyllables?: string;
  simpleCategory?: string | null;
  /** The rule that picked this as a wrong answer, or 'correct'. Not always known. */
  strategy?: string;
  difficultyBand?: number | null;
  overallDifficultyScore?: number | null;
  /** Example sentences for this meaning. Only on the word the question asked about. */
  examples?: string[];
  /** Other words with this meaning. Only on the word the question asked about. */
  synonyms?: string[];
}

export const MAX_EXAMPLES = 2;
export const MAX_SYNONYMS = 6;

/**
 * Details for a question's options, in the order `senseIds` is given.
 * `correctSenseId` is the sense that is the right pick. `question` says what
 * kind of question it was and which word it was about (the right pick
 * itself, unless given).
 */
export async function loadOptionDetails(
  correctSenseId: number,
  senseIds: number[],
  question: { questionType?: string; subjectSenseId?: number } = {}
): Promise<OptionDetail[]> {
  const details = new Map<number, OptionDetail>();

  // The synonyms leave out retired words: make sure the ones retired in the admin are known
  await retirementsUpToDate();

  // Questions from the bank: everything is already stored with the options
  const [banked, extras] = await Promise.all([
    getBankOptionDetails(question.subjectSenseId ?? correctSenseId, senseIds, question.questionType),
    loadEntryExtras(correctSenseId),
  ]);

  for (const [senseId, option] of banked) {
    details.set(senseId, {
      word: option.word,
      definition: option.definition,
      pos: option.pos,
      posName: option.posName,
      ipa: option.pronunciation?.ipa,
      syllables: option.pronunciation?.syllables,
      formattedSyllables: option.pronunciation?.formattedSyllables,
      simpleCategory: option.simpleCategory,
      strategy: option.strategy,
      difficultyBand: option.difficulty_band,
      overallDifficultyScore: option.overall_difficulty_score,
    });
  }

  // Questions built live: read the same facts from the dictionary
  const missing = senseIds.filter(senseId => !details.has(senseId));
  if (missing.length > 0) {
    for (const [senseId, detail] of await describeSenses(missing)) {
      details.set(senseId, detail);
    }
  }

  return senseIds.map(senseId => {
    const detail = details.get(senseId) ?? { word: '' };
    if (senseId !== correctSenseId) return detail;

    return {
      ...detail,
      strategy: 'correct',
      examples: pickExamples(detail.word, extras.examples),
      synonyms: shownSynonyms(extras.synonyms),
    };
  });
}

/**
 * Choose which example sentences to show for a word. WordNet's examples
 * belong to the meaning, so some use a synonym rather than the word itself;
 * the ones that use the word come first.
 */
export function pickExamples(word: string, examples: string[], max: number = MAX_EXAMPLES): string[] {
  const stem = word.toLowerCase().replace(/(?:e|es|ed|ing|s|y)$/, '');
  const usesWord = (example: string) => stem.length >= 3 && example.toLowerCase().includes(stem);

  return [
    ...examples.filter(usesWord),
    ...examples.filter(example => !usesWord(example)),
  ].slice(0, max);
}

/**
 * The synonyms to list in the reveal. The dictionary's list for a meaning can
 * hold a retired word (questionBank/retiredWords.ts): "midget" beside
 * "dwarf", "crippled" beside "lame". Those are left out.
 */
export function shownSynonyms(synonyms: string[], max: number = MAX_SYNONYMS): string[] {
  return synonyms.filter(word => !retiredWordIn(word, word)).slice(0, max);
}

/**
 * Example sentences and synonyms for one sense, straight from the dictionary.
 * Best effort: a failure here leaves the entry without them.
 */
async function loadEntryExtras(senseId: number): Promise<{ examples: string[]; synonyms: string[] }> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ kind: string; text: string }>>(
      `SELECT kind, text FROM (
         SELECT 'example' AS kind, sa.sample AS text, sa.sampleid AS position
           FROM senses s
           JOIN samples sa ON sa.synsetid = s.synsetid
          WHERE s.senseid = $1
         UNION ALL
         SELECT 'synonym', COALESCE(cw.cased, w.lemma), COALESCE(other.sensenum, 99)
           FROM senses s
           JOIN senses other ON other.synsetid = s.synsetid AND other.senseid <> s.senseid
           JOIN words w ON w.wordid = other.wordid
           LEFT JOIN casedwords cw ON cw.casedwordid = other.casedwordid AND other.casedwordid > 0
          WHERE s.senseid = $1
       ) entry
       ORDER BY kind, position`,
      senseId
    );

    return {
      examples: rows.filter(row => row.kind === 'example').map(row => row.text),
      synonyms: rows.filter(row => row.kind === 'synonym').map(row => row.text),
    };
  } catch (error) {
    console.warn(
      '[OptionDetail] Could not read examples and synonyms:',
      error instanceof Error ? error.message.split('\n').pop() : error
    );
    return { examples: [], synonyms: [] };
  }
}

async function describeSenses(senseIds: number[]): Promise<Map<number, OptionDetail>> {
  const senses = await prisma.senses.findMany({
    where: { senseid: { in: senseIds } },
    include: {
      words: true,
      synsets: true,
      casedwords: true,
      wordigo_difficulty_calculated: true,
    },
  });

  const described = await Promise.all(
    senses.map(async (sense): Promise<[number, OptionDetail]> => {
      const difficulty = sense.wordigo_difficulty_calculated;
      const word = displayWordOfSense(sense);

      const [pronunciation, simpleCategory] = await Promise.all([
        fetchPronunciationData(word),
        getSimpleCategoryDisplayName(difficulty?.lexdomain_category),
      ]);

      return [sense.senseid, {
        word,
        definition: sense.synsets.definition,
        pos: sense.synsets.pos,
        posName: posName(sense.synsets.pos),
        ipa: pronunciation?.ipa,
        syllables: pronunciation?.syllables,
        formattedSyllables: pronunciation?.formattedSyllables,
        simpleCategory,
        difficultyBand: difficulty?.difficulty_band ?? null,
        overallDifficultyScore: difficulty?.overall_difficulty_score != null
          ? Number(difficulty.overall_difficulty_score)
          : null,
      }];
    })
  );

  return new Map(described);
}

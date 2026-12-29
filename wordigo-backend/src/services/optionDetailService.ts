/**
 * Option Detail Service
 *
 * The "dictionary entry" behind each of a question's definitions: which word
 * it really defines, how that word is pronounced, and so on.
 *
 * This is the information that gives a question away, so it is never sent
 * with the question. It is looked up only when the player asks for it
 * (the divulge button), from the senses the server recorded for the question.
 */

import prisma from '../utils/prisma';
import { getBankOptionDetails } from './questionBankService';
import { fetchPronunciationData, getPosName, getSimpleCategoryDisplayName } from './wordService';

export interface OptionDetail {
  word: string;
  pos?: string;
  posName?: string;
  ipa?: string;
  syllables?: string[];
  simpleCategory?: string | null;
  /** The rule that picked this as a wrong answer, or 'correct'. Not always known. */
  strategy?: string;
  difficultyBand?: number | null;
  overallDifficultyScore?: number | null;
}

/**
 * Details for a question's options, in the order `senseIds` is given.
 * `correctSenseId` is the sense the question asks about.
 */
export async function loadOptionDetails(correctSenseId: number, senseIds: number[]): Promise<OptionDetail[]> {
  const details = new Map<number, OptionDetail>();

  // Questions from the bank: everything is already stored with the options
  const banked = await getBankOptionDetails(correctSenseId, senseIds);
  for (const [senseId, option] of banked) {
    details.set(senseId, {
      word: option.word,
      pos: option.pos,
      posName: option.posName,
      ipa: option.pronunciation?.ipa,
      syllables: option.pronunciation?.syllables,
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
    return senseId === correctSenseId ? { ...detail, strategy: 'correct' } : detail;
  });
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
      const word = sense.casedwordid && sense.casedwordid > 0 && sense.casedwords?.cased
        ? sense.casedwords.cased
        : sense.words.lemma;

      const [pronunciation, simpleCategory] = await Promise.all([
        fetchPronunciationData(word),
        getSimpleCategoryDisplayName(difficulty?.lexdomain_category),
      ]);

      return [sense.senseid, {
        word,
        pos: sense.synsets.pos,
        posName: getPosName(sense.synsets.pos),
        ipa: pronunciation?.ipa,
        syllables: pronunciation?.syllables,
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

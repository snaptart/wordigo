/**
 * The question types beyond the classic one.
 *
 *   definition   (classic) a word and four definitions: pick the word's
 *   word         a definition and four words: pick the word it defines
 *   not_meaning  a word and four definitions, three of them real meanings of
 *                it: pick the one that is not (band 4 and up only)
 *   antonym      a word and four words: pick its opposite
 *
 * Every type follows the classic rule: the word's band sets how close the
 * wrong answers sit to the right one (difficulty_rules.md). They reuse the
 * classic machinery for finding relatives at a given closeness
 * (distractors.ts) and add what each type needs to stay fair:
 *
 *   word         no option may be another word for the same meaning, a word
 *                whose own definition says nearly the same, or a word that
 *                appears in the definition
 *   antonym      no wrong option may itself be an opposite; at the hard end
 *                one option is a synonym, the classic trap
 *   not_meaning  the odd one out must be clearly not a meaning: it is never
 *                a close relative's definition, because a dictionary's list
 *                of a word's meanings is not exhaustive enough to rule those out
 *
 * A question of any of these types is only built for a word that already has
 * a classic question, so the new types never add a word to the game. A
 * retired word (retiredWords.ts) has no classic question, so it has none of
 * these either; nor is one ever an option, an opposite or a "real meaning".
 *
 * Fill-the-blank was tried next and not built: WordNet's example sentences
 * are too short and general ("an ____ person", "____ behavior") for close
 * wrong answers to be ruled out by the sentence, so the question is either
 * unfair (bands 3 to 5) or trivial (far wrong answers).
 *
 * Pure: works on the in-memory Lexicon.
 */

import { Lexicon, LexSense, LexSynset, namesOf } from './lexicon';
import { DistractorPick, LookalikeFinder, Rng, pickDistractors } from './distractors';
import { isUsableDistractorDefinition, isUsableDistractorSense, normalizePos, definitionGivesAwayWord } from './curation';
import { DISTRACTORS_PER_QUESTION, POOL_SIZE } from './draw';

export const QUESTION_TYPE_DEFINITION = 'definition';
export const QUESTION_TYPE_WORD = 'word';
export const QUESTION_TYPE_NOT_MEANING = 'not_meaning';
export const QUESTION_TYPE_ANTONYM = 'antonym';

/** Every type the bank can hold, classic first. */
export const QUESTION_TYPES = [
  QUESTION_TYPE_DEFINITION,
  QUESTION_TYPE_WORD,
  QUESTION_TYPE_NOT_MEANING,
  QUESTION_TYPE_ANTONYM,
] as const;

export type QuestionType = typeof QUESTION_TYPES[number];

/** The types mixed in beside the classic one. */
export const EXTRA_QUESTION_TYPES: QuestionType[] = [QUESTION_TYPE_WORD, QUESTION_TYPE_NOT_MEANING, QUESTION_TYPE_ANTONYM];

export function isQuestionType(value: unknown): value is QuestionType {
  return typeof value === 'string' && (QUESTION_TYPES as readonly string[]).includes(value);
}

/** "Which is not a meaning" is only asked of words at this band or above. */
export const NOT_MEANING_MIN_BAND = 4;

/** Real meanings shown in a "which is not a meaning" question. */
export const TRUE_MEANINGS_SHOWN = 3;

/** How a wrong option of a "not a meaning" question is labelled: it is a real meaning of the word. */
export const STRATEGY_TRUE_SENSE = 'true_sense';

/** What a new-type question is made of, beyond the word it is about. */
export interface TypedQuestionParts {
  /**
   * The senses that are the right pick, when that is not the word itself:
   * the antonyms, or the definitions that are not a meaning. One is drawn
   * each time the question is asked. Empty when the word itself is the answer.
   */
  answers: LexSense[];
  /** The other options: wrong ones, or (not_meaning) the word's other real meanings */
  pool: DistractorPick[];
}

/**
 * A number written in Roman numerals ("lviii": "being eight more than
 * fifty"). Fine as a definition, absurd as a word to choose between.
 */
export function isRomanNumeral(lemma: string, definition: string): boolean {
  return /^[ivxlcdm]+$/.test(lemma.toLowerCase()) && /^(being|denoting) .*\b(more than|a quantity)\b/.test(definition);
}

/** A word that can be shown as an option on its own: not a name, not a numeral. */
function isPlainOptionWord(sense: LexSense, synset: LexSynset): boolean {
  return !sense.cased && !isRomanNumeral(sense.lemma, synset.definition);
}

// ---------------------------------------------------------------- word

const FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'of', 'or', 'and', 'to', 'in', 'for', 'with', 'by', 'that', 'is', 'are', 'as', 'on', 'at',
  'from', 'be', 'being', 'which', 'who', 'it', 'its', 'not', 'into', 'than', 'etc', 'especially', 'usually', 'something', 'someone',
]);

function contentWords(definition: string): Set<string> {
  return new Set(
    definition.toLowerCase().split(/[^a-z]+/).filter(token => token.length > 1 && !FUNCTION_WORDS.has(token))
  );
}

/**
 * Do two definitions say nearly the same thing in nearly the same words?
 * "a strong sexual desire" and "a feeling of strong sexual desire" do. A word
 * defined like that would be as good an answer as the word asked for.
 */
export function definitionsNearlyTheSame(first: string, second: string): boolean {
  const a = contentWords(first);
  const b = contentWords(second);
  if (a.size === 0 || b.size === 0) return false;

  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;

  // One says everything the other says (and there is enough said to judge by)...
  if (shared === Math.min(a.size, b.size) && shared >= 2) return true;
  // ...or most of the words are the same
  return shared / (a.size + b.size - shared) >= 0.6;
}

/**
 * The wrong words for "which word does this define?", from the classic pool
 * for the same word. A candidate is dropped if its word is another word for
 * the same meaning (it would be a second right answer), or is itself in the
 * definition (it would read as a hint).
 *
 * The definition never names the word it defines: the classic curation
 * already refuses such words, and only they get here.
 *
 * Returns null if too few fair options are left.
 */
export function buildWordQuestion(
  lexicon: Lexicon,
  target: LexSense,
  classicPool: DistractorPick[]
): TypedQuestionParts | null {
  const synset = lexicon.synsets.get(target.synsetId);
  if (!synset) return null;

  const pool = classicPool.filter(pick => {
    // The option's word in any of its meanings: none may be the meaning asked about
    if (lexicon.synsetIdsOfWord(pick.sense.wordId).includes(target.synsetId)) return false;
    if (!isPlainOptionWord(pick.sense, pick.synset)) return false;
    // A word whose own definition says the same thing is as right as the answer
    if (definitionsNearlyTheSame(pick.synset.definition, synset.definition)) return false;
    // An option whose word is in the definition reads as a hint, not a choice
    return !definitionGivesAwayWord(pick.sense.lemma, synset.definition);
  });

  return pool.length >= DISTRACTORS_PER_QUESTION ? { answers: [], pool } : null;
}

// ---------------------------------------------------------------- antonym

/**
 * Pairs like happy/unhappy and scented/scentless answer themselves: one word
 * is inside the other, or they start with the same stem.
 */
export function sameWordFamily(a: string, b: string): boolean {
  const first = a.toLowerCase();
  const second = b.toLowerCase();
  if (first.includes(second) || second.includes(first)) return true;

  let shared = 0;
  while (shared < first.length && shared < second.length && first[shared] === second[shared]) shared++;
  return shared >= 5;
}

/**
 * "Pick the opposite of this word."
 *
 * The right answers are the word's antonyms in this meaning. The wrong ones
 * are words near the word itself at the band's closeness, so the harder the
 * band the more they look like candidates; at bands 4 and 5 one of them may be
 * a synonym, the classic mistake. Nothing on the opposite's side of the
 * dictionary is offered as a wrong answer.
 */
export function buildAntonymQuestion(
  lexicon: Lexicon,
  target: LexSense,
  band: number,
  rng: Rng,
  poolSize: number = POOL_SIZE
): TypedQuestionParts | null {
  const synset = lexicon.synsets.get(target.synsetId);
  if (!synset || target.cased) return null;

  const allLinks = lexicon.linkedWords(target.wordId, ['antonym']);

  // The opposites of the word in this meaning
  const answers: LexSense[] = [];
  for (const link of allLinks) {
    if (link.fromSynset !== target.synsetId) continue;
    const oppositeSynset = lexicon.synsets.get(link.toSynset);
    const opposite = oppositeSynset?.members.find(member => member.wordId === link.toWord);
    if (!oppositeSynset || !opposite || opposite.cased) continue;
    if (!isUsableDistractorSense(opposite, oppositeSynset)) continue;
    if (sameWordFamily(target.lemma, opposite.lemma)) continue;
    if (!answers.some(answer => answer.wordId === opposite.wordId)) answers.push(opposite);
  }
  if (answers.length === 0) return null;

  // The opposite side: every antonym of the word in any meaning, the other
  // words for those meanings, and the meanings similar to them
  const oppositeSynsets = new Set<number>();
  const oppositeWords = new Set<number>();
  for (const link of allLinks) {
    oppositeWords.add(link.toWord);
    for (const synsetId of [link.toSynset, ...lexicon.linked(link.toSynset, ['similar', 'also'])]) {
      oppositeSynsets.add(synsetId);
      for (const member of lexicon.synsets.get(synsetId)?.members ?? []) oppositeWords.add(member.wordId);
    }
  }

  const pool: DistractorPick[] = [];
  const usedLemmas = new Set<string>([target.lemma.toLowerCase(), ...answers.map(answer => answer.lemma.toLowerCase())]);

  const fair = (sense: LexSense, senseSynset: LexSynset): boolean => {
    if (usedLemmas.has(sense.lemma.toLowerCase())) return false;
    if (oppositeSynsets.has(senseSynset.synsetId) || oppositeWords.has(sense.wordId)) return false;
    // A word with an opposite sense of its own to the target is out too
    if (lexicon.linkedWords(sense.wordId, ['antonym']).some(link => link.toWord === target.wordId)) return false;
    if (!isPlainOptionWord(sense, senseSynset)) return false;
    if (!isUsableDistractorSense(sense, senseSynset)) return false;
    // "happiness" for "happy": plainly the same word, not a choice
    return !sameWordFamily(sense.lemma, target.lemma);
  };

  // At the hard end, a synonym: another word for the same meaning
  if (band >= 4) {
    const strategy = `level${Math.min(band, 5)}_synonym`;
    for (const member of synset.members) {
      if (member.wordId === target.wordId || !fair(member, synset)) continue;
      pool.push({ synset, sense: member, strategy });
      usedLemmas.add(member.lemma.toLowerCase());
      if (pool.length >= 3) break;
    }
  }

  // Then words near the target, as close as the band asks for
  for (const pick of pickDistractors(lexicon, target, band, rng, poolSize)) {
    if (pool.length >= poolSize) break;
    if (!fair(pick.sense, pick.synset)) continue;
    pool.push(pick);
    usedLemmas.add(pick.sense.lemma.toLowerCase());
  }

  const fromOtherTiers = pool.filter(pick => !pick.strategy.endsWith('_synonym')).length;
  // At most one synonym is shown, so two more must come from elsewhere
  return fromOtherTiers >= DISTRACTORS_PER_QUESTION - 1 && pool.length >= DISTRACTORS_PER_QUESTION
    ? { answers, pool }
    : null;
}

// ---------------------------------------------------------------- not a meaning

/**
 * "Which of these is not a meaning of this word?" Three options are real
 * meanings; the fourth belongs to another word.
 *
 * The odd one out comes from the word's look-alikes ("progeny" for
 * "prodigy") and from distant relatives (cousin concepts), never from
 * near-synonyms or siblings: whether a close relative's definition "is a
 * meaning" of the word is a matter of opinion ("form into a ball by winding"
 * beside "roll into a ball"), and this question must have one defensible
 * answer. Nor may it share a word with any real meaning, or be directly
 * linked to one. The difficulty is in knowing the word's rarer meanings,
 * which are often as unlike each other as the odd one out is unlike them.
 */
export function buildNotMeaningQuestion(
  lexicon: Lexicon,
  target: LexSense,
  band: number,
  rng: Rng,
  lookalikes?: LookalikeFinder,
  poolSize: number = POOL_SIZE
): TypedQuestionParts | null {
  if (band < NOT_MEANING_MIN_BAND || target.cased) return null;

  const synset = lexicon.synsets.get(target.synsetId);
  if (!synset) return null;

  // The word's other real meanings, each a definition fit to show
  const ownSynsetIds = lexicon.synsetIdsOfWord(target.wordId);
  const seenDefinitions = new Set<string>([synset.definition.trim().toLowerCase()]);
  const otherMeanings: DistractorPick[] = [];

  for (const synsetId of ownSynsetIds) {
    if (synsetId === target.synsetId) continue;
    const meaning = lexicon.synsets.get(synsetId);
    const sense = meaning?.members.find(member => member.wordId === target.wordId);
    if (!meaning || !sense || !isUsableDistractorDefinition(meaning.definition, namesOf(meaning))) continue;
    // One of the word's meanings may be retired while the word is not ("savage")
    if (!isUsableDistractorSense(sense, meaning)) continue;
    // A definition that names the word ("prepare as if a spatchcock") announces itself as a real meaning
    if (definitionGivesAwayWord(target.lemma, meaning.definition)) continue;

    const key = meaning.definition.trim().toLowerCase();
    if (seenDefinitions.has(key)) continue;
    seenDefinitions.add(key);
    otherMeanings.push({ synset: meaning, sense, strategy: STRATEGY_TRUE_SENSE });
  }
  if (otherMeanings.length < TRUE_MEANINGS_SHOWN - 1) return null;

  // Everything too close to a real meaning to be called "not a meaning":
  // words that share a meaning with the word, and meanings linked to its own
  const synonymWords = new Set<number>();
  const nearSynsets = new Set<number>(ownSynsetIds);
  for (const synsetId of ownSynsetIds) {
    for (const member of lexicon.synsets.get(synsetId)?.members ?? []) synonymWords.add(member.wordId);
    for (const linked of lexicon.linked(synsetId, ['hypernym', 'hyponym', 'similar', 'also', 'verb group', 'entail', 'cause', 'attribute'])) {
      nearSynsets.add(linked);
      // ...and the siblings of each meaning
      for (const sibling of lexicon.linked(linked, ['hyponym'])) nearSynsets.add(sibling);
    }
  }

  const clearlyNot = (candidate: LexSynset): boolean =>
    !nearSynsets.has(candidate.synsetId)
    && !candidate.members.some(member => synonymWords.has(member.wordId))
    && normalizePos(candidate.pos) === normalizePos(synset.pos);

  const answers: LexSense[] = [];
  const take = (pick: DistractorPick) => {
    if (answers.length >= poolSize || !clearlyNot(pick.synset)) return;
    if (seenDefinitions.has(pick.synset.definition.trim().toLowerCase())) return;
    if (!answers.some(answer => answer.senseId === pick.sense.senseId)) answers.push(pick.sense);
  };

  // Look-alikes first (level 4 is where the classic scheme offers them),
  // then distant relatives (level 2)
  for (const pick of pickDistractors(lexicon, target, 4, rng, poolSize, lookalikes)) {
    if (pick.strategy.endsWith('_lookalike')) take(pick);
  }
  for (const pick of pickDistractors(lexicon, target, 2, rng, poolSize)) {
    take(pick);
  }

  return answers.length > 0 ? { answers, pool: otherMeanings.slice(0, poolSize) } : null;
}

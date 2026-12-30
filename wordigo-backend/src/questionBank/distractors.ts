/**
 * Picks the wrong answers for a question: either the three to show, or a
 * larger pool to draw three from each time the question is asked (see draw.ts).
 *
 * Follows the five-level scheme in difficulty_rules.md: the harder the level,
 * the closer the wrong answers sit to the right one in WordNet's graph.
 *
 *   1  unrelated meanings (a different lexical domain)
 *   2  distant relatives (cousins: same grandparent concept)
 *   3  siblings (same parent concept)
 *   4  parts, wholes and the more general term
 *   5  near-synonyms
 *
 * At levels 4 and 5 a word that has look-alikes ("prodigy" / "progeny") also
 * gets one of their definitions: a trap for the player who half-knows the word.
 *
 * Every wrong answer has the same part of speech as the word, never mentions
 * the word, and is never another real meaning of the word. None is a retired
 * meaning, and none is shown under a retired word (retiredWords.ts): the
 * reveal names the word each wrong definition belongs to.
 */

import { Lexicon, LexSense, LexSynset, SemanticLink, namesOf } from './lexicon';
import { distractorRejection, isUsableDistractorSense, normalizePos } from './curation';
import { DISTRACTORS_PER_QUESTION, drawCap, poolCap } from './draw';

export { DISTRACTORS_PER_QUESTION };

/** Finds the words that look like a word, closest first (see lookalikes.ts). */
export type LookalikeFinder = (target: LexSense) => LexSense[];

/** Returns a number in [0, 1). Seeded so a generation run can be repeated exactly. */
export type Rng = () => number;

/** Small seeded generator (mulberry32). */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DistractorPick {
  synset: LexSynset;
  /** The word shown for this definition when the answers are revealed */
  sense: LexSense;
  /** Which rule produced it, e.g. "level3_sibling" */
  strategy: string;
}

const MERONYMS: SemanticLink[] = ['part meronym', 'member meronym', 'substance meronym'];
const SINGLE_LOWERCASE_WORD = /^[a-z]+$/;

// Above this size a candidate list is sampled rather than shuffled whole
const SAMPLE_INSTEAD_OF_SHUFFLE = 64;
const MAX_RANDOM_PROBES = 80;

/**
 * Choose wrong answers for `target` at the given level (1-5).
 *
 * With the default `size` this returns the three to show. With a larger size
 * it returns a pool, in tier order (closest relatives first), from which
 * drawFromPool() later takes three at a time by the same rules.
 *
 * Returns fewer than three only if the dictionary has nothing suitable left.
 */
export function pickDistractors(
  lexicon: Lexicon,
  target: LexSense,
  level: number,
  rng: Rng,
  size: number = DISTRACTORS_PER_QUESTION,
  /** Finds the words that look like the target (levels 4 and 5 only). Omit for none. */
  lookalikes?: LookalikeFinder
): DistractorPick[] {
  const buildingPool = size > DISTRACTORS_PER_QUESTION;
  // How many candidates one tier may contribute
  const tierCap = (strategy: string) => (buildingPool ? poolCap(strategy) : drawCap(strategy));

  const targetSynset = lexicon.synsets.get(target.synsetId);
  if (!targetSynset) return [];

  const pos = normalizePos(targetSynset.pos);
  const isAdjective = pos === 'a';
  const isVerb = pos === 'v';

  const picks: DistractorPick[] = [];
  // Any meaning of the word itself would be a second right answer
  const excludedSynsets = new Set<number>(lexicon.synsetIdsOfWord(target.wordId));
  excludedSynsets.add(target.synsetId);
  const usedLemmas = new Set<string>([target.lemma.toLowerCase()]);
  const usedDefinitions = new Set<string>();

  const full = () => picks.length >= size;

  /**
   * Offer a meaning as a wrong answer. `shownAs` fixes the word it is shown
   * with when revealed; otherwise the synset's most common plain word is used.
   */
  const consider = (synsetId: number, strategy: string, shownAs?: LexSense): boolean => {
    if (full() || excludedSynsets.has(synsetId)) return false;

    const synset = lexicon.synsets.get(synsetId);
    if (!synset || synset.members.length === 0) return false;

    // A meaning that only proper nouns carry ("a large city in Nigeria") is
    // an obvious non-answer for an ordinary word
    if (synset.members.every(member => member.cased)) return false;

    const rejected = distractorRejection({
      targetLemma: target.lemma,
      targetPos: targetSynset.pos,
      targetDefinition: targetSynset.definition,
      candidatePos: synset.pos,
      candidateDefinition: synset.definition,
      candidateNames: namesOf(synset),
    });
    if (rejected) return false;

    const definitionKey = synset.definition.trim().toLowerCase();
    if (usedDefinitions.has(definitionKey)) return false;

    const sense = shownAs
      ? (!usedLemmas.has(shownAs.lemma.toLowerCase()) && isUsableDistractorSense(shownAs, synset) ? shownAs : null)
      : representativeSense(synset, usedLemmas);
    if (!sense) return false;

    picks.push({ synset, sense, strategy });
    excludedSynsets.add(synsetId);
    usedLemmas.add(sense.lemma.toLowerCase());
    usedDefinitions.add(definitionKey);
    return true;
  };

  /** Take from a list of related synsets, in random order, up to the tier's cap. */
  const takeFrom = (synsetIds: number[], strategy: string) => {
    if (full() || synsetIds.length === 0) return;

    const max = tierCap(strategy);
    let added = 0;
    if (synsetIds.length > SAMPLE_INSTEAD_OF_SHUFFLE) {
      for (let probe = 0; probe < MAX_RANDOM_PROBES && !full() && added < max; probe++) {
        if (consider(synsetIds[Math.floor(rng() * synsetIds.length)], strategy)) added++;
      }
      return;
    }

    for (const synsetId of shuffle(Array.from(new Set(synsetIds)), rng)) {
      if (full() || added >= max) break;
      if (consider(synsetId, strategy)) added++;
    }
  };

  /** Take from a large pool by random probing. */
  const takeRandom = (pool: LexSynset[], strategy: string, accept?: (synset: LexSynset) => boolean) => {
    for (let probe = 0; probe < MAX_RANDOM_PROBES && !full() && pool.length > 0; probe++) {
      const synset = pool[Math.floor(rng() * pool.length)];
      if (accept && !accept(synset)) continue;
      consider(synset.synsetId, strategy);
    }
  };

  // --- Where relatives come from ---

  const parents = lexicon.linked(target.synsetId, ['hypernym']);
  const siblings = () => parents.flatMap(parent => lexicon.linked(parent, ['hyponym']));
  const tightSiblings = () =>
    siblings().filter(id => lexicon.synsets.get(id)?.lexdomainId === targetSynset.lexdomainId);
  const cousins = () =>
    parents
      .flatMap(parent => lexicon.linked(parent, ['hypernym']))
      .flatMap(grandparent => lexicon.linked(grandparent, ['hyponym']))
      .flatMap(uncle => lexicon.linked(uncle, ['hyponym']));
  // Adjectives have no parents; their "siblings" hang off the same head adjective
  const similar = () => lexicon.linked(target.synsetId, ['similar']);
  const similarSiblings = () => similar().flatMap(head => lexicon.linked(head, ['similar']));
  // ...and their distant relatives are the clusters a head adjective points to with "see also"
  const adjectiveCousins = () => {
    const heads = [target.synsetId, ...similar()];
    const relatedHeads = heads.flatMap(head => lexicon.linked(head, ['also']));
    return [...relatedHeads, ...relatedHeads.flatMap(head => lexicon.linked(head, ['similar']))];
  };

  const sameDomain = (strategy: string) =>
    takeRandom(lexicon.usableSynsetsInDomain(pos, targetSynset.lexdomainId), strategy);
  const differentDomain = (strategy: string) =>
    takeRandom(
      lexicon.usableSynsets(pos),
      strategy,
      // Adjectives and adverbs each live in one or two domains, so any other
      // adjective or adverb counts as unrelated
      pos === 'a' || pos === 'r' ? undefined : synset => synset.lexdomainId !== targetSynset.lexdomainId
    );

  /**
   * Words that look like the target, each offered with its own definition and
   * shown as itself (the trap only works if "progeny" is revealed as "progeny").
   * Words derived from the target are left out: their meanings are too close
   * to be a fair wrong answer.
   */
  const takeLookalikes = (strategy: string) => {
    if (!lookalikes || full()) return;

    const relatives = new Set(
      lexicon.linkedWords(target.wordId, ['derivation', 'pertainym']).map(link => link.toWord)
    );
    const max = tierCap(strategy);
    let added = 0;

    for (const neighbour of lookalikes(target)) {
      if (full() || added >= max) break;
      if (neighbour.wordId === target.wordId || relatives.has(neighbour.wordId)) continue;
      if (consider(neighbour.synsetId, strategy, neighbour)) added++;
    }
  };

  // --- The five levels ---

  switch (level) {
    case 1:
      differentDomain('level1_different_domain');
      break;

    case 2:
      takeFrom(cousins(), 'level2_cousin');
      if (isAdjective) takeFrom(adjectiveCousins(), 'level2_related_cluster');
      differentDomain('level2_different_domain');
      break;

    case 3:
      takeFrom(siblings(), 'level3_sibling');
      takeFrom(similarSiblings(), 'level3_similar_sibling');
      sameDomain('level3_same_domain');
      break;

    case 4:
      takeLookalikes('level4_lookalike');
      takeFrom(lexicon.linked(target.synsetId, MERONYMS), 'level4_part');
      takeFrom(parents, 'level4_hypernym');
      if (isVerb) takeFrom(lexicon.linked(target.synsetId, ['entail', 'cause']), 'level4_entailment');
      takeFrom(siblings(), 'level4_sibling');
      takeFrom(similarSiblings(), 'level4_similar_sibling');
      sameDomain('level4_same_domain');
      break;

    default: // 5 and above
      takeLookalikes('level5_lookalike');
      if (isAdjective) takeFrom(similar(), 'level5_similar');
      takeFrom(tightSiblings(), 'level5_tight_sibling');
      if (isVerb) takeFrom(lexicon.linked(target.synsetId, ['hyponym']), 'level5_troponym');
      takeFrom(siblings(), 'level5_sibling');
      takeFrom(similarSiblings(), 'level5_similar_sibling');
      takeFrom(lexicon.linked(target.synsetId, ['also', 'verb group']), 'level5_related');
      sameDomain('level5_same_domain');
      break;
  }

  // Last resorts, so a question is only dropped when the dictionary really has nothing
  const short = () => picks.length < DISTRACTORS_PER_QUESTION;
  if (short()) differentDomain(`level${level}_fallback_different_domain`);
  if (short()) takeRandom(lexicon.usableSynsets(pos), `level${level}_fallback_any`);

  return picks;
}

/**
 * The word to show for a wrong answer: the most common plain word in the
 * synset that has not already been used in this question and is not retired.
 */
function representativeSense(synset: LexSynset, usedLemmas: Set<string>): LexSense | null {
  let best: LexSense | null = null;
  let bestRank = Infinity;

  for (const sense of synset.members) {
    if (usedLemmas.has(sense.lemma.toLowerCase())) continue;
    if (!isUsableDistractorSense(sense, synset)) continue;

    // Plain single words first, then phrases, then proper nouns; within each,
    // by how common the sense is for that word
    const kind = sense.cased ? 200 : SINGLE_LOWERCASE_WORD.test(sense.lemma) ? 0 : 100;
    const rank = kind + Math.min(sense.senseNumber ?? 50, 99);
    if (rank < bestRank) {
      best = sense;
      bestRank = rank;
    }
  }

  return best;
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * Difficulty bands from how common a word is.
 *
 * A word's band (1 easiest to 5 hardest) is set by how likely a player is to
 * have met the word, not by how its definition reads. Four pieces of evidence
 * in the database are added up into a commonness score:
 *
 *   corpus count    how often the word occurs in WordNet's sense-tagged corpus
 *                   (SemCor), all its meanings together: 0 to 4 points
 *   dictionary      it is in the pronouncing dictionaries (CMUdict or the IPA
 *                   list), which cover words in general use: 2 points
 *   breadth         it has three or more meanings; common words collect
 *                   meanings: 1 point
 *   relative        it is derived from a word that is itself attested in the
 *                   corpus or the dictionaries ("germaneness" from "germane"),
 *                   so its meaning can be worked out: 1 point
 *
 *   score 6-8  band 1   argument, clock, delicate, prey
 *   score 4-5  band 2   attic, beak, lethal, tomato, obsequious
 *   score 2-3  band 3   burglar, hubbub, measles, ziggurat
 *   score 1    band 4   expurgate, germaneness, sesquipedalian
 *   score 0    band 5   aeronaut, caseous, nihility
 *
 * None of the evidence is a real frequency list, and the corpus is small
 * (about 230,000 tagged words), so the bands are coarse: a familiar word that
 * happens not to occur in it ("giraffe") lands in the middle rather than at
 * the easy end. They are still a ranking by familiarity, which the earlier
 * bands (built mostly from how complex a definition is) were not.
 *
 * Pure. The band is recorded on each question when the bank is generated.
 */

import type { Lexicon, LexSense, LexSynset } from './lexicon';

export interface CommonnessEvidence {
  /** Occurrences in the sense-tagged corpus */
  corpusCount: number;
  /** Listed in a pronouncing dictionary */
  inDictionary: boolean;
  /** Has three or more meanings (for a name: is widely linked in WordNet) */
  broad: boolean;
  /** Derived from a word that is itself attested */
  hasKnownRelative: boolean;
}

export const MAX_COMMONNESS = 8;

/** Senses a word needs to count as broad. */
export const BROAD_SENSE_COUNT = 3;

/** Links a named person or place needs to count as broad. */
export const BROAD_LINK_COUNT = 5;

/** 0-4 points for how often the word occurs in the corpus. */
export function corpusPoints(count: number): number {
  if (count >= 20) return 4;
  if (count >= 5) return 3;
  if (count >= 2) return 2;
  if (count >= 1) return 1;
  return 0;
}

/** The commonness score, 0 (no evidence the word is in use) to 8. */
export function commonnessScore(evidence: CommonnessEvidence): number {
  return corpusPoints(evidence.corpusCount)
    + (evidence.inDictionary ? 2 : 0)
    + (evidence.broad ? 1 : 0)
    + (evidence.hasKnownRelative ? 1 : 0);
}

/** The band for a commonness score: the commoner the word, the lower the band. */
export function bandForCommonness(score: number): number {
  if (score >= 6) return 1;
  if (score >= 4) return 2;
  if (score >= 2) return 3;
  if (score >= 1) return 4;
  return 5;
}

/** Is there any sign that a word is in use: seen in the corpus, or listed in a dictionary? */
function isAttested(lexicon: Lexicon, wordId: number): boolean {
  if (lexicon.corpusCount(wordId) > 0) return true;
  const lemma = lexicon.lemmaOf(wordId);
  return !!lemma && lexicon.inPronouncingDictionary(lemma);
}

/** The evidence for an ordinary word. */
export function wordEvidence(lexicon: Lexicon, sense: LexSense): CommonnessEvidence {
  return {
    corpusCount: lexicon.corpusCount(sense.wordId),
    inDictionary: lexicon.inPronouncingDictionary(sense.lemma),
    broad: lexicon.senseCount(sense.wordId) >= BROAD_SENSE_COUNT,
    hasKnownRelative: lexicon
      .linkedWords(sense.wordId, ['derivation'])
      .some(link => link.toWord !== sense.wordId && isAttested(lexicon, link.toWord)),
  };
}

/**
 * The evidence for a named person or place. A name's meanings are not what
 * makes it familiar, so the whole entry is looked at: how often its names
 * occur in the corpus and in the dictionary's own definitions ("France" is
 * mentioned in hundreds; an obscure river in none), any of its names being in
 * the pronouncing dictionaries, and how widely WordNet links it to other
 * things (a country has many parts).
 *
 * @param mentions how many definitions use one of the entity's names
 */
export function nameEvidence(lexicon: Lexicon, synset: LexSynset, mentions: number = 0): CommonnessEvidence {
  return {
    corpusCount: synset.members.reduce((sum, member) => sum + (member.tagCount ?? 0), 0) + Math.max(0, mentions),
    inDictionary: synset.members.some(member => lexicon.inPronouncingDictionary(member.lemma)),
    broad: lexicon.linkCount(synset.synsetId) >= BROAD_LINK_COUNT,
    hasKnownRelative: false,
  };
}

/**
 * Works out bands for a lexicon, remembering each answer: a word's band is
 * the same in every question it appears in.
 */
export class BandCalculator {
  private readonly byWord = new Map<number, number>();
  private readonly byNameSynset = new Map<number, number>();

  constructor(private readonly lexicon: Lexicon) {}

  /** The band of an ordinary word. */
  ofWord(sense: LexSense): number {
    let band = this.byWord.get(sense.wordId);
    if (band === undefined) {
      band = bandForCommonness(commonnessScore(wordEvidence(this.lexicon, sense)));
      this.byWord.set(sense.wordId, band);
    }
    return band;
  }

  /**
   * The band of a named person or place. `mentions` is how many definitions
   * use one of its names (see properNouns.ts).
   */
  ofName(synset: LexSynset, mentions: number = 0): number {
    let band = this.byNameSynset.get(synset.synsetId);
    if (band === undefined) {
      band = bandForCommonness(commonnessScore(nameEvidence(this.lexicon, synset, mentions)));
      this.byNameSynset.set(synset.synsetId, band);
    }
    return band;
  }
}

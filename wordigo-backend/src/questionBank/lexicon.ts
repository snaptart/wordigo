/**
 * In-memory view of the dictionary for question generation.
 *
 * Building a question means walking WordNet's graph (parents, siblings,
 * parts, similar words). Doing that with database queries costs dozens of
 * round trips per question; the whole graph is small enough to hold in
 * memory, so the generator loads it once and then works without the database.
 */

import { isUsableDistractorDefinition, normalizePos } from './curation';

/** One word in one meaning. */
export interface LexSense {
  senseId: number;
  wordId: number;
  synsetId: number;
  lemma: string;
  /** Capitalised form, for proper nouns and abbreviations */
  cased: string | null;
  /** 1 = the word's main sense for its part of speech */
  senseNumber: number | null;
  /** How often this sense was seen in WordNet's tagged texts (mostly empty) */
  tagCount: number | null;
  band: number | null;
  difficultyScore: number | null;
  wordInDefinition: boolean | null;
}

/** A meaning: one definition shared by the words that express it. */
export interface LexSynset {
  synsetId: number;
  pos: string;
  definition: string;
  lexdomainId: number;
  members: LexSense[];
}

/** Every word and phrase that has this meaning, as the dictionary stores them (lowercase). */
export function namesOf(synset: LexSynset): string[] {
  return synset.members.map(member => member.lemma);
}

export type SemanticLink =
  | 'hypernym' | 'hyponym' | 'similar' | 'also' | 'verb group' | 'entail' | 'cause' | 'attribute'
  | 'part meronym' | 'member meronym' | 'substance meronym'
  | 'part holonym' | 'member holonym' | 'substance holonym'
  // Named things: Ravel --instance hypernym--> composer
  | 'instance hypernym' | 'instance hyponym';

/**
 * Links between two words (not two meanings): "germaneness" is derived from
 * "germane", "hot" is the antonym of "cold".
 */
export type WordLink = 'derivation' | 'antonym' | 'pertainym';

export const LOADED_WORD_LINK_TYPES: WordLink[] = ['derivation', 'antonym', 'pertainym'];

export const LOADED_LINK_TYPES: SemanticLink[] = [
  'hypernym', 'hyponym', 'similar', 'also', 'verb group', 'entail', 'cause', 'attribute',
  'part meronym', 'member meronym', 'substance meronym',
  'part holonym', 'member holonym', 'substance holonym',
  'instance hypernym', 'instance hyponym',
];

export interface LexiconData {
  synsets: Array<{ synsetId: number; pos: string; definition: string; lexdomainId: number }>;
  senses: LexSense[];
  /** from --link--> to, e.g. terrier --hypernym--> dog */
  links: Array<{ from: number; to: number; link: string }>;
  /** Links between words, each in one of its meanings: (word, synset) --link--> (word, synset) */
  wordLinks?: Array<{ fromWord: number; fromSynset: number; toWord: number; toSynset: number; link: string }>;
  /** IPA transcription by word (first one wins) */
  ipaByWord?: Map<string, string>;
  /** CMUdict syllable count by word (first one wins) */
  syllableCountByWord?: Map<string, number>;
  /** Player-facing category name by lexical domain */
  categoryByLexdomain?: Map<number, string>;
  /** WordNet's name for each lexical domain, e.g. "noun.person" */
  lexdomainNames?: Map<number, string>;
}

export class Lexicon {
  readonly synsets = new Map<number, LexSynset>();
  readonly ipaByWord: Map<string, string>;
  readonly syllableCountByWord: Map<string, number>;
  readonly categoryByLexdomain: Map<number, string>;
  readonly lexdomainNames: Map<number, string>;

  private readonly links = new Map<number, Map<string, number[]>>();
  private readonly synsetIdsByWord = new Map<number, number[]>();
  /** Times each word was seen in WordNet's tagged texts, all its meanings together */
  private readonly corpusCountByWord = new Map<number, number>();
  private readonly wordLinks = new Map<number, Array<{ link: string; fromSynset: number; toWord: number; toSynset: number }>>();
  private readonly lemmaByWord = new Map<number, string>();
  /** Synsets whose definition can be offered as a wrong answer, by part of speech */
  private readonly usableByPos = new Map<string, LexSynset[]>();
  /** ...and by part of speech + lexical domain */
  private readonly usableByPosDomain = new Map<string, LexSynset[]>();

  constructor(data: LexiconData) {
    this.ipaByWord = data.ipaByWord ?? new Map();
    this.syllableCountByWord = data.syllableCountByWord ?? new Map();
    this.categoryByLexdomain = data.categoryByLexdomain ?? new Map();
    this.lexdomainNames = data.lexdomainNames ?? new Map();

    for (const row of data.synsets) {
      this.synsets.set(row.synsetId, { ...row, members: [] });
    }

    for (const sense of data.senses) {
      const synset = this.synsets.get(sense.synsetId);
      if (!synset) continue;
      synset.members.push(sense);

      const ids = this.synsetIdsByWord.get(sense.wordId);
      if (ids) ids.push(sense.synsetId);
      else this.synsetIdsByWord.set(sense.wordId, [sense.synsetId]);

      this.corpusCountByWord.set(sense.wordId, (this.corpusCountByWord.get(sense.wordId) ?? 0) + (sense.tagCount ?? 0));
      this.lemmaByWord.set(sense.wordId, sense.lemma);
    }

    for (const { fromWord, fromSynset, toWord, toSynset, link } of data.wordLinks ?? []) {
      push(this.wordLinks, fromWord, { link, fromSynset, toWord, toSynset });
    }

    for (const { from, to, link } of data.links) {
      let byType = this.links.get(from);
      if (!byType) {
        byType = new Map();
        this.links.set(from, byType);
      }
      const targets = byType.get(link);
      if (targets) targets.push(to);
      else byType.set(link, [to]);
    }

    for (const synset of this.synsets.values()) {
      if (synset.members.length === 0 || !isUsableDistractorDefinition(synset.definition, namesOf(synset))) continue;

      const pos = normalizePos(synset.pos);
      push(this.usableByPos, pos, synset);
      push(this.usableByPosDomain, `${pos}:${synset.lexdomainId}`, synset);
    }
  }

  /** Every sense in the dictionary. */
  *allSenses(): IterableIterator<LexSense> {
    for (const synset of this.synsets.values()) {
      yield* synset.members;
    }
  }

  /** Synsets reached from `synsetId` by any of the given link types. */
  linked(synsetId: number, linkTypes: SemanticLink[]): number[] {
    const byType = this.links.get(synsetId);
    if (!byType) return [];

    const result: number[] = [];
    for (const type of linkTypes) {
      const targets = byType.get(type);
      if (targets) result.push(...targets);
    }
    return result;
  }

  /** How many synsets `synsetId` is linked to, by any of the loaded link types. */
  linkCount(synsetId: number): number {
    const byType = this.links.get(synsetId);
    if (!byType) return 0;

    let count = 0;
    for (const targets of byType.values()) count += targets.length;
    return count;
  }

  /**
   * Words linked to a word by the given kinds of word-to-word link, with the
   * meaning each link is about.
   */
  linkedWords(wordId: number, linkTypes: WordLink[]): Array<{ fromSynset: number; toWord: number; toSynset: number }> {
    const all = this.wordLinks.get(wordId);
    if (!all) return [];
    return all.filter(entry => (linkTypes as string[]).includes(entry.link));
  }

  /** Times the word was seen in WordNet's sense-tagged texts (SemCor), all its meanings together. */
  corpusCount(wordId: number): number {
    return this.corpusCountByWord.get(wordId) ?? 0;
  }

  /** How many meanings the word has. */
  senseCount(wordId: number): number {
    return this.synsetIdsByWord.get(wordId)?.length ?? 0;
  }

  /** The word's spelling, lower case, as WordNet lists it. */
  lemmaOf(wordId: number): string | undefined {
    return this.lemmaByWord.get(wordId);
  }

  /**
   * Is the word in the pronouncing dictionaries (CMUdict, or the IPA list)?
   * They list words in general use, so being there is a sign a word is not obscure.
   */
  inPronouncingDictionary(lemma: string): boolean {
    return this.syllableCountByWord.has(lemma) || this.ipaByWord.has(lemma);
  }

  /** Every meaning the word has. Any of them would be a correct answer for it. */
  synsetIdsOfWord(wordId: number): number[] {
    return this.synsetIdsByWord.get(wordId) ?? [];
  }

  /** All usable synsets with this part of speech. */
  usableSynsets(pos: string): LexSynset[] {
    return this.usableByPos.get(normalizePos(pos)) ?? [];
  }

  /** Usable synsets with this part of speech in one lexical domain. */
  usableSynsetsInDomain(pos: string, lexdomainId: number): LexSynset[] {
    return this.usableByPosDomain.get(`${normalizePos(pos)}:${lexdomainId}`) ?? [];
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

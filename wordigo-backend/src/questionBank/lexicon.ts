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

export type SemanticLink =
  | 'hypernym' | 'hyponym' | 'similar' | 'also' | 'verb group' | 'entail' | 'cause' | 'attribute'
  | 'part meronym' | 'member meronym' | 'substance meronym'
  | 'part holonym' | 'member holonym' | 'substance holonym'
  // Named things: Ravel --instance hypernym--> composer
  | 'instance hypernym' | 'instance hyponym';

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
      if (synset.members.length === 0 || !isUsableDistractorDefinition(synset.definition)) continue;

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

/**
 * Named people and places: the optional question collections.
 *
 * WordNet links every named entity to what it is an instance of (Ravel is a
 * composer, the Susquehanna a river). That class is what makes fair wrong
 * answers possible: another composer's description, another river's.
 *
 *   levels 1-2  other people (or places) of a different kind
 *   level  3    a mix: one of the same kind, the rest of related kinds
 *   level  4    all of the same kind
 *   level  5    the same kind, and described alike ("French composer...")
 */

import { Lexicon, LexSense, LexSynset } from './lexicon';
import {
  Collection,
  properNounCollection,
  properNounRejection,
  nameGivenAwayBy,
  isUsableProperName,
} from './curation';
import { RETIRED_REJECTION, isRetired } from './retiredWords';
import { DistractorPick, Rng } from './distractors';
import { DISTRACTORS_PER_QUESTION, drawCap, poolCap } from './draw';

/** A named person or place that can be asked about. */
export interface ProperEntry {
  synset: LexSynset;
  /** The sense whose name is shown */
  sense: LexSense;
  /** The name as displayed, e.g. "Maurice Ravel" */
  name: string;
  collection: Collection;
  /** Synsets this is an instance of (composer, river...) */
  classIds: number[];
  /** How often the dictionary's definitions use the name it is shown by: a measure of how well known it is */
  mentions: number;
}

export interface ProperIndex {
  entries: ProperEntry[];
  byCollection: Map<Collection, ProperEntry[]>;
  byClass: Map<number, ProperEntry[]>;
  bySynset: Map<number, ProperEntry>;
  /** How many named entities each rule removed */
  rejectedByReason: Record<string, number>;
}

const MAX_RANDOM_PROBES = 80;

/** The name as written, e.g. "Tokyo" (the dictionary's lookup form is lowercase). */
function displayName(sense: LexSense): string {
  return sense.cased || sense.lemma;
}

/** Split text into words for matching names: brackets and commas dropped, possessives trimmed. */
function nameTokens(text: string): string[] {
  return text
    .replace(/[(),;:"`]/g, ' ')
    .split(/\s+/)
    .map(token => token.replace(/'s$/, ''))
    .filter(Boolean);
}

/**
 * Count how often each name is used inside the dictionary's definitions.
 *
 * WordNet lists every alias of an entity ("Tokyo", "Edo", "Yeddo") without
 * saying which is the usual one. The definitions themselves do: they say
 * "Tokyo" and "Iraq", never "Edo" or "Irak".
 */
export function countNameMentions(lexicon: Lexicon, names: Iterable<string>): Map<string, number> {
  const mentions = new Map<string, number>();
  // Names grouped by their first word, so each definition word is checked against few candidates
  const byFirstToken = new Map<string, Array<{ name: string; tokens: string[] }>>();

  for (const name of names) {
    if (mentions.has(name)) continue;
    mentions.set(name, 0);
    const tokens = nameTokens(name);
    if (tokens.length > 0) push(byFirstToken, tokens[0], { name, tokens });
  }

  for (const synset of lexicon.synsets.values()) {
    const tokens = nameTokens(synset.definition);
    for (let i = 0; i < tokens.length; i++) {
      const candidates = byFirstToken.get(tokens[i]);
      if (!candidates) continue;

      for (const candidate of candidates) {
        if (candidate.tokens.every((token, offset) => tokens[i + offset] === token)) {
          mentions.set(candidate.name, mentions.get(candidate.name)! + 1);
        }
      }
    }
  }

  return mentions;
}

/**
 * Choose which of an entity's names to show: the one it is best known by.
 *
 * Signals, strongest first: how often the dictionary's own definitions use
 * the name, WordNet's usage count, whether we have a pronunciation for it,
 * then brevity. People are shown by a full name when there is one ("Mark
 * Twain", not "Clemens"): a bare surname is often shared with someone else.
 */
function chooseName(
  lexicon: Lexicon,
  synset: LexSynset,
  collection: Collection,
  mentions: Map<string, number>,
  nameOwners: Map<string, number>
): LexSense | null {
  let candidates = synset.members.filter(sense => isUsableProperName(displayName(sense)));
  const singleNames = new Set(
    candidates.map(displayName).filter(name => !name.includes(' '))
  );

  if (collection === 'people') {
    const fullNames = candidates.filter(sense => displayName(sense).includes(' '));
    const mentionsOf = (sense: LexSense) => mentions.get(displayName(sense)) ?? 0;
    const fullNameMentions = Math.max(0, ...fullNames.map(mentionsOf));

    // Someone the definitions call by one name and never by a full one is a
    // mononym: "Diocletian", not "Gaius Aurelius Valerius Diocletian". The
    // single name must be theirs alone, or it could be anybody ("Rhine").
    const mononyms = candidates.filter(sense =>
      !displayName(sense).includes(' ')
      && mentionsOf(sense) > 0
      && fullNameMentions === 0
      && (nameOwners.get(displayName(sense)) ?? 0) === 1
    );

    if (mononyms.length > 0) candidates = mononyms;
    else if (fullNames.length > 0) candidates = fullNames;
  }

  let best: LexSense | null = null;
  let bestRank: number[] = [];

  for (const sense of candidates) {
    const name = displayName(sense);
    const lastWord = name.slice(name.lastIndexOf(' ') + 1);
    const rank = [
      mentions.get(name) ?? 0,
      sense.tagCount ?? 0,
      /^[A-Z]/.test(name) ? 1 : 0, // "Riyadh" before "capital of Saudi Arabia"
      // "Lee Strasberg" before "Israel Strassberg" when the entry also lists "Strasberg"
      name.includes(' ') && singleNames.has(lastWord) ? 1 : 0,
      lexicon.ipaByWord.has(name) || lexicon.syllableCountByWord.has(sense.lemma) ? 1 : 0,
      -name.split(/\s+/).length,
      -sense.senseId,
    ];

    if (!best || compareRanks(rank, bestRank) > 0) {
      best = sense;
      bestRank = rank;
    }
  }

  return best;
}

function compareRanks(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/** The plain name of a class, for the curation rules ("composer", "river"). */
function className(lexicon: Lexicon, classId: number): string {
  const synset = lexicon.synsets.get(classId);
  if (!synset || synset.members.length === 0) return '';

  let first = synset.members[0];
  for (const member of synset.members) {
    if ((member.senseNumber ?? 99) < (first.senseNumber ?? 99)) first = member;
  }
  return first.lemma.toLowerCase();
}

/**
 * Find every named person and place fit to be a question.
 */
export function buildProperIndex(lexicon: Lexicon): ProperIndex {
  const index: ProperIndex = {
    entries: [],
    byCollection: new Map(),
    byClass: new Map(),
    bySynset: new Map(),
    rejectedByReason: {},
  };
  const reject = (reason: string) => {
    index.rejectedByReason[reason] = (index.rejectedByReason[reason] || 0) + 1;
  };

  const isNamedEntity = (synset: LexSynset) =>
    synset.members.length > 0 && lexicon.linked(synset.synsetId, ['instance hypernym']).length > 0;

  // How many entities answer to each name: "Rhine" is a river and a parapsychologist
  const nameOwners = new Map<string, number>();
  for (const synset of lexicon.synsets.values()) {
    if (!isNamedEntity(synset)) continue;
    for (const name of new Set(synset.members.map(displayName))) {
      nameOwners.set(name, (nameOwners.get(name) ?? 0) + 1);
    }
  }
  const mentions = countNameMentions(lexicon, nameOwners.keys());

  for (const synset of lexicon.synsets.values()) {
    if (!isNamedEntity(synset)) continue;
    const classIds = lexicon.linked(synset.synsetId, ['instance hypernym']);

    const candidate = {
      lexdomainName: lexicon.lexdomainNames.get(synset.lexdomainId) || '',
      classNames: classIds.map(id => className(lexicon, id)),
      definition: synset.definition,
      // Members of a synset are scored separately; use the first that has a band
      band: synset.members.find(member => member.band)?.band ?? null,
    };

    const rejection = properNounRejection(candidate);
    if (rejection) {
      reject(rejection);
      continue;
    }

    const collection = properNounCollection(candidate)!;
    const sense = chooseName(lexicon, synset, collection, mentions, nameOwners);
    if (!sense) {
      reject('no usable name');
      continue;
    }
    // A name that is itself a retired word (a place called by a slur). A name that only has one among its words is a name.
    if (isRetired({ lemma: sense.lemma, cased: sense.cased, pos: synset.pos, definition: synset.definition })) {
      reject(RETIRED_REJECTION);
      continue;
    }
    // Falling back to an obscure alias would make a worse question than none
    if (nameGivenAwayBy(displayName(sense), synset.definition)) {
      reject('definition gives the name away');
      continue;
    }

    const entry: ProperEntry = {
      synset,
      sense,
      name: displayName(sense),
      collection,
      classIds,
      // Of the name it is shown by: a shared first name ("George") says nothing about this George
      mentions: mentions.get(displayName(sense)) ?? 0,
    };
    index.entries.push(entry);
    index.bySynset.set(synset.synsetId, entry);
    push(index.byCollection, collection, entry);
    for (const classId of classIds) push(index.byClass, classId, entry);
  }

  return index;
}

/**
 * Choose wrong answers for a named person or place at the given level (1-5):
 * the three to show, or with a larger `size` a pool in tier order to draw
 * three from each time (see draw.ts).
 */
export function pickProperDistractors(
  lexicon: Lexicon,
  index: ProperIndex,
  target: ProperEntry,
  level: number,
  rng: Rng,
  size: number = DISTRACTORS_PER_QUESTION
): DistractorPick[] {
  const buildingPool = size > DISTRACTORS_PER_QUESTION;
  const tierCap = (strategy: string) => (buildingPool ? poolCap(strategy) : drawCap(strategy));
  const picks: DistractorPick[] = [];
  const targetClasses = new Set(target.classIds);
  // Other meanings that share one of the target's names would be confusing at best
  const excludedSynsets = new Set<number>([target.synset.synsetId]);
  for (const member of target.synset.members) {
    for (const synsetId of lexicon.synsetIdsOfWord(member.wordId)) excludedSynsets.add(synsetId);
  }
  const usedNames = new Set<string>([target.name.toLowerCase()]);
  const usedDefinitions = new Set<string>([target.synset.definition.trim().toLowerCase()]);

  const full = () => picks.length >= size;
  const sharesClass = (entry: ProperEntry) => entry.classIds.some(id => targetClasses.has(id));

  const consider = (entry: ProperEntry, strategy: string): boolean => {
    if (full() || excludedSynsets.has(entry.synset.synsetId)) return false;
    if (entry.collection !== target.collection) return false;
    if (usedNames.has(entry.name.toLowerCase())) return false;

    const definitionKey = entry.synset.definition.trim().toLowerCase();
    if (usedDefinitions.has(definitionKey)) return false;
    // A wrong answer that names the person or place being asked about is a hint
    if (nameGivenAwayBy(target.name, entry.synset.definition)) return false;

    picks.push({ synset: entry.synset, sense: entry.sense, strategy });
    excludedSynsets.add(entry.synset.synsetId);
    usedNames.add(entry.name.toLowerCase());
    usedDefinitions.add(definitionKey);
    return true;
  };

  /** Take from a pool by random probing, up to the tier's cap. */
  const takeRandom = (
    pool: ProperEntry[],
    strategy: string,
    accept?: (entry: ProperEntry) => boolean
  ) => {
    const max = tierCap(strategy);
    let added = 0;
    for (let probe = 0; probe < MAX_RANDOM_PROBES && !full() && added < max && pool.length > 0; probe++) {
      const entry = pool[Math.floor(rng() * pool.length)];
      if (accept && !accept(entry)) continue;
      if (consider(entry, strategy)) added++;
    }
  };

  // --- Where relatives come from ---

  const sameClass = target.classIds.flatMap(id => index.byClass.get(id) ?? []);
  // Kinds that share a parent with the target's kind: composer and pianist are both musicians
  const relatedClass = target.classIds
    .flatMap(id => lexicon.linked(id, ['hypernym']))
    .flatMap(parent => lexicon.linked(parent, ['hyponym']))
    .filter(id => !targetClasses.has(id))
    .flatMap(id => index.byClass.get(id) ?? []);
  const sameCollection = index.byCollection.get(target.collection) ?? [];

  const opening = openingWords(target.synset.definition);
  const describedAlike = (entry: ProperEntry) => openingWords(entry.synset.definition) === opening;
  const otherKind = (entry: ProperEntry) => !sharesClass(entry);

  // --- The levels ---

  if (level <= 1) {
    takeRandom(sameCollection, 'level1_other_kind', otherKind);
  } else if (level === 2) {
    takeRandom(relatedClass, 'level2_related_kind');
    takeRandom(sameCollection, 'level2_other_kind', otherKind);
  } else if (level === 3) {
    takeRandom(sameClass, 'level3_same_kind');
    takeRandom(relatedClass, 'level3_related_kind');
    takeRandom(sameCollection, 'level3_other_kind', otherKind);
  } else if (level === 4) {
    takeRandom(sameClass, 'level4_same_kind');
    takeRandom(relatedClass, 'level4_related_kind');
  } else {
    takeRandom(sameClass, 'level5_same_kind_described_alike', describedAlike);
    takeRandom(sameClass, 'level5_same_kind');
    takeRandom(relatedClass, 'level5_related_kind');
  }

  // Last resort, so a question is only dropped when the collection has nothing left
  if (picks.length < DISTRACTORS_PER_QUESTION) takeRandom(sameCollection, `level${level}_fallback_same_collection`);

  return picks;
}

/** The first two words of a definition: "French composer", "a river". */
function openingWords(definition: string): string {
  return (definition.toLowerCase().match(/[a-z]+/g) || []).slice(0, 2).join(' ');
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

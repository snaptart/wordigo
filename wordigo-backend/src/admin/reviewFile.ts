/**
 * The review file: docs/word-review.csv, the words that were put up for a
 * decision when the bank was scanned for loaded words.
 *
 * It is read once, by `npm run review:import`, which loads it into the
 * word_decisions table. After that the table is where decisions are made (in
 * the admin); the file is only where the rows came from.
 *
 * This file reads the CSV and matches each row to the dictionary's own word
 * and meaning. Pure: the script supplies the text and the dictionary rows.
 */

/**
 * Split CSV text into rows of fields. Fields may be quoted, and a quoted
 * field may hold commas, line breaks and doubled quotes (""). Blank lines are
 * dropped.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;

  const endField = () => {
    row.push(field);
    field = '';
    wasQuoted = false;
  };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };

  // A byte-order mark at the start is not part of the first field
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
    } else if (char === ',') {
      endField();
    } else if (char === '\n') {
      endRow();
    } else if (char !== '\r') {
      field += char;
    }
  }

  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** A row of the review file. */
export interface ReviewFileRow {
  /** Its line among the file's rows, counting the header as 1 */
  line: number;
  word: string;
  partOfSpeech: string;
  definition: string;
  group: string;
  whyFlagged: string;
  inTheBank: string;
}

const COLUMNS = ['word', 'part_of_speech', 'definition', 'group', 'why_flagged', 'in_the_bank'];

/** Read the review file. Throws if a column it needs is not there. */
export function readReviewFile(text: string): ReviewFileRow[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error('The review file is empty.');

  const names = header.map(name => name.trim().toLowerCase());
  const at = (name: string) => {
    const index = names.indexOf(name);
    if (index < 0) throw new Error(`The review file has no "${name}" column.`);
    return index;
  };
  const [word, partOfSpeech, definition, group, whyFlagged, inTheBank] = COLUMNS.map(at);

  return rows.map((fields, index) => ({
    line: index + 2,
    word: (fields[word] ?? '').trim(),
    partOfSpeech: (fields[partOfSpeech] ?? '').trim().toLowerCase(),
    definition: (fields[definition] ?? '').trim(),
    group: (fields[group] ?? '').trim(),
    whyFlagged: (fields[whyFlagged] ?? '').trim(),
    inTheBank: (fields[inTheBank] ?? '').trim(),
  }));
}

/** The dictionary's letters for a part of speech as the file names it. Adjectives come in two kinds. */
export const POS_LETTERS: Record<string, string[]> = {
  noun: ['n'],
  verb: ['v'],
  adjective: ['a', 's'],
  adverb: ['r'],
};

/** A word in one meaning, as the dictionary has it. */
export interface DictionarySense {
  senseId: number;
  lemma: string;
  cased?: string | null;
  pos: string;
  definition: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The dictionary's sense a row is about: the same word, the same part of
 * speech and the same definition, word for word. Undefined if there is none.
 * (Where the dictionary has the same word and definition twice, the lower
 * sense number is taken, so the answer does not depend on the order given.)
 */
export function matchReviewRow(row: ReviewFileRow, senses: DictionarySense[]): DictionarySense | undefined {
  const letters = POS_LETTERS[row.partOfSpeech];
  if (!letters) return undefined;

  return senses
    .filter(sense =>
      (same(sense.lemma, row.word) || (!!sense.cased && same(sense.cased, row.word)))
      && letters.includes(sense.pos)
      && same(sense.definition, row.definition))
    .sort((a, b) => a.senseId - b.senseId)[0];
}

export interface ReviewMatch {
  row: ReviewFileRow;
  sense: DictionarySense;
}

export interface ReviewMatching {
  matched: ReviewMatch[];
  /** Rows the dictionary has no such word and meaning for */
  unmatched: ReviewFileRow[];
  /** Rows that are the same word and meaning as an earlier row */
  repeated: ReviewFileRow[];
}

/** Match every row of the file. A word and meaning is taken once, from the first row that names it. */
export function matchReviewFile(rows: ReviewFileRow[], senses: DictionarySense[]): ReviewMatching {
  const byWord = new Map<string, DictionarySense[]>();
  const index = (key: string, sense: DictionarySense) => {
    const list = byWord.get(key);
    if (list) list.push(sense);
    else byWord.set(key, [sense]);
  };
  for (const sense of senses) {
    index(sense.lemma.trim().toLowerCase(), sense);
    if (sense.cased && !same(sense.cased, sense.lemma)) index(sense.cased.trim().toLowerCase(), sense);
  }

  const result: ReviewMatching = { matched: [], unmatched: [], repeated: [] };
  const taken = new Set<number>();

  for (const row of rows) {
    const sense = matchReviewRow(row, byWord.get(row.word.toLowerCase()) ?? []);
    if (!sense) result.unmatched.push(row);
    else if (taken.has(sense.senseId)) result.repeated.push(row);
    else {
      taken.add(sense.senseId);
      result.matched.push({ row, sense });
    }
  }

  return result;
}

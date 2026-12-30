import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { DictionarySense, matchReviewFile, matchReviewRow, parseCsv, readReviewFile } from './reviewFile';

test('plain fields are split on commas, rows on line breaks of either kind', () => {
  assert.deepEqual(parseCsv('a,b,c\r\nd,e,f\ng,h,i'), [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']]);
});

test('a quoted field keeps its commas, its line breaks and its doubled quotes', () => {
  assert.deepEqual(
    parseCsv('word,definition,why\nhookah,"an oriental tobacco pipe, with a long tube","defined as ""an oriental pipe"""\nx,"two\nlines",y\n'),
    [
      ['word', 'definition', 'why'],
      ['hookah', 'an oriental tobacco pipe, with a long tube', 'defined as "an oriental pipe"'],
      ['x', 'two\nlines', 'y'],
    ]
  );
});

test('empty fields are kept, blank lines are not, and a last line needs no line break', () => {
  assert.deepEqual(parseCsv('a,,c\n\n,,\nlast,,'), [['a', '', 'c'], ['', '', ''], ['last', '', '']]);
});

test('a quote in the middle of an unquoted field is just a quote', () => {
  assert.deepEqual(parseCsv('5" nail,b'), [['5" nail', 'b']]);
});

test('a byte-order mark is not part of the first field', () => {
  assert.deepEqual(parseCsv('\ufeffword,pos\na,b'), [['word', 'pos'], ['a', 'b']]);
});

const HEADER = 'word,part_of_speech,definition,group,why_flagged,in_the_bank,retired,decision';

test('the review file is read by its column names, whatever their order', () => {
  const rows = readReviewFile(`${HEADER}\nbumpkin,noun,"a person who is not very intelligent, or interested in culture",borderline,a country person as a simpleton,asked,no,\n`);
  assert.deepEqual(rows, [{
    line: 2,
    word: 'bumpkin',
    partOfSpeech: 'noun',
    definition: 'a person who is not very intelligent, or interested in culture',
    group: 'borderline',
    whyFlagged: 'a country person as a simpleton',
    inTheBank: 'asked',
  }]);

  const reordered = readReviewFile('group,word,in_the_bank,definition,why_flagged,part_of_speech\ng,w,asked,d,y,Verb\n');
  assert.equal(reordered[0].word, 'w');
  assert.equal(reordered[0].partOfSpeech, 'verb');
  assert.equal(reordered[0].group, 'g');
});

test('a file without a column it needs is refused', () => {
  assert.throws(() => readReviewFile('word,definition\na,b\n'), /part_of_speech/);
  assert.throws(() => readReviewFile(''), /empty/);
});

const SENSES: DictionarySense[] = [
  { senseId: 10, lemma: 'savage', pos: 'n', definition: 'a member of an uncivilized people' },
  { senseId: 11, lemma: 'savage', pos: 'v', definition: 'attack brutally and fiercely' },
  { senseId: 12, lemma: 'savage', pos: 's', definition: 'wild and menacing' },
  { senseId: 13, lemma: 'barbarian', pos: 'n', definition: 'a member of an uncivilized people' },
  { senseId: 14, lemma: 'gypsy', cased: 'Gypsy', pos: 'n', definition: 'a member of a people with dark skin and hair' },
  { senseId: 16, lemma: 'twin', pos: 'n', definition: 'the same twice' },
  { senseId: 15, lemma: 'twin', pos: 'n', definition: 'the same twice' },
];

const row = (word: string, partOfSpeech: string, definition: string, line = 2) =>
  ({ line, word, partOfSpeech, definition, group: 'g', whyFlagged: 'y', inTheBank: 'asked' });

test('a row is matched by its word, its part of speech and its definition, word for word', () => {
  assert.equal(matchReviewRow(row('savage', 'noun', 'a member of an uncivilized people'), SENSES)?.senseId, 10);
  assert.equal(matchReviewRow(row('savage', 'verb', 'attack brutally and fiercely'), SENSES)?.senseId, 11);
  assert.equal(matchReviewRow(row('barbarian', 'noun', 'a member of an uncivilized people'), SENSES)?.senseId, 13);
});

test('an adjective is matched to either of the dictionary\'s two kinds', () => {
  assert.equal(matchReviewRow(row('savage', 'adjective', 'wild and menacing'), SENSES)?.senseId, 12);
});

test('capitals and spaces at the ends make no difference', () => {
  assert.equal(matchReviewRow(row('Savage', 'noun', '  A member of an uncivilized people '), SENSES)?.senseId, 10);
  assert.equal(matchReviewRow(row('Gypsy', 'noun', 'a member of a people with dark skin and hair'), SENSES)?.senseId, 14);
  assert.equal(matchReviewRow(row('gypsy', 'noun', 'a member of a people with dark skin and hair'), SENSES)?.senseId, 14);
});

test('the wrong part of speech, a different definition or an unknown word is no match', () => {
  assert.equal(matchReviewRow(row('savage', 'verb', 'a member of an uncivilized people'), SENSES), undefined);
  assert.equal(matchReviewRow(row('savage', 'noun', 'a member of an uncivilised people'), SENSES), undefined);
  assert.equal(matchReviewRow(row('nonesuch', 'noun', 'a member of an uncivilized people'), SENSES), undefined);
  assert.equal(matchReviewRow(row('savage', 'pronoun', 'a member of an uncivilized people'), SENSES), undefined);
});

test('where the dictionary has the same word and definition twice, the lower sense is taken', () => {
  assert.equal(matchReviewRow(row('twin', 'noun', 'the same twice'), SENSES)?.senseId, 15);
});

test('a whole file: matched, unmatched, and the same word and meaning named twice', () => {
  const result = matchReviewFile([
    row('savage', 'noun', 'a member of an uncivilized people', 2),
    row('nonesuch', 'noun', 'nothing', 3),
    row('Savage', 'noun', 'a member of an uncivilized people', 4),
    row('barbarian', 'noun', 'a member of an uncivilized people', 5),
  ], SENSES);

  assert.deepEqual(result.matched.map(match => [match.row.line, match.sense.senseId]), [[2, 10], [5, 13]]);
  assert.deepEqual(result.unmatched.map(r => r.line), [3]);
  assert.deepEqual(result.repeated.map(r => r.line), [4]);
});

test('the file in the repository reads cleanly: every row has a word, a known part of speech, a definition and a group', () => {
  const file = path.resolve(__dirname, '..', '..', '..', 'docs', 'word-review.csv');
  const rows = readReviewFile(fs.readFileSync(file, 'utf8'));

  assert.ok(rows.length > 400, `only ${rows.length} rows`);
  for (const r of rows) {
    assert.ok(r.word, `line ${r.line} has no word`);
    assert.ok(['noun', 'verb', 'adjective', 'adverb'].includes(r.partOfSpeech), `line ${r.line}: part of speech "${r.partOfSpeech}"`);
    assert.ok(r.definition, `line ${r.line} has no definition`);
    assert.ok(r.group, `line ${r.line} has no group`);
  }
});

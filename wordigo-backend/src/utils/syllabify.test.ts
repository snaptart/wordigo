/**
 * Tests for syllable breaks and the pronunciation block. Run with `npm test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { syllabify, formatSyllables, countIpaSyllables, countSpellingSyllables } from './syllabify';
import { buildPronunciationData, rebuildPronunciationData } from './pronunciationBuilder';

const dotted = (word: string, count?: number) => formatSyllables(syllabify(word, count));

test('known syllable counts give the full set of breaks', () => {
  assert.equal(dotted('abandon', 3), 'a·ban·don');
  assert.equal(dotted('dictionary', 4), 'dic·tio·na·ry');
  assert.equal(dotted('expurgate', 3), 'ex·pur·gate');
  assert.equal(dotted('prodigy', 3), 'pro·di·gy');
  assert.equal(dotted('table', 2), 'ta·ble');
  assert.equal(dotted('better', 2), 'bet·ter');
  assert.equal(dotted('lexicographer', 5), 'lex·i·cog·ra·pher');
});

test('the words the review flagged come out right', () => {
  // was "un·cont·rol·lab·ly"
  assert.equal(dotted('uncontrollably', 5), 'un·con·trol·la·bly');
  // was "tan·sy-s·mel·ling": never a lone consonant, never a break beside the hyphen
  const tansy = dotted('tansy-smelling');
  assert.ok(!/(^|[·-])[^aeiouy·-]+([·-]|$)/.test(tansy), tansy);
  assert.ok(!tansy.includes('·-') && !tansy.includes('-·'), tansy);
  assert.ok(tansy.startsWith('tan·sy-'), tansy);
});

test('one-syllable words are left whole', () => {
  for (const word of ['rump', 'fire', 'queue', 'gate', 'strengths']) {
    assert.equal(dotted(word, 1), word);
  }
});

test('joining the syllables always gives back the word', () => {
  const words = [
    'tansy-smelling', 'medical evacuation', 'St. Louis', "O'Brien", 'Blue Nile', 'uncontrollably',
    'onomatopoeia', 'rhythm', 'a', 'Susquehanna River', 'well-to-do', 'naive',
  ];
  for (const word of words) {
    for (const count of [undefined, 1, 2, 3, 6]) {
      assert.equal(syllabify(word, count).join(''), word, `${word} / ${count}`);
    }
  }
});

test('every syllable of a single word contains a vowel', () => {
  const words = ['lexicographer', 'uncontrollably', 'abstract', 'pumpkin', 'monster', 'squirrel', 'syllable', 'rhythm'];
  for (const word of words) {
    for (const count of [undefined, 2, 3, 4, 5, 6]) {
      const syllables = syllabify(word, count);
      if (syllables.length > 1) {
        assert.ok(syllables.every(s => /[aeiouy]/i.test(s)), `${word} / ${count}: ${syllables.join('·')}`);
      }
    }
  }
});

test('without a known count only safe breaks are made', () => {
  // Fewer dots than a dictionary would show, but none in the wrong place
  assert.equal(dotted('abandon'), 'aban·don');
  assert.equal(dotted('rump'), 'rump');
});

test('an impossible count never invents breaks or loses letters', () => {
  assert.equal(syllabify('rump', 4).join(''), 'rump');
  assert.equal(dotted('idea', 3), 'i·dea');
  assert.equal(syllabify('dictionary', 1).join(''), 'dictionary');
});

test('names keep their spaces and get no dot beside them', () => {
  assert.equal(dotted('Blue Nile'), 'Blue Nile');
  assert.ok(!dotted('Susquehanna River').includes('· '));
  assert.ok(!dotted("O'Brien").includes("'·"));
});

test('syllables are counted from IPA by vowel sound, diphthongs as one', () => {
  assert.equal(countIpaSyllables('/ˈɹəmp/'), 1);
  assert.equal(countIpaSyllables('/ˈdeɪli/'), 2);
  assert.equal(countIpaSyllables('/aɪˈdiə/'), 3);
  assert.equal(countIpaSyllables('/kɹiˈeɪt/'), 2);
  assert.equal(countIpaSyllables('/əˈbændən/'), 3);
  assert.equal(countIpaSyllables('/ˈdɪkʃəˌnɛɹi/'), 4);
  assert.equal(countIpaSyllables(''), 0);
});

test('spelling-based counting handles silent e and -le', () => {
  assert.equal(countSpellingSyllables('gate'), 1);
  assert.equal(countSpellingSyllables('table'), 2);
  assert.equal(countSpellingSyllables('measles'), 2);
  assert.equal(countSpellingSyllables('abandon'), 3);
});

test('the pronunciation block shows spelling syllables, never IPA fragments', () => {
  // IPA but no CMUdict count: this used to show the transcription cut into pieces
  const block = buildPronunciationData('abandon', '/əˈbændən/', undefined)!;
  assert.equal(block.formattedSyllables, 'a·ban·don');
  assert.equal(block.syllableCount, 3);
  assert.equal(block.ipa, '/əˈbændən/');
  assert.ok(block.syllables.every(s => /^[a-z]+$/.test(s)));
});

test('CMUdict count wins over the IPA count; no data still gives the word', () => {
  assert.equal(buildPronunciationData('every', '/ˈɛvɝi/', 2)!.syllableCount, 2);
  const bare = buildPronunciationData('rump', undefined, undefined)!;
  assert.equal(bare.formattedSyllables, 'rump');
  assert.equal(bare.ipa, '');
});

test('a stored block with phonetic fragments is rebuilt from the word', () => {
  const stored = { ipa: '/əˈbændən/', syllables: ['ə', 'bæn', 'dən'], syllableCount: 3, formattedSyllables: 'ə·BÆN·dən' };
  const rebuilt = rebuildPronunciationData('abandon', stored)!;
  assert.equal(rebuilt.formattedSyllables, 'a·ban·don');
  assert.equal(rebuilt.ipa, stored.ipa);
});

test('a stored block for a hyphenated word loses its stray break', () => {
  const stored = { ipa: '', syllables: ['tan', 'sy-s', 'mel', 'ling'], syllableCount: 4, formattedSyllables: 'tan·sy-s·mel·ling' };
  const rebuilt = rebuildPronunciationData('tansy-smelling', stored)!;
  assert.ok(!rebuilt.formattedSyllables.includes('-s·'), rebuilt.formattedSyllables);
});

test('no stored block, no pronunciation (names without a transcription stay bare)', () => {
  assert.equal(rebuildPronunciationData('Ravel', undefined), undefined);
});

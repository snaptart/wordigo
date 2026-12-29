/**
 * The kinds of question the server sends, and how each is put to the player.
 *
 *   definition   (classic) a word and four definitions: pick the word's
 *   word         a definition and four words: pick the word it defines
 *   not_meaning  a word and four definitions, three of them real meanings of
 *                it: pick the one that is not
 *   antonym      a word and four words: pick its opposite
 *
 * The server builds and judges them all; the browser only needs to know how
 * to lay each one out.
 */

export const QUESTION_TYPE_DEFINITION = 'definition';
export const QUESTION_TYPE_WORD = 'word';
export const QUESTION_TYPE_NOT_MEANING = 'not_meaning';
export const QUESTION_TYPE_ANTONYM = 'antonym';

/** Are this kind of question's four options words (rather than definitions)? */
export function optionsAreWords(type?: string): boolean {
  return type === QUESTION_TYPE_WORD || type === QUESTION_TYPE_ANTONYM;
}

/** What the player is asked to do, for the kinds that need saying. The classic kind needs none. */
export function instructionFor(type?: string): string | null {
  switch (type) {
    case QUESTION_TYPE_WORD:
      return 'which word is this?';
    case QUESTION_TYPE_NOT_MEANING:
      return 'three of these are meanings of the word. which one is not?';
    case QUESTION_TYPE_ANTONYM:
      return 'which word means the opposite?';
    default:
      return null;
  }
}

/** A short name for a kind of question, for lists (history, the lexicon). */
export function questionTypeName(type?: string): string | null {
  switch (type) {
    case QUESTION_TYPE_WORD:
      return 'pick the word';
    case QUESTION_TYPE_NOT_MEANING:
      return 'not a meaning';
    case QUESTION_TYPE_ANTONYM:
      return 'opposite';
    default:
      return null;
  }
}

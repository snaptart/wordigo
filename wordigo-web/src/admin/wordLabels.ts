import type { Decision, RetiredBy } from './adminApi';

/**
 * How the word review and the word inspector say things: the same words for
 * the same thing on both pages.
 */

/** What can be decided, in the order the keys 1, 2, 3 and 0 give them. */
export const CHOICES: Array<{ decision: Decision | null; key: string; label: string; doing: string }> = [
  { decision: 'keep', key: '1', label: 'keep', doing: 'keep' },
  { decision: 'retire_meaning', key: '2', label: 'retire this meaning', doing: 'retire the meaning of' },
  { decision: 'retire_word', key: '3', label: 'retire the word', doing: 'retire the word for' },
  { decision: null, key: '0', label: 'undecided', doing: 'put back to undecided' },
];

export function decisionLabel(decision: Decision | null): string {
  if (decision === 'keep') return 'kept';
  if (decision === 'retire_meaning') return 'retired: this meaning';
  if (decision === 'retire_word') return 'retired: the word';
  return 'undecided';
}

export const retires = (decision: Decision | null): boolean => decision === 'retire_meaning' || decision === 'retire_word';

/** Why a word is out of the game when its own row did not put it there. */
export function retiredByLabel(by: RetiredBy): string {
  const what = by.kind === 'word' ? 'the word is retired' : 'this meaning is retired';
  if (by.source === 'built in') return `${what} in the built-in list (${by.group}); it cannot be changed here`;
  return by.through ? `${what} through the decision on "${by.through}"` : `${what} by another decision`;
}

/** What the game does with a word in one meaning, from how many questions it has and how many are on. */
export function inTheGame(questions: number, questionsOn: number): string {
  if (questions === 0) return 'no question in the bank';
  const count = `${questions} question${questions === 1 ? '' : 's'}`;
  if (questionsOn === questions) return `asked (${count})`;
  if (questionsOn === 0) return `switched off (${count})`;
  return `${questionsOn} of ${count} on`;
}

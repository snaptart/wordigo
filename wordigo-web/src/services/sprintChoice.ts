/**
 * What the player last chose for a sprint: how long, and how hard. Remembered
 * on the device so the sprint page opens the way they left it.
 */

import type { Difficulty } from './settings';

/** The lengths on offer, in seconds. The server accepts exactly these. */
export const SPRINT_DURATIONS = [60, 120, 300] as const;
export const DEFAULT_SPRINT_DURATION = 120;

export interface SprintChoice {
  durationSeconds: number;
  /** null: whatever the player's difficulty setting is */
  difficulty: Difficulty | null;
}

const SPRINT_CHOICE_KEY = 'wordigo_sprint';

const DIFFICULTIES: Difficulty[] = ['easy', 'less_easy', 'medium', 'hard', 'hardest', 'adaptive'];

export function loadSprintChoice(): SprintChoice {
  try {
    const stored = JSON.parse(localStorage.getItem(SPRINT_CHOICE_KEY) ?? 'null');
    return {
      durationSeconds: (SPRINT_DURATIONS as readonly number[]).includes(stored?.durationSeconds)
        ? stored.durationSeconds
        : DEFAULT_SPRINT_DURATION,
      difficulty: DIFFICULTIES.includes(stored?.difficulty) ? stored.difficulty : null,
    };
  } catch {
    return { durationSeconds: DEFAULT_SPRINT_DURATION, difficulty: null };
  }
}

export function saveSprintChoice(choice: SprintChoice): void {
  try {
    localStorage.setItem(SPRINT_CHOICE_KEY, JSON.stringify(choice));
  } catch {
    // Not being able to remember this is harmless
  }
}

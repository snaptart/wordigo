/**
 * Plans: what an optional subscription would include, and whether a player
 * may use a feature.
 *
 * The gate is OFF unless PLAN_GATE is set to "on", and while it is off every
 * feature is open to everyone, guests included: nothing is locked and nothing
 * is charged for. Turning the gate on is the owner's decision; this file
 * only says what would then need a subscription.
 *
 * Pure. The plan service reads an account's plan and asks here.
 */

/** The features an optional subscription covers. Everything else is always free. */
export type PremiumFeature =
  /** Going back over missed words */
  | 'review'
  /** Personal bests and the streak calendar */
  | 'full_stats'
  /** Leaderboards of earlier days' challenges */
  | 'daily_archive'
  /** Themed runs and word-list packs */
  | 'themed_lists'
  /** Classes, and the teacher's view of them */
  | 'classroom';

export const PREMIUM_FEATURES: PremiumFeature[] = ['review', 'full_stats', 'daily_archive', 'themed_lists', 'classroom'];

export const FREE_PLAN = 'free';
export const PAID_PLAN = 'plus';

/** What is known about an account's plan. Null for a guest. */
export interface PlanState {
  plan: string;
  /** When the plan runs out; null for one that runs until cancelled */
  expiresAt: Date | null;
}

/** Is the gate switched on? Only the exact value "on" counts, so a typo leaves everything free. */
export function gateIsOn(setting: string | undefined): boolean {
  return (setting ?? '').trim().toLowerCase() === 'on';
}

/** Does this account hold a paid plan right now? */
export function planIsActive(state: PlanState | null, now: Date = new Date()): boolean {
  if (!state || state.plan === FREE_PLAN || !state.plan) return false;
  return state.expiresAt === null || state.expiresAt.getTime() > now.getTime();
}

/**
 * May this player use a premium feature?
 *
 * With the gate off: always. With it on: only with a paid plan that has not
 * run out.
 */
export function hasAccess(_feature: PremiumFeature, state: PlanState | null, gateOn: boolean, now: Date = new Date()): boolean {
  if (!gateOn) return true;
  return planIsActive(state, now);
}

/** Hints in a hint pack. */
export const HINT_PACK_SIZE = 10;

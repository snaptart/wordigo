/**
 * Plan Service
 *
 * An account's plan and hint credits, and the one question the rest of the
 * server asks about them: may this player use this feature?
 *
 * While the gate is off (the default; see game/plans.ts) the answer is
 * always yes, for guests too, and the plan columns need not even exist yet.
 */

import prisma from '../utils/prisma';
import { env } from '../config/features';
import {
  PremiumFeature,
  PREMIUM_FEATURES,
  PlanState,
  FREE_PLAN,
  PAID_PLAN,
  HINT_PACK_SIZE,
  gateIsOn,
  hasAccess,
  planIsActive,
} from '../game/plans';

/** Is the plan gate switched on in this deployment? Off unless PLAN_GATE=on. */
export function planGateOn(): boolean {
  return gateIsOn(env('PLAN_GATE'));
}

/** A feature that needs a subscription the player does not have. Controllers answer 402. */
export class PlanRequiredError extends Error {
  status = 402;

  constructor(public feature: PremiumFeature) {
    super('That is part of the subscription.');
    this.name = 'PlanRequiredError';
  }
}

interface PlanRow {
  plan: string;
  plan_expires_at: Date | null;
  hint_credits: number;
}

async function readPlan(userId: number): Promise<PlanRow | null> {
  const rows = await prisma.$queryRawUnsafe<PlanRow[]>(
    `SELECT plan, plan_expires_at, hint_credits FROM users WHERE id = $1`, userId
  );
  return rows[0] ?? null;
}

/** May this player (an account id, or undefined for a guest) use a feature? */
export async function canUse(feature: PremiumFeature, userId?: number): Promise<boolean> {
  // The gate is off: no need to look anything up
  if (!planGateOn()) return true;
  if (!userId) return false;

  const row = await readPlan(userId);
  const state: PlanState | null = row ? { plan: row.plan, expiresAt: row.plan_expires_at } : null;
  return hasAccess(feature, state, true);
}

/** Throw PlanRequiredError unless the player may use the feature. */
export async function requireAccess(feature: PremiumFeature, userId?: number): Promise<void> {
  if (!(await canUse(feature, userId))) throw new PlanRequiredError(feature);
}

export interface PlanSummary {
  plan: string;
  /** Whether a paid plan is in force right now */
  active: boolean;
  expiresAt: string | null;
  hintCredits: number;
  /** Whether anything is locked at all in this deployment */
  gateOn: boolean;
  /** What a subscription covers, and whether this player can use each now */
  features: Array<{ feature: PremiumFeature; open: boolean }>;
}

/** An account's plan, for the plan page. */
export async function getPlanSummary(userId: number): Promise<PlanSummary> {
  const gateOn = planGateOn();
  const row = await readPlan(userId).catch(() => null); // the columns may not exist yet
  const state: PlanState | null = row ? { plan: row.plan, expiresAt: row.plan_expires_at } : null;

  return {
    plan: row?.plan ?? FREE_PLAN,
    active: planIsActive(state),
    expiresAt: row?.plan_expires_at ? row.plan_expires_at.toISOString() : null,
    hintCredits: row?.hint_credits ?? 0,
    gateOn,
    features: PREMIUM_FEATURES.map(feature => ({ feature, open: hasAccess(feature, state, gateOn) })),
  };
}

/** How many hint credits an account has. 0 if the column does not exist yet. */
export async function getHintCredits(userId: number): Promise<number> {
  return (await readPlan(userId).catch(() => null))?.hint_credits ?? 0;
}

/**
 * Record a completed payment once. Returns false if this payment (by the
 * provider's reference) was already applied, so a repeated notice changes nothing.
 */
async function claimPurchase(userId: number, kind: string, reference: string): Promise<boolean> {
  const inserted = await prisma.$executeRawUnsafe(
    `INSERT INTO purchases (user_id, kind, provider_ref) VALUES ($1, $2, $3) ON CONFLICT (provider_ref) DO NOTHING`,
    userId, kind, reference
  );
  return inserted > 0;
}

/** A subscription was paid for: the account is on the paid plan until it is cancelled. */
export async function startSubscription(userId: number, reference: string, customerId: string | null): Promise<boolean> {
  if (!(await claimPurchase(userId, 'subscription', reference))) return false;

  await prisma.$executeRawUnsafe(
    `UPDATE users SET plan = $2, plan_expires_at = NULL, billing_customer_id = COALESCE($3, billing_customer_id) WHERE id = $1`,
    userId, PAID_PLAN, customerId
  );
  return true;
}

/** A subscription ended: the account goes back to the free plan. */
export async function endSubscription(customerId: string): Promise<void> {
  await prisma.$executeRawUnsafe(
    `UPDATE users SET plan = $2, plan_expires_at = NULL WHERE billing_customer_id = $1`,
    customerId, FREE_PLAN
  );
}

/** A hint pack was paid for: add its hints to the account. */
export async function addHintPack(userId: number, reference: string): Promise<boolean> {
  if (!(await claimPurchase(userId, 'hints', reference))) return false;

  await prisma.$executeRawUnsafe(`UPDATE users SET hint_credits = hint_credits + $2 WHERE id = $1`, userId, HINT_PACK_SIZE);
  return true;
}

/** Take one hint credit from an account, if it has one. Returns what is left, or null if it had none. */
export async function spendHintCredit(userId: number): Promise<number | null> {
  const rows = await prisma.$queryRawUnsafe<Array<{ hint_credits: number }>>(
    `UPDATE users SET hint_credits = hint_credits - 1 WHERE id = $1 AND hint_credits > 0 RETURNING hint_credits`,
    userId
  );
  return rows[0]?.hint_credits ?? null;
}

/** Give a hint credit back (the hint could not be added to the game after all). */
export async function refundHintCredit(userId: number): Promise<void> {
  await prisma.$executeRawUnsafe(`UPDATE users SET hint_credits = hint_credits + 1 WHERE id = $1`, userId);
}

/** The payment provider's id for an account, if it has paid before. */
export async function getBillingCustomerId(userId: number): Promise<string | null> {
  const rows = await prisma.$queryRawUnsafe<Array<{ billing_customer_id: string | null }>>(
    `SELECT billing_customer_id FROM users WHERE id = $1`, userId
  );
  return rows[0]?.billing_customer_id ?? null;
}

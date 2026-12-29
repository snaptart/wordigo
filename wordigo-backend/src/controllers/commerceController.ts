/**
 * Commerce Controller
 *
 * The plan page, checkout and its webhook, and classes. Nothing here charges
 * anyone unless the payment keys are set, and nothing is locked unless the
 * plan gate is switched on.
 */

import { Request, Response } from 'express';
import { getPlanSummary, requireAccess, PlanRequiredError } from '../services/planService';
import { createCheckout, handleWebhook, paymentsConfigured, productsOnSale, BillingError } from '../services/billingService';
import { isProduct } from '../billing/stripe';
import { HINT_PACK_SIZE } from '../game/plans';
import {
  listClasses,
  createClass,
  joinClass,
  leaveClass,
  deleteClass,
  getClassProgress,
  ClassError,
} from '../services/classService';

function sendError(res: Response, error: unknown, message: string) {
  if (error instanceof BillingError || error instanceof ClassError || error instanceof PlanRequiredError) {
    return res.status(error.status).json({ success: false, error: error.message });
  }
  console.error(`${message}:`, error);
  return res.status(500).json({ success: false, error: message });
}

/**
 * GET /api/plan
 * The logged-in player's plan and hint credits, what a subscription covers,
 * and what (if anything) is for sale.
 */
export async function plan(req: Request, res: Response) {
  try {
    const summary = await getPlanSummary(req.user!.userId);
    res.json({ success: true, data: { ...summary, onSale: productsOnSale(), hintPackSize: HINT_PACK_SIZE } });
  } catch (error) {
    sendError(res, error, 'Failed to load the plan');
  }
}

/**
 * POST /api/billing/checkout   { product: 'subscription' | 'hints' }
 * Start a payment. The reply is the address of the provider's payment page.
 * Answers 404 until the payment keys are set.
 */
export async function checkout(req: Request, res: Response) {
  if (!paymentsConfigured()) {
    return res.status(404).json({ success: false, error: 'Payments are not set up' });
  }

  if (!isProduct(req.body?.product)) {
    return res.status(400).json({ success: false, error: 'Say what is being bought: subscription or hints' });
  }

  try {
    res.json({ success: true, data: { url: await createCheckout(req.user!.userId, req.body.product) } });
  } catch (error) {
    sendError(res, error, 'Failed to start the payment');
  }
}

/**
 * POST /api/billing/webhook
 * The payment provider saying a payment went through, or a subscription
 * ended. Checked against its signature before anything is done.
 */
export async function webhook(req: Request, res: Response) {
  try {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const outcome = await handleWebhook(rawBody, req.headers['stripe-signature']);
    res.json({ received: true, outcome });
  } catch (error) {
    sendError(res, error, 'Failed to handle the payment notice');
  }
}

function classIdOf(req: Request): number | null {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** GET /api/classes - the classes the caller teaches or belongs to */
export async function classes(req: Request, res: Response) {
  try {
    res.json({ success: true, data: { classes: await listClasses(req.user!.userId) } });
  } catch (error) {
    sendError(res, error, 'Failed to load classes');
  }
}

/** POST /api/classes   { name } - make a class; the caller is its teacher */
export async function classCreate(req: Request, res: Response) {
  try {
    await requireAccess('classroom', req.user!.userId);
    res.json({ success: true, data: { class: await createClass(req.user!.userId, req.body?.name) } });
  } catch (error) {
    sendError(res, error, 'Failed to make the class');
  }
}

/** POST /api/classes/join   { code } - join a class by its code */
export async function classJoin(req: Request, res: Response) {
  try {
    res.json({ success: true, data: { class: await joinClass(req.user!.userId, req.body?.code) } });
  } catch (error) {
    sendError(res, error, 'Failed to join the class');
  }
}

/** GET /api/classes/:id - how the class is getting on, for its teacher */
export async function classProgress(req: Request, res: Response) {
  const classId = classIdOf(req);
  if (!classId) return res.status(400).json({ success: false, error: 'That is not a class' });

  try {
    res.json({ success: true, data: await getClassProgress(req.user!.userId, classId) });
  } catch (error) {
    sendError(res, error, 'Failed to load the class');
  }
}

/** DELETE /api/classes/:id - the teacher deletes the class; DELETE /api/classes/:id/membership - a member leaves */
export async function classRemove(req: Request, res: Response) {
  const classId = classIdOf(req);
  if (!classId) return res.status(400).json({ success: false, error: 'That is not a class' });

  try {
    if (req.path.endsWith('/membership')) await leaveClass(req.user!.userId, classId);
    else await deleteClass(req.user!.userId, classId);
    res.json({ success: true, data: { removed: true } });
  } catch (error) {
    sendError(res, error, 'Failed to remove the class');
  }
}

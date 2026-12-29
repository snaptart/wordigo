/**
 * The parts of taking a payment that can be worked out without the network:
 * what to ask the payment provider (Stripe) for, and checking that a message
 * claiming to be from it really is.
 *
 * Nothing here runs unless the payment keys are set; see billingService.ts.
 * Pure.
 */

import crypto from 'crypto';

export type Product = 'subscription' | 'hints';

export function isProduct(value: unknown): value is Product {
  return value === 'subscription' || value === 'hints';
}

/**
 * The form fields for a Stripe Checkout session: the hosted page where the
 * player pays. Card details are entered there, never here.
 */
export function checkoutFields(input: {
  product: Product;
  priceId: string;
  userId: number;
  successUrl: string;
  cancelUrl: string;
  customerId?: string | null;
}): URLSearchParams {
  const fields = new URLSearchParams();
  fields.set('mode', input.product === 'subscription' ? 'subscription' : 'payment');
  fields.set('line_items[0][price]', input.priceId);
  fields.set('line_items[0][quantity]', '1');
  fields.set('success_url', input.successUrl);
  fields.set('cancel_url', input.cancelUrl);
  // Who is paying, and for what: read back when the provider says the payment went through
  fields.set('client_reference_id', String(input.userId));
  fields.set('metadata[product]', input.product);
  fields.set('metadata[user_id]', String(input.userId));
  if (input.customerId) fields.set('customer', input.customerId);
  return fields;
}

/** How old a signed message may be before it is refused (replays). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Is this message really from Stripe?
 *
 * Stripe signs each webhook: the header carries a timestamp and one or more
 * signatures, each an HMAC-SHA256 of "timestamp.body" under the webhook
 * secret. The body must be the bytes exactly as they arrived.
 */
export function verifyStripeSignature(
  rawBody: Buffer | string,
  header: unknown,
  secret: string,
  now: Date = new Date(),
  toleranceSeconds: number = SIGNATURE_TOLERANCE_SECONDS
): boolean {
  if (typeof header !== 'string' || !secret) return false;

  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.split('=');
    if (key === 't') timestamp = value ?? '';
    if (key === 'v1' && value) signatures.push(value);
  }

  const sentAt = Number(timestamp);
  if (!timestamp || !Number.isFinite(sentAt) || signatures.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - sentAt) > toleranceSeconds) return false;

  const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex'));

  return signatures.some(signature => {
    const given = Buffer.from(signature);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

/** What a webhook asks the server to do, once it has been verified. */
export type BillingAction =
  | { kind: 'subscribe'; userId: number; reference: string; customerId: string | null }
  | { kind: 'hints'; userId: number; reference: string }
  | { kind: 'unsubscribe'; customerId: string }
  | { kind: 'ignore' };

/** Read a verified Stripe event. Anything not understood is ignored, never guessed at. */
export function actionFor(event: unknown): BillingAction {
  const type = (event as { type?: unknown })?.type;
  const object = (event as { data?: { object?: Record<string, unknown> } })?.data?.object;
  if (typeof type !== 'string' || !object) return { kind: 'ignore' };

  if (type === 'checkout.session.completed') {
    // A session can complete without having been paid (some delayed methods)
    if (object.payment_status !== 'paid') return { kind: 'ignore' };

    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    const userId = Number(metadata.user_id ?? object.client_reference_id);
    const reference = typeof object.id === 'string' ? object.id : '';
    if (!Number.isInteger(userId) || userId <= 0 || !reference) return { kind: 'ignore' };

    if (metadata.product === 'subscription') {
      return { kind: 'subscribe', userId, reference, customerId: typeof object.customer === 'string' ? object.customer : null };
    }
    if (metadata.product === 'hints') return { kind: 'hints', userId, reference };
    return { kind: 'ignore' };
  }

  if (type === 'customer.subscription.deleted') {
    return typeof object.customer === 'string' ? { kind: 'unsubscribe', customerId: object.customer } : { kind: 'ignore' };
  }

  return { kind: 'ignore' };
}

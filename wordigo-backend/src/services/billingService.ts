/**
 * Billing Service: checkout, behind the payment keys.
 *
 * Payments go through Stripe's hosted checkout page: the player is sent
 * there to pay and comes back; card details never touch this server. Stripe
 * then tells the server the payment went through (a signed webhook), and
 * only that turns a plan on or adds hints.
 *
 * None of this exists until the keys are set:
 *
 *   STRIPE_SECRET_KEY            the API key
 *   STRIPE_WEBHOOK_SECRET        to check that webhooks are from Stripe
 *   STRIPE_PRICE_SUBSCRIPTION    the price id of the subscription (optional)
 *   STRIPE_PRICE_HINTS           the price id of a hint pack (optional)
 *
 * Without the first two, the endpoints answer 404 and the app shows nothing
 * to buy. A product whose price id is not set is not offered.
 */

import { env, appUrl } from '../config/features';
import { Product, BillingAction, checkoutFields, verifyStripeSignature, actionFor } from '../billing/stripe';
import { startSubscription, endSubscription, addHintPack, getBillingCustomerId } from './planService';

const STRIPE_API = 'https://api.stripe.com/v1';

function priceFor(product: Product): string {
  return env(product === 'subscription' ? 'STRIPE_PRICE_SUBSCRIPTION' : 'STRIPE_PRICE_HINTS');
}

/** Are payments set up at all? */
export function paymentsConfigured(): boolean {
  return env('STRIPE_SECRET_KEY') !== '' && env('STRIPE_WEBHOOK_SECRET') !== ''
    && (priceFor('subscription') !== '' || priceFor('hints') !== '');
}

/** The products that can be bought in this deployment. */
export function productsOnSale(): Product[] {
  if (!paymentsConfigured()) return [];
  return (['subscription', 'hints'] as Product[]).filter(product => priceFor(product) !== '');
}

/** An error whose message is safe to show, with the HTTP status to send. */
export class BillingError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'BillingError';
  }
}

/**
 * Start a checkout for a product. Returns the address of the payment page to
 * send the player to.
 */
export async function createCheckout(userId: number, product: Product): Promise<string> {
  if (!productsOnSale().includes(product)) {
    throw new BillingError(404, 'That is not for sale');
  }

  const fields = checkoutFields({
    product,
    priceId: priceFor(product),
    userId,
    successUrl: `${appUrl()}/plan?paid=${product}`,
    cancelUrl: `${appUrl()}/plan`,
    customerId: await getBillingCustomerId(userId).catch(() => null),
  });

  const response = await fetch(`${STRIPE_API}/checkout/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: fields.toString(),
  });

  const session = (await response.json().catch(() => ({}))) as { url?: string; error?: { message?: string } };
  if (!response.ok || !session.url) {
    console.error('[Billing] Checkout could not be started:', response.status, session.error?.message);
    throw new BillingError(502, 'The payment page could not be opened. Nothing has been charged.');
  }

  return session.url;
}

/** Carry out what a verified webhook asks. */
export async function applyBillingAction(action: BillingAction): Promise<string> {
  switch (action.kind) {
    case 'subscribe':
      return (await startSubscription(action.userId, action.reference, action.customerId)) ? 'subscribed' : 'already applied';
    case 'hints':
      return (await addHintPack(action.userId, action.reference)) ? 'hints added' : 'already applied';
    case 'unsubscribe':
      await endSubscription(action.customerId);
      return 'unsubscribed';
    default:
      return 'ignored';
  }
}

/**
 * Handle a webhook: check it is from Stripe, then act on it. Throws
 * BillingError(400) if the signature does not check out.
 */
export async function handleWebhook(rawBody: Buffer | string | undefined, signature: unknown): Promise<string> {
  if (!paymentsConfigured()) throw new BillingError(404, 'Payments are not set up');

  if (!rawBody || !verifyStripeSignature(rawBody, signature, env('STRIPE_WEBHOOK_SECRET'))) {
    throw new BillingError(400, 'That message is not signed by the payment provider');
  }

  let event: unknown;
  try {
    event = JSON.parse(typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8'));
  } catch {
    throw new BillingError(400, 'That message could not be read');
  }

  return applyBillingAction(actionFor(event));
}

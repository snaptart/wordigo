/**
 * Features that depend on an outside account or key.
 *
 * Each one is fully built but stays switched off - and hidden in the app -
 * until its environment variables are set. Nothing here pretends to work
 * without them. The app reads the result from GET /api/config.
 *
 *   Password reset     RESEND_API_KEY, EMAIL_FROM   (and APP_URL for the link)
 *   Google sign-in     GOOGLE_CLIENT_ID
 *   Daily reminder     VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   (and CRON_SECRET for the daily send)
 *   Payments           STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and a price id
 *                      (STRIPE_PRICE_SUBSCRIPTION and/or STRIPE_PRICE_HINTS)
 *   Sponsor line       SPONSOR_LINE   (and SPONSOR_URL to make it a link)
 *   Spare strike       REWARDED_STRIKE=on, with a sponsor line to show
 *
 * One switch is not a feature but a decision: PLAN_GATE=on makes the
 * subscription's features need a subscription. It is off by default, and
 * while it is off everything is free (see game/plans.ts).
 */

/** Trimmed value of an environment variable, or '' if it is not set. */
export function env(name: string): string {
  return (process.env[name] || '').trim();
}

/** Where the app is served from: used to build links sent by email. */
export function appUrl(): string {
  return (env('APP_URL') || env('FRONTEND_URL') || 'https://defindable.vercel.app').replace(/\/+$/, '');
}

/**
 * Email can be sent for real: a Resend API key and a from-address are set.
 */
export function emailConfigured(): boolean {
  return env('RESEND_API_KEY') !== '' && env('EMAIL_FROM') !== '';
}

/**
 * Local development only: write emails to the server log instead of sending
 * them, so the flows that need email can be exercised without an account.
 * Never active in production, and never puts the email in an API response.
 */
export function emailLoggedInDevelopment(): boolean {
  return process.env.NODE_ENV !== 'production' && env('EMAIL_DEV_LOG') === '1';
}

export interface Features {
  /** "Forgot your password?" is offered */
  passwordReset: boolean;
  /** "Continue with Google" is offered */
  googleSignIn: boolean;
  /** The daily reminder can be switched on in Settings */
  dailyReminder: boolean;
  /** There is something to buy: checkout is set up */
  payments: boolean;
  /** One line from a sponsor is shown with results */
  sponsorLine: boolean;
  /** A spare strike is offered, once a game, beside the sponsor's line */
  rewardedStrike: boolean;
}

/** The sponsor's line: plain text, with an optional link. There is no ad network and no script: just this. */
export interface Sponsor {
  text: string;
  url?: string;
}

const MAX_SPONSOR_LINE = 140;

export function getSponsor(): Sponsor | undefined {
  const text = env('SPONSOR_LINE').slice(0, MAX_SPONSOR_LINE);
  if (!text) return undefined;

  const url = env('SPONSOR_URL');
  return { text, url: /^https:\/\//.test(url) ? url : undefined };
}

/**
 * Values the browser needs to use a feature. Neither is a secret: a Google
 * client id and a push public key are both meant to be handed to browsers.
 */
export interface PublicKeys {
  googleClientId?: string;
  pushPublicKey?: string;
  /** Not a key, but public in the same way: the sponsor's line, when there is one */
  sponsor?: Sponsor;
}

export function getPublicKeys(): PublicKeys {
  return {
    googleClientId: env('GOOGLE_CLIENT_ID') || undefined,
    pushPublicKey: env('VAPID_PUBLIC_KEY') && env('VAPID_PRIVATE_KEY') ? env('VAPID_PUBLIC_KEY') : undefined,
    sponsor: getSponsor(),
  };
}

/** What is switched on in this deployment. Safe to send to the browser. */
export function getFeatures(): Features {
  return {
    passwordReset: emailConfigured() || emailLoggedInDevelopment(),
    googleSignIn: env('GOOGLE_CLIENT_ID') !== '',
    dailyReminder: env('VAPID_PUBLIC_KEY') !== '' && env('VAPID_PRIVATE_KEY') !== '',
    payments: env('STRIPE_SECRET_KEY') !== '' && env('STRIPE_WEBHOOK_SECRET') !== ''
      && (env('STRIPE_PRICE_SUBSCRIPTION') !== '' || env('STRIPE_PRICE_HINTS') !== ''),
    sponsorLine: getSponsor() !== undefined,
    rewardedStrike: env('REWARDED_STRIKE').toLowerCase() === 'on' && getSponsor() !== undefined,
  };
}

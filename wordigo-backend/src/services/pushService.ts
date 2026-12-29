/**
 * Push Service: the opt-in daily reminder.
 *
 * A browser that asks for the reminder registers its push address here. Once
 * a day (a scheduled call to POST /api/push/send-daily) each address is sent
 * an empty push; the app's service worker turns that into the same notice
 * for everyone ("today's challenge is ready"). Nothing about the player
 * travels with it, and an empty push needs no message encryption: the server
 * only has to prove who it is to the push service, with a signed token
 * (VAPID, RFC 8292).
 *
 * Switched off, and hidden in the app, until VAPID_PUBLIC_KEY and
 * VAPID_PRIVATE_KEY are set (`npm run push:keys` makes a pair).
 */

import crypto from 'crypto';
import prisma from '../utils/prisma';
import { env, appUrl } from '../config/features';

export interface VapidKeys {
  /** The public key: 65 bytes, base64url. Sent to browsers. */
  publicKey: string;
  /** The private key: 32 bytes, base64url. Never leaves the server. */
  privateKey: string;
}

export function vapidKeys(): VapidKeys | null {
  const publicKey = env('VAPID_PUBLIC_KEY');
  const privateKey = env('VAPID_PRIVATE_KEY');
  return publicKey && privateKey ? { publicKey, privateKey } : null;
}

export function pushConfigured(): boolean {
  return vapidKeys() !== null;
}

const base64url = (data: Buffer | string): string => Buffer.from(data).toString('base64url');

/** Make a new VAPID key pair (for `npm run push:keys`). */
export function generateVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const publicJwk = publicKey.export({ format: 'jwk' });

  // The public key in the form browsers want: 0x04, then X, then Y
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(publicJwk.x!, 'base64url'), Buffer.from(publicJwk.y!, 'base64url')]);
  return { publicKey: base64url(raw), privateKey: jwk.d! };
}

/** How long a token is good for. Push services accept up to 24 hours. */
const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;

/**
 * The Authorization header that proves to a push service who is sending:
 * a token signed with the private key, naming the service it is for.
 */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now: Date = new Date()): string {
  const header = base64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = base64url(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + TOKEN_LIFETIME_SECONDS,
    sub: subject,
  }));

  const raw = Buffer.from(keys.publicKey, 'base64url');
  const privateKey = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: base64url(raw.subarray(1, 33)),
      y: base64url(raw.subarray(33, 65)),
    },
    format: 'jwk',
  });

  const signature = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${payload}.${base64url(signature)}, k=${keys.publicKey}`;
}

/** The push services browsers use. The server only ever posts to these. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
  /\.push\.apple\.com$/,
];

/** Is this a push address one of the known push services would hand out? */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && PUSH_HOSTS.some(host => host.test(url.hostname));
  } catch {
    return false;
  }
}

/** Remember a browser that asked for the reminder. */
export async function subscribe(endpoint: string, userId?: number): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO push_subscriptions (endpoint, user_id) VALUES ($1, $2)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
    endpoint, userId ?? null
  );
}

/** Forget a browser. */
export async function unsubscribe(endpoint: string): Promise<void> {
  await prisma.$executeRawUnsafe(`DELETE FROM push_subscriptions WHERE endpoint = $1`, endpoint);
}

export interface SendReport {
  sent: number;
  /** Addresses the push service says are gone; they have been forgotten */
  expired: number;
  failed: number;
}

/**
 * Send the reminder to every browser that asked for it. `send` is the
 * network call, replaceable in tests.
 */
export async function sendReminders(
  send: (endpoint: string, headers: Record<string, string>) => Promise<number> = postEmptyPush
): Promise<SendReport> {
  const keys = vapidKeys();
  if (!keys) throw new Error('Push is not set up');

  const subject = env('VAPID_SUBJECT') || appUrl();
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number; endpoint: string }>>(
    `SELECT id, endpoint FROM push_subscriptions ORDER BY id`
  );

  const report: SendReport = { sent: 0, expired: 0, failed: 0 };

  for (const row of rows) {
    if (!isPushEndpoint(row.endpoint)) {
      report.failed++;
      continue;
    }

    try {
      const status = await send(row.endpoint, {
        Authorization: vapidAuthorization(row.endpoint, keys, subject),
        TTL: String(TOKEN_LIFETIME_SECONDS),
        Urgency: 'normal',
        'Content-Length': '0',
      });

      if (status === 404 || status === 410) {
        // The browser unsubscribed, or the app was removed
        await prisma.$executeRawUnsafe(`DELETE FROM push_subscriptions WHERE id = $1`, row.id);
        report.expired++;
      } else if (status >= 200 && status < 300) {
        await prisma.$executeRawUnsafe(`UPDATE push_subscriptions SET last_sent_at = now() WHERE id = $1`, row.id);
        report.sent++;
      } else {
        report.failed++;
      }
    } catch {
      report.failed++;
    }
  }

  return report;
}

async function postEmptyPush(endpoint: string, headers: Record<string, string>): Promise<number> {
  const response = await fetch(endpoint, { method: 'POST', headers });
  return response.status;
}

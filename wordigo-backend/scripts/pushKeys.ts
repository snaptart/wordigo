/**
 * Makes a key pair for the daily reminder (web push).
 *
 *   npm run push:keys
 *
 * Prints two lines to paste into the server's environment (Vercel, or .env):
 * VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. The public key is given to
 * browsers; the private key stays on the server. Nothing is saved anywhere
 * by this script. Make the pair once: changing it later silently cancels
 * every reminder already switched on.
 */

import { generateVapidKeys } from '../src/services/pushService';

const keys = generateVapidKeys();

console.log('Add these to the server environment:\n');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('\nAlso set CRON_SECRET to a long random string, and schedule a daily');
console.log('POST to /api/push/send-daily with the header "Authorization: Bearer <CRON_SECRET>".');

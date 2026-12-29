/**
 * Sends email through Resend (https://resend.com) using its HTTP API.
 *
 * Needs RESEND_API_KEY and EMAIL_FROM (an address on a domain verified with
 * Resend, e.g. "de·find·able <hello@example.com>"). Without them nothing is
 * sent and sendEmail throws; callers check config/features first and keep
 * their feature hidden.
 */

import { env, emailConfigured, emailLoggedInDevelopment } from '../config/features';

export interface Email {
  to: string;
  subject: string;
  /** Plain-text body */
  text: string;
  /** HTML body (optional; the text is always sent too) */
  html?: string;
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export async function sendEmail(email: Email): Promise<void> {
  if (emailConfigured()) {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env('RESEND_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env('EMAIL_FROM'),
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
      }),
    });

    if (!response.ok) {
      // The provider's message can name the recipient; keep it out of the error text
      throw new Error(`Email could not be sent (status ${response.status})`);
    }
    return;
  }

  if (emailLoggedInDevelopment()) {
    console.log(`\n[Email not sent: development log]\nTo: ${email.to}\nSubject: ${email.subject}\n\n${email.text}\n`);
    return;
  }

  throw new Error('Email is not configured');
}

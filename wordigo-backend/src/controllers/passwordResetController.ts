/**
 * Password reset endpoints. See services/passwordResetService.ts for the rules.
 */

import { Request, Response } from 'express';
import { requestPasswordReset, resetPassword, PasswordResetError } from '../services/passwordResetService';
import { getFeatures, getPublicKeys } from '../config/features';

const NOT_AVAILABLE = 'Password reset is not available yet.';

/**
 * POST /api/auth/forgot-password  { email }
 * Emails a reset link if the address has an account. The reply is the same
 * whether it does or not, and never contains the link.
 */
export async function forgotPassword(req: Request, res: Response) {
  if (!getFeatures().passwordReset) {
    return res.status(503).json({ success: false, error: NOT_AVAILABLE });
  }

  const email = typeof req.body?.email === 'string' ? req.body.email : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 255) {
    return res.status(400).json({ success: false, error: 'Enter the email address of your account.' });
  }

  try {
    await requestPasswordReset(email);
  } catch (error) {
    // Still the same reply: a failure here must not reveal anything either
    console.error('Forgot password error:', error instanceof Error ? error.message : error);
  }

  return res.json({
    success: true,
    data: { message: 'If that address has an account, a link to reset the password is on its way.' },
  });
}

/**
 * POST /api/auth/reset-password  { token, newPassword }
 * Sets a new password using the token from an emailed link.
 */
export async function resetPasswordWithToken(req: Request, res: Response) {
  if (!getFeatures().passwordReset) {
    return res.status(503).json({ success: false, error: NOT_AVAILABLE });
  }

  try {
    await resetPassword(req.body?.token, req.body?.newPassword);
    return res.json({ success: true, data: { message: 'Your password has been changed. You can log in with it now.' } });
  } catch (error) {
    if (error instanceof PasswordResetError) {
      return res.status(400).json({ success: false, error: error.message });
    }

    console.error('Reset password error:', error instanceof Error ? error.message : error);
    return res.status(500).json({ success: false, error: "Couldn't change the password. Try again." });
  }
}

/**
 * GET /api/config
 * Which optional features this deployment has switched on.
 */
export function getConfig(_req: Request, res: Response) {
  // The keys are public ones: what a browser needs in order to use a feature that is on
  res.json({ success: true, data: { features: getFeatures(), keys: getPublicKeys() } });
}

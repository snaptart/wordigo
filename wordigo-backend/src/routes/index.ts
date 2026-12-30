/**
 * API Routes
 */

import { Router } from 'express';
import * as gameController from '../controllers/gameController';
import * as userPreferencesController from '../controllers/userPreferencesController';
import * as categoryController from '../controllers/categoryController';
import * as authController from '../controllers/authController';
import * as wordLookupController from '../controllers/wordLookupController';
import * as passwordResetController from '../controllers/passwordResetController';
import * as dailyController from '../controllers/dailyController';
import * as playerController from '../controllers/playerController';
import * as engagementController from '../controllers/engagementController';
import * as commerceController from '../controllers/commerceController';
import { requireAuth, optionalAuth } from '../middleware/auth';
import { adminRouter } from '../admin';

const router = Router();

// Authentication routes (public)
router.post('/auth/register', authController.register);
router.post('/auth/login', authController.login);
router.post('/auth/refresh', authController.refresh);
router.post('/auth/logout', authController.logout);
router.post('/auth/forgot-password', passwordResetController.forgotPassword);
router.post('/auth/reset-password', passwordResetController.resetPasswordWithToken);
// Sign in with Google. Answers 404 until GOOGLE_CLIENT_ID is set.
router.post('/auth/google', engagementController.google);

// Which optional features (ones that need an outside key) are switched on
router.get('/config', passwordResetController.getConfig);

// Authentication routes (protected)
router.get('/auth/me', requireAuth, authController.getCurrentUser);
router.put('/auth/update-profile', requireAuth, authController.updateProfile);
router.put('/auth/change-password', requireAuth, authController.changePassword);

// Word routes
router.get('/word-lookup/:word', optionalAuth, wordLookupController.getWordLookup);

// History and stats: always the logged-in user's own
router.get('/history', requireAuth, gameController.getHistory);
router.get('/history/detailed', requireAuth, gameController.getDetailedHistory);
router.get('/stats/summary', requireAuth, gameController.getStats);

// Game routes: guests can play, so auth is optional. A game belongs to the
// account (or, for guests, the browser session) that started it.
router.get('/game/presets', gameController.getPresets);
router.post('/game/start', optionalAuth, gameController.start);
router.get('/game/current', optionalAuth, gameController.current);
router.post('/game/submit-word', optionalAuth, gameController.submitWord);
router.post('/game/winnow', optionalAuth, gameController.winnow);
router.post('/game/divulge', optionalAuth, gameController.divulge);
router.post('/game/complete', optionalAuth, gameController.complete);
router.post('/game/fetch-next-batch', optionalAuth, gameController.getNextBatch);
// A risk word (a harder word for triple points): take it, or pass
router.post('/game/risk', optionalAuth, gameController.risk);
// The sponsor slot's spare strike (404 unless the slot is on), and spending a bought hint credit
router.post('/game/extra-strike', optionalAuth, gameController.extraStrike);
router.post('/game/hint-credit', requireAuth, gameController.extraStrike);

// The daily challenge: where the caller stands with today's, and a day's
// leaderboard. The game itself is played through the game routes (mode 'daily').
router.get('/daily', optionalAuth, dailyController.status);
router.get('/daily/leaderboard', optionalAuth, dailyController.leaderboard);

// What a player has built up. The lexicon is an account's own; a guest's is on their device.
router.get('/lexicon', requireAuth, playerController.lexicon);
router.post('/vocabulary/estimate', optionalAuth, playerController.vocabulary);
router.get('/placement', optionalAuth, playerController.placementStatus);
router.get('/ranks', playerController.ranks);
// Packs and themed runs: games with a word list of their own, started with mode 'pack'
router.get('/packs', optionalAuth, playerController.packs);

// The plan, and checkout. Checkout and its webhook answer 404 until the payment keys are set.
router.get('/plan', requireAuth, commerceController.plan);
router.post('/billing/checkout', requireAuth, commerceController.checkout);
router.post('/billing/webhook', commerceController.webhook);

// Classes: a teacher makes one, players join by its code, the teacher sees how it is getting on
router.get('/classes', requireAuth, commerceController.classes);
router.post('/classes', requireAuth, commerceController.classCreate);
router.post('/classes/join', requireAuth, commerceController.classJoin);
router.get('/classes/:id', requireAuth, commerceController.classProgress);
router.delete('/classes/:id', requireAuth, commerceController.classRemove);
router.delete('/classes/:id/membership', requireAuth, commerceController.classRemove);

// Personal bests and the streak calendar (an account's own), and the weekly and all-time leaderboards
router.get('/progress', requireAuth, engagementController.progress);
router.get('/leaderboards', optionalAuth, engagementController.leaderboards);

// The daily reminder: a browser opts in or out; a scheduled job sends it. 404 until the push keys are set.
router.post('/push/subscribe', optionalAuth, engagementController.pushSubscribe);
router.delete('/push/subscribe', optionalAuth, engagementController.pushSubscribe);
router.post('/push/send-daily', engagementController.pushSendDaily);

// Usage counts: what happened, never who did it
router.post('/events', engagementController.event);

// User preferences routes
router.get('/preferences/categories', userPreferencesController.getCategories);
router.get('/preferences/:userId', requireAuth, userPreferencesController.getPreferences);
router.put('/preferences/:userId', requireAuth, userPreferencesController.updatePreferences);

// Category routes (two-tier system)
router.get('/categories', categoryController.getCategories); // ?mode=simple|advanced&counts=true
router.get('/categories/groups', categoryController.getCategoryGroups); // Simple mode groups
router.get('/categories/groups/:groupKey', categoryController.getCategoryGroup); // Specific group details
router.get('/categories/lexdomains', categoryController.getLexdomains); // Advanced mode lexdomains
router.post('/categories/expand', categoryController.expandGroupKeys); // Expand group keys to lexdomains

// The admin section. Every endpoint under it is behind one check (admin/router.ts); to anyone
// who is not an admin it answers as an address that does not exist.
router.use('/admin', adminRouter);

export default router;

/**
 * Admin endpoints: who the admin is, and the record of changes.
 */

import { adminRead } from '../router';
import { ADMIN_LEVELS } from '../levels';
import { latestChanges } from '../../services/adminService';

adminRead('/session', 'viewer', 'Who is signed in to the admin, at what level, and the levels in order', async req => ({
  username: req.admin.username,
  level: req.admin.level,
  // Lowest first. The app has no list of its own: it compares against this one.
  levels: ADMIN_LEVELS,
}));

adminRead('/changes', 'viewer', 'The latest changes made through the admin, newest first', async req => ({
  changes: await latestChanges(Number(req.query.limit) || 20),
}));

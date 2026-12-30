/**
 * Admin endpoint: usage, day by day.
 */

import { adminRead } from '../router';
import { getUsage } from '../../services/adminUsageService';

adminRead('/usage', 'viewer', 'What players did, by day (UTC), for the last 14, 30 or 90 days: ?days=', req => getUsage(req.query.days));

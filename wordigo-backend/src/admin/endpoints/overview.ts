/**
 * Admin endpoint: the overview.
 */

import { adminRead } from '../router';
import { getOverview } from '../../services/adminOverviewService';

adminRead('/overview', 'viewer', 'What state the game is in: the database, the question bank, the switches and the totals', () => getOverview());

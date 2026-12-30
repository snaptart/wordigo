/**
 * The admin section's API: the router, with every endpoint registered on it.
 *
 * Each file in endpoints/ registers its own as it is loaded. A new file must
 * be added to the list below.
 */

import './endpoints/session';
import './endpoints/overview';
import './endpoints/usage';
import './endpoints/words';

export { adminRouter, adminEndpoints, adminRoutesInExpress } from './router';

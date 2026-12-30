/**
 * The admin router: every admin endpoint, behind one check.
 *
 * Everything under /api/admin/ is registered here, with `adminRead` or
 * `adminWrite`, and in no other way: the Express router itself is not handed
 * out, so an endpoint cannot be added around the check.
 *
 * The check has two parts.
 *
 *   Who is asking (the gate, applied to the whole router). The caller's
 *   level is read from the database on every request (services/adminService).
 *   Anyone without one - a guest, an ordinary account, an admin whose level
 *   was taken away a moment ago, anyone at all before the migration has been
 *   run - is passed straight through to the server's ordinary "Route not
 *   found", exactly as if there were nothing here.
 *
 *   What the endpoint needs. Each endpoint names a level (admin/levels.ts).
 *   An admin below it gets 403: they know the admin exists, so there is
 *   nothing to hide from them. An endpoint that names no level, or one that
 *   is not a level, is refused to everyone.
 *
 * A write is handed a `record` function and must call it: the change goes
 * into admin_changes with who made it. A write that finishes without
 * recording anything is reported as a failure, so it cannot go unnoticed.
 *
 * Adding an endpoint: see "Adding an admin page" in the README.
 */

import { Router, Request, Response, NextFunction } from 'express';
import { verifyAccessToken, readExpiredAccessToken } from '../utils/jwt';
import { AdminLevel, allows, cleanLevel } from './levels';
import { AdminChange, getAdminLevel, recordChange } from '../services/adminService';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** An admin endpoint, as the checks and the README list them. */
export interface AdminEndpoint {
  method: Method;
  /** Under /api/admin, as Express spells it: "/words/:senseId" */
  path: string;
  /** The lowest level that may use it */
  level: AdminLevel;
  /** Whether it changes anything. Every write is recorded. */
  write: boolean;
  /** What it is for, in a line */
  about: string;
}

/** The admin making a request. Set by the gate. */
export interface Admin {
  userId: number;
  username: string;
  level: AdminLevel;
}

export type AdminRequest = Request & { admin: Admin };

/** Something the admin asked for that cannot be done: answered with its status and message. */
export class AdminError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'AdminError';
  }
}

/** Records a change. A write that turns out to change nothing says so with `record.nothingChanged()`. */
export interface Recorder {
  (change: AdminChange): Promise<void>;
  nothingChanged(): void;
}

type ReadHandler = (req: AdminRequest) => Promise<unknown>;
type WriteHandler = (req: AdminRequest, record: Recorder) => Promise<unknown>;

const router = Router();
const endpoints: AdminEndpoint[] = [];

/**
 * The gate. Not an admin: on to the server's own 404, as for any address
 * that does not exist.
 */
async function gate(req: Request, res: Response, next: NextFunction) {
  const notHere = () => next('router');

  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) return notHere();
    const token = header.substring(7);

    let payload;
    let expired = false;
    try {
      payload = verifyAccessToken(token);
    } catch {
      // A token that was real but has run out: the browser needs telling, so
      // that it can get a new one. Only an admin is told; to everyone else
      // there is still nothing here.
      payload = readExpiredAccessToken(token);
      if (!payload) return notHere();
      expired = true;
    }

    const level = await getAdminLevel(payload.userId);
    if (!level) return notHere();

    if (expired) {
      return res.status(401).json({ success: false, error: 'Invalid or expired access token' });
    }

    (req as AdminRequest).admin = { userId: payload.userId, username: payload.username, level };
    next();
  } catch {
    notHere();
  }
}

router.use(gate);

function register(endpoint: AdminEndpoint, handler: WriteHandler) {
  endpoints.push(endpoint);

  const route = async (req: Request, res: Response) => {
    const admin = (req as AdminRequest).admin;

    if (!allows(admin?.level, endpoint.level)) {
      return res.status(403).json({
        success: false,
        error: cleanLevel(endpoint.level)
          ? `That needs the ${endpoint.level} level.`
          : 'This endpoint names no level, so it is closed to everyone.',
      });
    }

    try {
      let accountedFor = false;
      const record = (async (change: AdminChange) => {
        await recordChange(admin.userId, change);
        accountedFor = true;
      }) as Recorder;
      record.nothingChanged = () => { accountedFor = true; };

      const data = await handler(req as AdminRequest, record);

      if (endpoint.write && !accountedFor) {
        throw new Error(`${endpoint.method} ${endpoint.path} finished without recording what it changed`);
      }

      res.json({ success: true, data });
    } catch (error) {
      if (error instanceof AdminError) {
        return res.status(error.status).json({ success: false, error: error.message });
      }
      console.error(`Admin ${endpoint.method} ${endpoint.path}:`, error);
      res.status(500).json({ success: false, error: 'That did not work. The server log has the reason.' });
    }
  };

  const methods = { GET: 'get', POST: 'post', PUT: 'put', DELETE: 'delete' } as const;
  router[methods[endpoint.method]](endpoint.path, route);
}

/** An endpoint that only reads. */
export function adminRead(path: string, level: AdminLevel, about: string, handler: ReadHandler) {
  register({ method: 'GET', path, level, write: false, about }, req => handler(req));
}

/** An endpoint that changes something. Its handler must call `record`. */
export function adminWrite(method: Exclude<Method, 'GET'>, path: string, level: AdminLevel, about: string, handler: WriteHandler) {
  register({ method, path, level, write: true, about }, handler);
}

/** Every admin endpoint registered, in order. */
export function adminEndpoints(): AdminEndpoint[] {
  return endpoints.map(endpoint => ({ ...endpoint }));
}

/**
 * The routes Express itself holds for the admin, as "GET /path". The checks
 * compare this with adminEndpoints(), so a route put on the router some other
 * way (and so with no level) is caught.
 */
export function adminRoutesInExpress(): string[] {
  const found: string[] = [];
  for (const layer of (router as unknown as { stack: any[] }).stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      found.push(`${method.toUpperCase()} ${layer.route.path}`);
    }
  }
  return found;
}

export { router as adminRouter };

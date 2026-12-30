/**
 * Rule checks for the admin section: who gets in, at what level, and that
 * nothing personal comes out.
 *
 *   npm run check:admin -- localtest1 localtest2 localtest3 localtest4
 *   npm run check:admin -- localtest1 localtest2 localtest3 localtest4 http://localhost:3000/api
 *
 * Needs four test accounts, each `testuser` or a name starting `claudetest`
 * or `localtest`. For the length of the run the first is made an owner, the
 * second an editor, the third a viewer and the fourth is left an ordinary
 * account; their levels are put back as they were at the end.
 *
 * The list of endpoints is not kept here. It is read from the admin router
 * (src/admin), so an endpoint added later is checked without anyone adding
 * it to this file.
 *
 * The script and the API must use the same database and the same JWT_SECRET
 * (it makes its own tokens, to test ones that have run out). It changes
 * admin levels and, in the word checks, switches questions off and on, so it
 * refuses to run against a database that is not on this machine.
 */

import { prisma, section, check, note, run } from './support';
import { adminEndpoints, adminRoutesInExpress } from '../../src/admin';
import { ADMIN_LEVELS, AdminLevel, cleanLevel } from '../../src/admin/levels';
import { generateAccessToken } from '../../src/utils/jwt';
import { countChanges } from '../../src/services/adminService';

const args = process.argv.slice(2);
const base = args.find(arg => arg.startsWith('http')) || 'http://localhost:3000/api';
const names = args.filter(arg => !arg.startsWith('http') && !arg.startsWith('--'));

const isTestAccount = (name: string | undefined) => !!name && /^(testuser$|claudetest|localtest)/.test(name);

interface Reply {
  status: number;
  json: any;
  text: string;
}

async function call(method: string, path: string, token?: string, body?: unknown): Promise<Reply> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: any = {};
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text };
}

/** An endpoint's address with something in place of each parameter. */
const addressOf = (path: string) => `/admin${path.replace(/:[A-Za-z]+/g, '1')}`;

/** "a viewer", "an editor" */
const a = (level: string) => `${/^[aeiou]/.test(level) ? 'an' : 'a'} ${level}`;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PASSWORD_HASH = /\$2[aby]\$\d{2}\$/;
const SESSION_ID = /session_[0-9a-f]{8}-/;

run(async () => {
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl)) {
    console.log('DATABASE_URL is not a database on this machine; not running. Point it at a local copy.');
    process.exit(3);
  }

  if (names.length !== 4 || new Set(names).size !== 4 || !names.every(isTestAccount)) {
    console.log('Give four different test accounts: npm run check:admin -- localtest1 localtest2 localtest3 localtest4');
    process.exit(3);
  }

  const accounts = await Promise.all(names.map(username => prisma.users.findUnique({ where: { username } })));
  if (accounts.some(account => !account)) {
    console.log('One of those accounts does not exist; not running.');
    process.exit(3);
  }
  const [owner, editor, viewer, ordinary] = accounts.map(account => account!);

  const levelOf = async (id: number): Promise<string | null> =>
    (await prisma.$queryRawUnsafe<Array<{ admin_level: string | null }>>(`SELECT admin_level FROM users WHERE id = $1`, id))[0]?.admin_level ?? null;
  const setLevel = (id: number, level: string | null) =>
    prisma.$executeRawUnsafe(`UPDATE users SET admin_level = $2 WHERE id = $1`, id, level);

  const original = new Map<number, string | null>();
  for (const account of [owner, editor, viewer, ordinary]) original.set(account.id, await levelOf(account.id));

  const tokenFor = (account: { id: number; email: string; username: string }, lifetime?: string) =>
    generateAccessToken(account.id, account.email, account.username, lifetime);

  try {
    await setLevel(owner.id, 'owner');
    await setLevel(editor.id, 'editor');
    await setLevel(viewer.id, 'viewer');
    await setLevel(ordinary.id, null);

    const tokens = { owner: tokenFor(owner), editor: tokenFor(editor), viewer: tokenFor(viewer), ordinary: tokenFor(ordinary) };
    const tokenAt: Record<AdminLevel, string> = { viewer: tokens.viewer, editor: tokens.editor, owner: tokens.owner };

    const endpoints = adminEndpoints();
    const unknown = await call('GET', '/no-such-address');
    const looksUnknown = (reply: Reply) => reply.status === 404 && reply.text === unknown.text;

    // ------------------------------------------------------------ the list itself

    section('The endpoints, as the admin router has them');
    note(`${endpoints.length} endpoint(s): ${endpoints.map(e => `${e.method} ${e.path} [${e.level}${e.write ? ', write' : ''}]`).join('; ')}`);
    check('there is at least one', endpoints.length > 0);

    const registered = endpoints.map(e => `${e.method} ${e.path}`).sort();
    const inExpress = adminRoutesInExpress().sort();
    check('every route Express holds for the admin was registered with a level, and none besides',
      JSON.stringify(registered) === JSON.stringify(inExpress), { registered, inExpress });
    check('every endpoint names one of the three levels',
      endpoints.every(e => cleanLevel(e.level) !== null), endpoints.filter(e => cleanLevel(e.level) === null));
    check('every endpoint that is not a GET is marked as a write, and no GET is',
      endpoints.every(e => (e.method === 'GET') === !e.write), endpoints.filter(e => (e.method === 'GET') === e.write));
    check('the server answers an unknown address with 404', unknown.status === 404, unknown);

    // ------------------------------------------------------------ hidden from everyone who is not an admin

    section('To anyone who is not an admin, the admin is not there');
    const outsiders: Array<[string, string | undefined]> = [
      ['a guest', undefined],
      ['an ordinary account', tokens.ordinary],
      ['a made-up token', 'not.a.token'],
      ['an ordinary account whose token has run out', tokenFor(ordinary, '-10s')],
    ];
    for (const [who, token] of outsiders) {
      const seen: string[] = [];
      for (const endpoint of endpoints) {
        const reply = await call(endpoint.method, addressOf(endpoint.path), token, {});
        if (!looksUnknown(reply)) seen.push(`${endpoint.method} ${endpoint.path} -> ${reply.status} ${reply.text.slice(0, 80)}`);
      }
      check(`${who} gets the same 404 as for an unknown address, from every endpoint`, seen.length === 0, seen);
    }
    const adminRoot = await call('GET', '/admin');
    check('so does the bare /admin address', looksUnknown(adminRoot), adminRoot);

    const me = await call('GET', '/auth/me', tokens.ordinary);
    check('an ordinary account\'s own details say nothing of admin levels', me.status === 200 && !('adminLevel' in (me.json.data ?? {})), me.json.data);

    // ------------------------------------------------------------ the levels

    section('Each level may do what it should, and no more');
    for (const level of ADMIN_LEVELS) {
      const who = await call('GET', '/auth/me', tokenAt[level]);
      check(`the ${level}'s own details give the level`, who.json.data?.adminLevel === level, who.json.data);
    }

    const session = await call('GET', '/admin/session', tokens.viewer);
    check('the admin is told the levels in order, lowest first',
      session.status === 200 && JSON.stringify(session.json.data?.levels) === JSON.stringify(ADMIN_LEVELS), session.json);

    for (const endpoint of endpoints) {
      const address = addressOf(endpoint.path);
      const hasParameter = endpoint.path.includes(':');

      for (const level of ADMIN_LEVELS) {
        const allowed = ADMIN_LEVELS.indexOf(level) >= ADMIN_LEVELS.indexOf(endpoint.level);
        const reply = await call(endpoint.method, address, tokenAt[level], {});

        if (!allowed) {
          check(`${endpoint.method} ${endpoint.path}: ${a(level)} is refused with 403 (it needs ${endpoint.level})`, reply.status === 403, reply);
        } else if (endpoint.write || hasParameter) {
          // Sent with nothing in it, or for a thing that may not exist: turned down for that, not for who is asking
          check(`${endpoint.method} ${endpoint.path}: ${a(level)} is not refused for their level`,
            reply.status !== 403 && reply.status !== 401 && !looksUnknown(reply), reply);
        } else {
          check(`${endpoint.method} ${endpoint.path}: ${a(level)} gets it`, reply.status === 200 && reply.json.success === true, reply);
        }
      }
    }

    const writes = endpoints.filter(e => e.write);
    check('a write needs at least the editor level', writes.every(e => e.level !== 'viewer'), writes.filter(e => e.level === 'viewer'));

    // ------------------------------------------------------------ taking a level away

    section('A level that is removed or lowered stops working at once, on the same token');
    const probe = '/admin/session';
    const held = tokenFor(viewer);
    let reply = await call('GET', probe, held);
    check('a viewer\'s token gets in', reply.status === 200, reply);

    await setLevel(viewer.id, null);
    reply = await call('GET', probe, held);
    check('with the level removed, the same token gets the 404 of an unknown address', looksUnknown(reply), reply);
    const meAfter = await call('GET', '/auth/me', held);
    check('and the account\'s own details no longer give a level', meAfter.status === 200 && !('adminLevel' in (meAfter.json.data ?? {})), meAfter.json.data);

    for (const notALevel of ['admin', 'Owner', 'superuser', '']) {
      await setLevel(viewer.id, notALevel);
      reply = await call('GET', probe, held);
      check(`a level of "${notALevel}" is no level: 404`, looksUnknown(reply), reply);
    }
    await setLevel(viewer.id, 'viewer');
    reply = await call('GET', probe, held);
    check('with the level given back, the token gets in again', reply.status === 200, reply);

    const firstWrite = writes[0];
    if (firstWrite) {
      const editorToken = tokenFor(editor);
      await setLevel(editor.id, 'viewer');
      reply = await call(firstWrite.method, addressOf(firstWrite.path), editorToken, {});
      check(`an editor lowered to viewer is refused a write on a token issued before (${firstWrite.method} ${firstWrite.path})`, reply.status === 403, reply);
      await setLevel(editor.id, 'editor');
    } else {
      note('there is no write endpoint yet, so lowering an editor has nothing to be tested against');
    }

    const stale = await call('GET', probe, tokenFor(owner, '-10s'));
    check('an admin whose token has run out is told so (401), so the browser can get a new one', stale.status === 401, stale);

    // ------------------------------------------------------------ nothing personal

    section('Nothing personal comes out of the admin');
    const personal: string[] = [];
    let looked = 0;
    for (const endpoint of endpoints.filter(e => e.method === 'GET' && !e.path.includes(':'))) {
      const out = await call('GET', addressOf(endpoint.path), tokens.owner);
      looked++;
      for (const [what, pattern] of [['an email address', EMAIL], ['a password hash', PASSWORD_HASH], ['a session id', SESSION_ID]] as Array<[string, RegExp]>) {
        const found = out.text.match(pattern);
        if (found) personal.push(`${endpoint.path}: ${what} (${found[0].slice(0, 6)}...)`);
      }
      for (const account of [owner, editor, viewer, ordinary]) {
        if (out.text.includes(account.email)) personal.push(`${endpoint.path}: the email of ${account.username}`);
      }
    }
    check(`no email address, password hash or session id in any of the ${looked} pages of figures an owner can read`, personal.length === 0, personal);

    // ------------------------------------------------------------ the record of changes

    section('The record of changes');
    const changesBefore = await countChanges();
    const changes = await call('GET', '/admin/changes', tokens.viewer);
    check('the latest changes can be read', changes.status === 200 && Array.isArray(changes.json.data?.changes), changes.json);
    check('reading is not recorded', (await countChanges()) === changesBefore);
    if (writes.length === 0) {
      note('there is no write endpoint yet; each one added is checked against the record where it is exercised');
    }
  } finally {
    for (const [id, level] of original) await setLevel(id, level);
  }
});

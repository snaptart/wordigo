# de·find·able: API

The Express API. See the [README at the top of the repository](../README.md) for how the project is built, how to run it, the migrations and the checks.

```bash
npm install
cp .env.example .env                        # set DATABASE_URL and JWT_SECRET
npx prisma generate
npx ts-node --transpile-only src/index.ts   # http://localhost:3000
```

Every endpoint is listed in `src/routes/index.ts`. In production the same routes run as a Vercel serverless function through `../api/index.ts`, so a dependency added here must also be added to the `package.json` at the top of the repository.

## The admin section

Everything under `/api/admin/` is for admins only. An account is an admin when its `users.admin_level` is `viewer`, `editor` or `owner`; each level includes the one before it (`src/admin/levels.ts`). Nothing in the app sets a level. The owner sets one with SQL:

```sql
UPDATE users SET admin_level = 'owner' WHERE username = '<your username>';
```

To take it away again, set it to `NULL`. The level is read from the database on every request, so the change takes effect at once.

All admin endpoints are on one router (`src/admin/router.ts`) with one check applied to it. Anyone who is not an admin gets the server's ordinary "Route not found" from every one of them, as if there were nothing there. An admin whose level is too low for an endpoint gets 403. Every change made through the admin is written to the `admin_changes` table with who made it and the value before and after. No admin endpoint returns an email address, a password hash, a token or a session id.

The column and the table come from `migrations/add_admin.sql`. Until it has been run, nobody is an admin and the game is unaffected.

### Adding an admin page

A page needs three things, and a fourth if it changes anything.

1. **An endpoint**, in a file under `src/admin/endpoints/`, naming the lowest level that may use it. If the file is new, add it to the list in `src/admin/index.ts`.

   ```ts
   import { adminRead } from '../router';

   adminRead('/things', 'viewer', 'What the endpoint is for, in a line', async req => {
     return { things: await listThings() };
   });
   ```

   The check for who is asking is already done by the time the handler runs, and the reply is wrapped as `{ success, data }` for you. Throw `new AdminError(400, 'why not')` to turn a request down.

2. **A page**, in `wordigo-web/src/admin/`, built from the shared pieces: `useAdminData` to load, and `Load`, `Section`, `Figures`, `AdminTable` and `Bar` to show (`admin.ts` and `ui.tsx`). Its requests go through `adminGet` in `adminApi.ts`.

3. **One entry in the list of pages**, `wordigo-web/src/admin/pages.ts`, naming the level the page needs. The admin's navigation and its routes are both made from that list.

4. **For a write**, use `adminWrite`, and call the `record` function its handler is given. A write that finishes without recording anything is reported as a failure.

   ```ts
   import { adminWrite, AdminError } from '../router';

   adminWrite('POST', '/things/:id', 'editor', 'Change a thing', async (req, record) => {
     const before = await getThing(req.params.id);
     if (!before) throw new AdminError(404, 'There is no such thing.');
     const after = await changeThing(req.params.id, req.body);
     await record({ action: 'thing.change', target: `thing ${req.params.id}`, before, after });
     return after;
   });
   ```

   In the page, show the control only to those who can use it: `useAdmin().can('editor')`. That is for tidiness; the server is what refuses.

`npm run check:admin` reads the list of endpoints from the router, so a new endpoint is checked without being added to the check: that it is hidden from everyone who is not an admin, that each level gets what it should and no more, and that nothing personal comes out of it.

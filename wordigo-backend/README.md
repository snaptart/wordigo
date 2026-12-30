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

The column and the tables come from `migrations/add_admin.sql` and `migrations/add_word_decisions.sql`. Until they have been run, nobody is an admin and the game is unaffected.

| Level | May |
|---|---|
| `viewer` | Open every admin page and read it |
| `editor` | The same, and decide words |
| `owner` | The same; nothing more yet (it is for accounts, plans and admin levels, when those pages exist) |

The pages:

- **overview** (`/admin`): the database's size against its limit, the question bank, whether the database is behind the code, what is switched on, the totals, the words waiting on a decision, and the latest changes.
- **usage** (`/admin/usage`): what players did, by UTC day, for the last 14, 30 or 90 days.
- **word review** (`/admin/words`): the words waiting on a decision. An editor decides each: keep, retire this meaning, or retire the word.
- **word inspector** (`/admin/lookup`): what the game does with any word, and a way to retire one that was never put up for review.

### Retiring a word

A word is retired in one of two places, and the game asks both through the same question, `isRetired` in `src/questionBank/retiredWords.ts`:

- **The built-in list**, in that file. In version control; the unit tests rest on it. It takes effect when the bank is rebuilt (`docs/retire-words-runbook.md`). It cannot be changed from the admin.
- **A decision made in the admin**, a row of the `word_decisions` table. It takes effect without a rebuild, and can be undone from the same page:
  1. The word's questions are switched off (`wordigo_questions.is_active`) at the moment of the decision, so it is not asked, in any kind of question or mode. This is the only thing the admin writes to the bank.
  2. The stored pools of wrong answers still hold it, so it is left out each time a question is drawn (`poolInPlay` in `src/questionBank/draw.ts`). A question left unable to draw a full set is skipped when it comes up, and the word inspector shows which those are.
  3. The reveal's synonyms and the live fallback already ask `retiredWords.ts`.
  4. A themed run leaves it out, and counts its progress without it.
  5. A daily challenge already chosen is left as it is, so everyone gets the same game. The next one chosen does not hold it.

  Each running copy of the server reads the decisions at most once a minute (`src/services/retirementService.ts`), so a decision reaches every player within a minute; the copy that took it knows at once.

"Retire this meaning" retires the meaning for every word that carries it, as a built-in retired meaning does. "Retire the word" retires it in every sense, with any phrase that has the word in it.

A rebuild of the bank reads the decisions as well as the built-in list. A word retired in the admin is left out of the rebuilt bank altogether, and is not reported as a word lost. **After a rebuild, undoing that decision does not bring the word back**, because it has no questions any more: it returns at a rebuild run with `--allow-word-changes`. The word review shows such a word as having no question in the bank.

The words waiting on a decision came from `docs/word-review.csv`, loaded with `npm run review:import -- --apply` (see `docs/word-review.md`).

### Setting it up on a database

```bash
npm run migrate:sql -- --all --apply     # adds users.admin_level, admin_changes and word_decisions
npm run review:import -- --apply         # loads the words waiting on a decision
```

Then make your own account an owner with the SQL above. The overview page lists each migration and whether it has been applied.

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

# Retiring words: rebuilding the question bank in production

The code that retires slurs, dated racial terms and dated disability terms is in the repository
(`wordigo-backend/src/questionBank/retiredWords.ts`). It takes effect in the game when the question bank in
the production database is rebuilt, because the questions and their pools of wrong answers are stored there.
This is how to do that rebuild, check it, and undo it.

Everything here was rehearsed on a local copy of the production database taken on 29 December 2026
(97,662 questions). The numbers below are from that rehearsal; production should give the same ones, since
the generator is seeded and the bank has not changed.

## Which order: the rebuild, or the release?

Either. Both orders were tested and nothing breaks in the gap:

- **The code now on `main` with the rebuilt bank**: all nine of `main`'s rule checks pass.
- **The new code with the bank as it is today**: all nine pass, and so does the new `check:themes` apart from
  the one line described below.

**The rebuild first closes the gap soonest.** It can be done today from a checkout of `dev`, without waiting
for the release: it is the rebuild that takes the retired words out of the questions and the pools. The release
then adds the two smaller things only code can do: the reveal stops listing a retired word as a synonym
("midget" beside "dwarf"), and the live fallback (used only if the bank cannot serve) skips retired words.

There is one more reason to rebuild first. The release brings seven new themed runs, and a theme draws on
whatever the bank holds. Against the bank as it is today the new "kinds of sound" theme has one retired word
in it (`npm run check:themes` says which); after the rebuild it has none. Nothing else about the themes
depends on the order.

## Before you start

- Be on `dev` (or on `main` once the release PR is merged), up to date, in `wordigo-backend`.
- `wordigo-backend/.env` points at production, as it does today. Steps 1, 2 and 4 only read. Step 3 writes.
- The commands are for PowerShell in `wordigo-backend`. The `npm` ones work in any shell.
- The database is 372 MB. The rebuild adds about 30 MB (to roughly 400 MB). The generator refuses to write at
  450 MB, and the plan's limit is 512 MB, so there is room for this rebuild. A later one reuses the space.

## 1. Back up the two bank tables (reads only; about 10 seconds)

```powershell
$env:PGURL = ((Get-Content .env | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1) -replace '^DATABASE_URL=', '').Trim('"')
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" $env:PGURL --data-only --table=wordigo_questions --table=wordigo_question_options --file=..\bank-before-retirement.sql
```

- **Changes:** nothing in the database. Writes `bank-before-retirement.sql` (71 MB) in the repository root.
  `*.sql` is in `.gitignore`, so it will not be committed.
- **Worked if:** the command ends without an error and the file is about 71 MB.
- A backup taken this way on 29 December 2026 is already in the repository root under that name. Taking a
  fresh one overwrites it, which is what you want.

## 2. Dry run (reads only; about a minute)

```powershell
npm run generate:questions -- --samples 0
```

- **Changes:** nothing. It builds the new bank in memory and compares it with the one in the database.
- **Worked if** the report says exactly this:

  ```
  Compared with the bank as it is now
    words asked now:        50,666
    words asked after:      50,611
    the same word in both:  50,611
    would be added:         0
    would be removed:       55

  Words that would leave the bank: 55
    retired (src/questionBank/retiredWords.ts): 55
      slur (21): ...
      dated racial term (16): ...
      dated disability term (18): ...
    for any other reason: 0
  ```

  and, further up, `Dropped for lack of three fair wrong answers: 0`. The band table has numbers on its
  diagonal only: no word changes level.
- **If it says anything else, stop.** "Would be added" above 0, or anything under "for any other reason",
  means the bank or the dictionary is not as it was on 29 December. Step 3 would refuse to write anyway.

## 3. Rebuild (writes; 27 seconds on the local copy, allow a few minutes against production)

```powershell
npm run generate:questions -- --samples 0 --write --replace --allow-retirements
```

- **Changes:**
  - `wordigo_question_options`: every option is written again; the 2,997 that are no longer used are deleted
    (retired words, and wrong answers that were not drawn this time). 106,744 rows become 106,840.
  - `wordigo_questions`: each question type is replaced in one transaction of its own, so a game sees all of
    the old set or all of the new, never a gap. The new rows carry `rules_version` 3.

    | type | before | after |
    |---|---|---|
    | definition (the classic question) | 50,666 | 50,611 |
    | word ("which word is this?") | 45,260 | 45,183 |
    | not_meaning | 445 | 442 |
    | antonym | 1,291 | 1,289 |

  - Nothing else. No player, game, history or lexicon row is touched.
- It is safe while the game is live. A run that fails part-way leaves the type it was on exactly as it was;
  run the command again.
- `--allow-retirements` is new. It keeps the word list as it is (the 22 words that qualify but were never in
  the bank stay out) and lets the rebuild go ahead only because every word leaving is on the retired list.
  `--allow-word-changes` is **not** wanted here: it would let those 22 in.
- **Worked if** it prints `--allow-retirements: 55 retired words leave the bank; no other word is added or lost.`,
  then the four `switched over` lines, then `Done. The database is now ... MB.`

About the other three types: they are built from the classic question's words, so the 55 go from them too.
Beyond that, 72 words lose their "which word is this?" question and 50 gain one, and two lose "which is not
a meaning". That is not a change to the words in the game. Every rebuild draws every pool of wrong answers
afresh, and whether a word can be asked in those forms depends on the draw. All of those words are still
asked the classic way. One word, `precocious`, loses its "pick the opposite" question because its opposite
was `retarded`.

## 4. Confirm (reads only; under a minute)

```powershell
npm run check:retired
```

- **Changes:** nothing. Without a URL the check only reads.
- **Worked if** it ends `37 passed, 0 failed` (one more or fewer if the number of stored daily challenges
  differs). Before the rebuild the same command fails on nine lines; that is expected.
- It checks that no active question of any type has a retired headword, that no stored pool or stored option
  holds a retired word or meaning, that no themed run draws one, that the reveal lists none as a synonym, and
  that every question was built under rules version 3.

Once the release is live, the check can also try a review of missed words made up of retired words, which
the server should refuse (so it writes nothing). That makes it `38 passed`:

```powershell
npm run check:retired -- https://defindable.app/api
```

## Today's daily challenge

A day's challenge is chosen from the bank the first time anyone asks for that day, and then kept as chosen
so that everyone plays the same game. So the challenge for the day you do the rebuild on was probably chosen
before it. `check:retired` looks: if the line `the challenge stored for <today> holds no retired word`
passes, there is nothing to do. (On 29 December it passed.)

If it fails, the choices are:

- **Leave it.** It is replaced at the next UTC midnight by one chosen from the rebuilt bank. Recommended
  unless the word in it is one you cannot leave up for the rest of the day.
- **Have it chosen again now** (writes one row):

  ```powershell
  & "C:\Program Files\PostgreSQL\18\bin\psql.exe" $env:PGURL -c "UPDATE daily_challenges SET questions = NULL WHERE date = (now() AT TIME ZONE 'utc')::date"
  ```

  The next request for today's challenge chooses 40 new words. Players who have already played today keep
  their scores, but they played different words from everyone after them, so today's leaderboard mixes two
  games. To undo that you would need the old row, so only do it if it matters more than the leaderboard.

## Undo

**The bank.** Put the backup from step 1 back. Rehearsed: 3 seconds on the local copy, and the questions came
back identical.

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" $env:PGURL -q -v ON_ERROR_STOP=1 --single-transaction -c "TRUNCATE wordigo_questions, wordigo_question_options" -f ..\bank-before-retirement.sql
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" $env:PGURL -q -c "VACUUM ANALYZE wordigo_questions" -c "VACUUM ANALYZE wordigo_question_options"
```

- The first command empties the two tables and reloads them in a single transaction: the game sees the new
  bank until it commits and the old one after, never an empty one. If it fails, nothing has changed.
- It needs the code to match only loosely: the code now on `main` and the new code both work with either bank.
- If there is no backup file, Neon's own restore (a branch from a time before step 3, in the Neon console)
  is the other way back. Rebuilding with older code is **not** an exact undo: it would keep today's word list.

**The code.** Revert the release PR's merge on `main`. The bank does not need to change for that.

When you are done, clear the variable holding the database address: `$env:PGURL = $null`

## Later: retiring more words, or putting one back

**Since the admin section, this is done on a page, not here.** The words that were not retired and want a
decision (the borderline ones, sexual vocabulary and obscenities, from `docs/word-review.csv`) are on the
admin's word review page, `/admin/words`. A word retired there leaves the game within a minute, with no
rebuild, and can be brought back from the same page. Any other word can be retired from the word inspector,
`/admin/lookup`. See "The admin section" in `wordigo-backend/README.md`.

A rebuild reads those decisions as well as the list in the code: a word retired in the admin is left out of the
rebuilt bank and is not reported as a word lost. After such a rebuild the word has no questions, so undoing
the decision does not bring it back until a rebuild run with `--allow-word-changes`.

The steps below are for the built-in list in the code, which is still how to retire a word for good:

1. Add the word (every sense) to `RETIRED_WORDS`, or one meaning to `RETIRED_MEANINGS`, in
   `wordigo-backend/src/questionBank/retiredWords.ts`, with its group and reason. To put a word back, delete
   its entry.
2. `npm test` in `wordigo-backend`.
3. Steps 1 to 4 above. For a word put back, step 3 needs `--allow-word-changes` in place of
   `--allow-retirements`, because a word is being added; read the dry run first, since that flag also lets in
   the 22 words that have never been in the bank.

# de·find·able

A dictionary game: you are shown a word and four definitions, and pick the right one. Three wrong answers end the run. There are three ways to play: an endless run with no clock, a sprint against the clock, and a daily challenge that is the same for everyone. Live at https://defindable.app.

The repository is still called `wordigo`, the project's working name, and that name survives in table names and local-storage keys.

## How it is built

| Part | What it is |
| --- | --- |
| `wordigo-web/` | The app: React 19, TypeScript and Vite, with React Router for pages. Plain CSS with shared tokens in `src/styles/`. |
| `wordigo-backend/` | The API: Express and TypeScript, with Prisma for PostgreSQL. |
| `api/index.ts` | Wraps the Express routes as one Vercel serverless function. |
| Database | PostgreSQL on Neon. Holds WordNet 3.1, the question bank, accounts and game history. |
| Hosting | Vercel serves the built web app as static files and `/api/*` from the serverless function (`vercel.json`). `main` is production. |

There is no Redis, no WebSocket server and no Next.js; older documents in this repository that mention them describe plans that were not built.

## How a game works

- **The server is the referee.** The browser gets a word and four definitions in display order. It answers with a position, and only then learns which was right. Scores, strikes, streaks and hints are all kept by the server (`wordigo-backend/src/services/gameService.ts`, with the rules themselves in `src/game/`).
- **Questions come from a question bank.** `npm run generate:questions` builds every question ahead of time (a word plus a pool of fair wrong answers) into `wordigo_questions` and `wordigo_question_options`, applying the curation rules in `src/questionBank/`. A game then reads a handful of rows. If the bank cannot supply enough, a question is built live from the dictionary (`liveQuestionService.ts`), which is much slower.
- **Difficulty bands 1 to 5** decide how close the wrong answers sit to the right one, as `difficulty_rules.md` lays out, and how many points a word is worth. A word's band comes from how common the word is (`src/questionBank/rarity.ts`). In bands 4 and 5 one wrong answer may be a look-alike: the definition of "progeny" for "prodigy" (`lookalikes.ts`).
- **Four kinds of question.** The classic one is a word and four definitions. The bank also holds, under `question_type`: `word` (a definition and four words: which word is this?), `antonym` (pick the opposite) and `not_meaning` (three real meanings of a word and one that is not, bands 4 and 5 only). All follow the same closeness rule, are only built for words that already have a classic question, and are judged by the server the same way. Endless runs and sprints mix them in, about three in ten, with the classic kind always the majority (`src/game/mix.ts`); the daily challenge stays classic. Fill-the-blank was tried and not built: WordNet's example sentences are too short to rule out close wrong answers (`src/questionBank/questionTypes.ts`).
- **Risk words.** An endless run now and then offers a word from the band above for triple points. The server sends only the offer; the question follows if the player takes it (`POST /api/game/risk`), and passing removes it at no cost.
- **Placement.** A new player is offered five words, one from each band, before their first endless run; every word they know starts them a level higher. It is a game of its own (mode `placement`): no strikes, no hints, nothing banked (`src/game/placement.ts`).
- **Themed runs and packs** are games with a word list of their own (mode `pack`), started from the start screen like a mode. A themed run takes every word WordNet files under a concept ("kinds of nonsense"). Packs from outside word lists use the same mechanism and are defined in `src/packs`; none is shipped, because no list with a licence allowing commercial use has been checked yet.
- **The lexicon** is every word a player has met, with whether they knew it. An account's is read from the server's record of their answers; a guest's is kept on their device. From it comes a rough "estimated vocabulary": the share answered right at each band, less what guessing would get, times the words in that band (`src/game/vocabulary.ts`). All-time points earn a rank, from neophyte to logodaedalus (`src/game/ranks.ts`).
- **Review.** The lexicon's "to learn" words can be asked again (mode `review`): up to ten, no strikes, no points; a word got right moves to known.
- **Progress and leaderboards.** `/progress` shows personal bests and a twelve-week calendar of days played (an account's from the server, a guest's from the device). `/leaderboards` has this week's points and points in all, for players with an account. Placement and review are practice and count for neither.
- **Installable.** The app has a web manifest and a small service worker (`wordigo-web/public/sw.js`) that does not cache anything; it exists so the app can be installed and can show the daily reminder.
- **Usage counts** are first-party and hold nothing personal: `POST /api/events` adds one to a per-day count for an event on a fixed list (`src/services/analyticsService.ts`); `npm run events:summary` prints them.
- **Plans.** An account has a plan (`free` or `plus`) and a count of hint credits. A credit puts one winnow hint back in hand when a game's own have run out. Payments only ever happen on the payment provider's page, and a plan or credits are only granted when the provider's signed webhook says a payment went through.
- **Classes.** Any account can make a class and hand out its six-character code; members join with it; the teacher sees each member's games and points this week and their words met and known (`/classes`).
- **Scoring** is the same for guests and accounts: word band × (10 + streak bonus), a quarter off per winnow hint, nothing for a divulged word (`src/game/scoring.ts`).
- **Word Categories** in Settings are the only thing that decides which kinds of words, and names of people and places, a player is asked. Accounts save them on the server; guests keep them on their device.
- **Runs can be resumed.** A run stays open until it ends, so a refresh or the back button loses nothing (`GET /api/game/current`).
- **The server keeps the clock.** A sprint (1, 2 or 5 minutes, at a difficulty the player picks) and the daily challenge record when they started and when they must end, and an answer that arrives after that is refused. The browser has one countdown, for display only (`src/game/clock.ts`, `wordigo-web/src/hooks/useCountdown.ts`).
- **The daily challenge** is one two-minute game per UTC day: the same 40 words in the same order for everyone, easy first, with no hints and one attempt per account (or per device for a guest). The day's words are chosen on the server from the date and a secret the first time anyone asks, then stored in `daily_challenges`. Guests can play; only accounts appear on the day's leaderboard. The result can be shared as a row of squares that names no words (`src/game/daily.ts`, `src/services/dailyService.ts`).

## Running it locally

You need Node.js 20 or later and a PostgreSQL database with the WordNet data and the migrations applied.

```bash
# API, on http://localhost:3000
cd wordigo-backend
npm install
cp .env.example .env        # then set DATABASE_URL and JWT_SECRET
npx prisma generate
npx ts-node --transpile-only src/index.ts

# Web app, on http://localhost:5173
cd wordigo-web
npm install
VITE_API_URL=http://localhost:3000/api npm run dev
```

`npm run dev` in the backend restarts on file changes, which can restart the server mid-test; the `ts-node` command above does not.

**The `.env` in `wordigo-backend` may point at the production database.** Check before running anything that writes.

## Database changes

Schema changes are plain SQL files in `wordigo-backend/migrations/`, written to be additive and safe to re-run. The ones the current code needs are listed, in order, in `src/config/migrations.ts`, each with the tables and columns it adds. The admin's overview page reads that list to say whether the database is behind the code, so a new migration is added there, with what it adds; a unit test fails if the list and the SQL disagree.

```bash
cd wordigo-backend
npm run migrate:sql -- --all            # show what would run, change nothing
npm run migrate:sql -- --all --apply    # run them
```

### Rebuilding the question bank

```bash
cd wordigo-backend
npm run generate:questions                                  # dry run: counts, a comparison with the bank as it is, sample questions
npm run generate:questions -- --write --replace             # write it
npm run generate:questions -- --write --replace --compact   # ...and give back the space the old rows held
npm run generate:questions -- --types word,antonym --write --replace   # only some question types
```

Replacing is safe while the game is live: the new questions are written alongside the old ones and switched on in one statement, one question type at a time. Nothing is written once the database reaches 450 MB. It refuses to run if the set of words asked would change, unless `--allow-word-changes` is given. The live fallback (`liveQuestionService.ts`) still uses the older bands in `wordigo_difficulty_calculated`.

After changing `prisma/schema.prisma` by hand to match, run `npx prisma generate`. Do not run `prisma format`: it rewrites the whole schema file. `.gitignore` excludes `*.sql`, so a new migration needs `git add -f`.

## Checks

```bash
cd wordigo-backend
npx tsc --noEmit                 # type-check
npm test                         # unit tests: scoring, strikes, adaptive difficulty, the clock, question types and their mix, placement, the vocabulary estimate, ranks, syllables, the question bank
npm run check:guest              # plays guest games over HTTP against a running API
npm run check:hints -- <account> # hints and adaptive difficulty, as a test account
npm run check:categories         # Word Categories and the question bank (read-only)
npm run check:reset -- <account> # password reset, as a test account
npm run check:timed -- <account> # sprint and the daily challenge: the clock, one attempt a day, the leaderboard
npm run check:types              # the other kinds of question, each checked against the dictionary
npm run check:extras -- <account> # placement, risk words, themed runs, the lexicon and the vocabulary estimate
npm run check:engagement -- <account> # review, bests, leaderboards, usage counts, and that Google sign-in and the reminder stay off without their keys
npm run check:commerce -- <account> <account> # the plan gate, payment webhooks (made-up keys, no network), hint credits, the spare strike, classes
npm run check:retired            # the bank holds no retired word, built in or retired in the admin: questions, pools, packs, the reveal, today's challenge (read-only; see docs/retire-words-runbook.md)
npm run check:themes -- <account> # the themed runs: each theme's word list, one word per meaning, new words first, progress and completion from the lexicon
npm run check:admin -- <owner> <editor> <viewer> <ordinary> # the admin section: hidden from everyone else, each level gets what it should, nothing personal comes out, and a word retired there leaves the game and comes back (local database only; needs the review file loaded)

cd wordigo-web
npm run build                    # type-check and build
npm run lint
```

The `check:` scripts play real games against whatever database `DATABASE_URL` points at. The ones that take an account only run as `testuser` or an account whose name starts `claudetest` or `localtest`.

## Optional features

These are built but stay switched off, and hidden in the app, until their environment variables are set. `GET /api/config` reports what is on.

| Feature | Variables |
| --- | --- |
| Password reset by email (sent through [Resend](https://resend.com)) | `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_URL` for the link |
| "Continue with Google" on the log-in and sign-up pages | `GOOGLE_CLIENT_ID` (an OAuth client of type "Web application", with the site's address as an authorised JavaScript origin) |
| Checkout for a subscription and for hint packs, through [Stripe](https://stripe.com)'s hosted payment page | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (for a webhook pointed at `/api/billing/webhook`, sending `checkout.session.completed` and `customer.subscription.deleted`), and a price id in `STRIPE_PRICE_SUBSCRIPTION` and/or `STRIPE_PRICE_HINTS` |
| One line from a sponsor on the results page | `SPONSOR_LINE` (plain text, up to 140 characters) and optionally `SPONSOR_URL` (https) |
| A spare strike, once per endless run, offered beside the sponsor's line | `REWARDED_STRIKE=on`, with a `SPONSOR_LINE` set |
| The opt-in daily reminder (web push) | `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (`npm run push:keys` makes a pair), `CRON_SECRET`, and a daily scheduled `POST /api/push/send-daily` with the header `Authorization: Bearer <CRON_SECRET>` |

**Nothing is charged for and nothing is locked.** The subscription's features (review, personal bests, earlier days' leaderboards, themed runs, classes) are open to everyone, guests included, unless `PLAN_GATE=on` is set; that switch is off by default and is the only thing that locks anything (`src/game/plans.ts`). There is no ad network and no third-party script: the sponsor slot is a line of text from an environment variable.

`wordigo-backend/.env.example` describes every variable. One optional setting is not a feature switch: `DAILY_SECRET` is the secret the daily challenge's words are chosen with. If it is not set, `JWT_SECRET` is used, which is fine; set it only if you want to be able to change the login secret without changing the pattern of daily words.

## Where things are

```
api/index.ts                     Vercel entry point for the API
wordigo-backend/
  src/routes/index.ts            every endpoint
  src/controllers/               request handling
  src/services/                  game, question bank, accounts, word lookup
  src/game/                      the rules: scoring, strikes, adaptive difficulty, the clock, the daily challenge (pure, unit-tested)
  src/questionBank/              curation rules and question generation (pure, unit-tested)
  src/packs/                     themed runs and packs: games with a word list of their own
  scripts/generateQuestions.ts   builds the question bank
  scripts/checks/                the rule checks
  migrations/                    SQL migrations
  prisma/schema.prisma           database schema
wordigo-web/
  src/App.tsx                    the routes
  src/components/                pages and game screen
  src/hooks/useGame.ts           the state of a run
  src/hooks/useCountdown.ts      the one timer, for display
  src/services/                  API client, settings, sound
  src/styles/                    tokens (variables.css) and the shared page look (page.css)
difficulty_rules.md              how wrong answers are chosen at each difficulty
```

## Data sources

The terms each source is used under, and the notices they ask for, are in `THIRD_PARTY_NOTICES.md`.

Words, definitions, examples and the links between meanings are from WordNet 3.1 (Princeton University). Syllable counts are from the CMU Pronouncing Dictionary (Carnegie Mellon University).

# word-review.csv is now only the import source

`docs/word-review.csv` lists the words that were put up for a decision when the question bank was scanned for loaded words in December 2026: the borderline ones, the sexual vocabulary, the obscenities, and words whose definition uses a dated word.

Decisions are no longer made in that file. It was loaded once into the `word_decisions` table, and the admin's **word review** page (`/admin/words`) is where each word is kept or retired. The `decision` and `retired` columns of the file are not read and are not kept up to date.

The file is kept because it is where the rows came from, and because a fresh database is loaded from it:

```bash
cd wordigo-backend
npm run review:import              # show what would be loaded; change nothing
npm run review:import -- --apply   # load it
```

Running it again is safe. A word and meaning already in the table is left exactly as it is, whatever has been decided about it since.

How a decision reaches the game, and how the built-in list in `retiredWords.ts` fits with it, is in `wordigo-backend/README.md` under "The admin section".

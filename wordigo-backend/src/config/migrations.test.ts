import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { MIGRATIONS, MIGRATION_LIST, additionName, splitStatements, whatMigrationAdds } from './migrations';

test('a new table is listed once, without its columns', () => {
  const sql = `
    -- a comment; with a semicolon
    CREATE TABLE IF NOT EXISTS things (
        id   SERIAL PRIMARY KEY,
        name VARCHAR(20) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_things_name ON things (name);
  `;
  assert.deepEqual(whatMigrationAdds(sql), [{ table: 'things' }]);
});

test('every column added to an existing table is listed', () => {
  const sql = `
    ALTER TABLE wordigo_games
        ADD COLUMN IF NOT EXISTS current_streak INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS band SMALLINT;

    ALTER TABLE users ADD COLUMN plan VARCHAR(20) NOT NULL DEFAULT 'free';
  `;
  assert.deepEqual(whatMigrationAdds(sql), [
    { table: 'wordigo_games', column: 'current_streak' },
    { table: 'wordigo_games', column: 'band' },
    { table: 'users', column: 'plan' },
  ]);
});

test('quoted names are read without their quotes', () => {
  assert.deepEqual(whatMigrationAdds('ALTER TABLE "Things" ADD COLUMN IF NOT EXISTS "Colour" TEXT;'), [
    { table: 'things', column: 'colour' },
  ]);
});

test('a statement that adds nothing is ignored, and a commented-out one is not read', () => {
  const sql = `
    -- To undo: ALTER TABLE things ADD COLUMN ghost TEXT;
    CREATE INDEX IF NOT EXISTS idx_a ON things (a);
    UPDATE things SET a = 1;
  `;
  assert.deepEqual(whatMigrationAdds(sql), []);
});

test('statements are split on a semicolon at the end of a line', () => {
  assert.deepEqual(splitStatements('SELECT 1;\nSELECT 2;  \n\n-- nothing\nSELECT 3'), ['SELECT 1', 'SELECT 2', 'SELECT 3']);
});

test('the files are run in the order they are listed', () => {
  assert.deepEqual(MIGRATIONS, MIGRATION_LIST.map(migration => migration.file));
  assert.equal(new Set(MIGRATIONS).size, MIGRATIONS.length, 'a file is listed twice');
});

test('what each migration is said to add is exactly what its SQL adds', () => {
  for (const { file, adds } of MIGRATION_LIST) {
    const sql = fs.readFileSync(path.resolve(__dirname, '..', '..', file), 'utf8');
    const inTheSql = whatMigrationAdds(sql).map(additionName).sort();
    const listed = adds.map(additionName).sort();

    assert.ok(listed.length > 0, `${file} is listed as adding nothing`);
    assert.deepEqual(listed, inTheSql, `${file}: the list in config/migrations.ts and the SQL disagree`);
  }
});

/**
 * Runs the SQL files in migrations/ against the database in DATABASE_URL.
 *
 *   npm run migrate:sql -- migrations/add_gameplay_columns.sql            Show one file's statements, run nothing
 *   npm run migrate:sql -- migrations/add_gameplay_columns.sql --apply    Run them
 *   npm run migrate:sql -- --all                                          Show every migration in MIGRATIONS, in order
 *   npm run migrate:sql -- --all --apply                                  Run them all
 *
 * The files are plain SQL written to be safe to re-run (IF NOT EXISTS), so
 * `--all --apply` can be used whenever the code is ahead of the database: it
 * skips what is already there. Each statement is sent on its own, in order,
 * and the run stops at the first failure. Statements are split on semicolons
 * at the end of a line, so a migration must not contain function bodies or
 * semicolons inside strings.
 */

import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config();

import prisma from '../src/utils/prisma';
// The list of migrations (add new files to the end of it) and the statement
// splitter live with the code, because the admin's overview reads them too
import { MIGRATIONS, splitStatements } from '../src/config/migrations';

export { MIGRATIONS, splitStatements };

async function runFile(file: string, apply: boolean) {
  const statements = splitStatements(fs.readFileSync(path.resolve(file), 'utf8'));
  console.log(`${path.basename(file)}: ${statements.length} statement(s)`);

  for (const [index, statement] of statements.entries()) {
    const firstLine = statement.split('\n')[0].slice(0, 100);
    if (!apply) {
      console.log(`  ${index + 1}. ${firstLine}`);
      continue;
    }

    await prisma.$executeRawUnsafe(statement);
    console.log(`  ok ${index + 1}. ${firstLine}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const files = args.includes('--all') ? MIGRATIONS : args.filter(arg => !arg.startsWith('--'));

  if (files.length === 0) {
    throw new Error('Usage: npm run migrate:sql -- (migrations/<file>.sql | --all) [--apply]');
  }

  for (const file of files) {
    await runFile(file, apply);
  }

  if (!apply) {
    console.log('\nDry run: nothing was changed. Pass --apply to run these statements.');
  }
}

if (require.main === module) {
  main()
    .catch(error => {
      console.error(`\n${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}

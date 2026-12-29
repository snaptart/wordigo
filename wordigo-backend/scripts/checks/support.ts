/**
 * Shared helpers for the rule checks in this folder.
 *
 * The checks play real games against a running API or the game service and
 * compare what happens with the server's own records. They write game rows to
 * whatever database DATABASE_URL points at, so keep runs modest.
 */

import dotenv from 'dotenv';
dotenv.config();

import prisma from '../../src/utils/prisma';
import { displayOrder } from '../../src/utils/optionOrder';

export { prisma };

let passed = 0;
let failed = 0;

export function section(title: string) {
  console.log(title);
}

export function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

export function note(text: string) {
  console.log(`       ${text}`);
}

/** Print the totals and exit: 0 if everything passed, 1 otherwise. */
export async function finish(extra: string = ''): Promise<never> {
  console.log(`\n${passed} passed, ${failed} failed${extra ? ` ${extra}` : ''}`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

/** Run a check script's body, reporting a crash as exit code 2. */
export function run(body: () => Promise<void>) {
  body().then(() => finish()).catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(2);
  });
}

/** The server's record of a question: where the right definition sits, and its band. */
export async function questionRecord(historyId: number): Promise<{ correctIndex: number; band: number }> {
  const row = await prisma.wordigo_history.findUniqueOrThrow({ where: { wordigoHistoryID: historyId } });
  const wrong = row.wrongSenseIds as number[];
  return {
    correctIndex: displayOrder(row.senseid, wrong, row.defOrder).indexOf(row.senseid),
    band: row.band ?? 3,
  };
}

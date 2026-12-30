/**
 * Admin Overview Service
 *
 * What state the game is in, for the admin's first page: the database's size
 * against its limit, the question bank, whether the database is behind the
 * code, what is switched on, and the totals.
 *
 * Everything here is a count or a size. Nothing about any one player.
 *
 * Each part is worked out on its own, and a part that cannot be (a table
 * that is not there yet) comes back as null rather than failing the page.
 */

import prisma from '../utils/prisma';
import { DATABASE_LIMIT_BYTES, DATABASE_STOP_BYTES } from '../config/limits';
import { MIGRATION_LIST, Migration, additionName } from '../config/migrations';
import { describeSwitches, SwitchStatus } from '../config/features';
import { CURATION_RULES_VERSION } from '../questionBank/curation';
import { reviewCounts } from './wordReviewService';

async function part<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    console.warn('[Admin overview] a part could not be worked out:', error instanceof Error ? error.message.split('\n').pop() : error);
    return null;
  }
}

// ---------------------------------------------------------------- the database

export interface DatabaseSize {
  bytes: number;
  /** What the plan allows */
  limitBytes: number;
  /** Where the question bank's generator stops writing */
  stopBytes: number;
  /** The largest tables, with their indexes */
  tables: Array<{ name: string; bytes: number }>;
}

async function databaseSize(): Promise<DatabaseSize> {
  const [size, tables] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ bytes: number }>>(`SELECT pg_database_size(current_database())::float8 AS bytes`),
    prisma.$queryRawUnsafe<Array<{ name: string; bytes: number }>>(
      `SELECT c.relname AS name, pg_total_relation_size(c.oid)::float8 AS bytes
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
        ORDER BY pg_total_relation_size(c.oid) DESC
        LIMIT 8`
    ),
  ]);

  return { bytes: size[0].bytes, limitBytes: DATABASE_LIMIT_BYTES, stopBytes: DATABASE_STOP_BYTES, tables };
}

// ---------------------------------------------------------------- the question bank

export interface BankCount {
  total: number;
  active: number;
}

export interface BankSummary extends BankCount {
  byType: Array<BankCount & { type: string }>;
  byBand: Array<BankCount & { band: number }>;
  /** The rules the stored questions were built under, and the rules the code has now */
  rulesVersion: number | null;
  codeRulesVersion: number;
  builtAt: string | null;
}

interface BankRow {
  question_type: string;
  difficulty_band: number;
  total: number;
  active: number;
  rules_version: number | null;
  built: Date | null;
}

/** Add the bank's rows up by type and by band. */
export function summariseBank(rows: BankRow[], codeRulesVersion: number): BankSummary {
  const byType = new Map<string, BankCount>();
  const byBand = new Map<number, BankCount>();
  let total = 0;
  let active = 0;
  let rulesVersion: number | null = null;
  let built: Date | null = null;

  const addTo = <K>(map: Map<K, BankCount>, key: K, row: BankRow) => {
    const count = map.get(key) ?? { total: 0, active: 0 };
    count.total += row.total;
    count.active += row.active;
    map.set(key, count);
  };

  for (const row of rows) {
    addTo(byType, row.question_type, row);
    addTo(byBand, row.difficulty_band, row);
    total += row.total;
    active += row.active;
    if (row.rules_version !== null && (rulesVersion === null || row.rules_version > rulesVersion)) rulesVersion = row.rules_version;
    if (row.built && (!built || row.built > built)) built = row.built;
  }

  return {
    total,
    active,
    byType: Array.from(byType, ([type, count]) => ({ type, ...count })).sort((a, b) => b.total - a.total),
    byBand: Array.from(byBand, ([band, count]) => ({ band, ...count })).sort((a, b) => a.band - b.band),
    rulesVersion,
    codeRulesVersion,
    builtAt: built ? built.toISOString() : null,
  };
}

async function bankSummary(): Promise<BankSummary> {
  const rows = await prisma.$queryRawUnsafe<BankRow[]>(
    `SELECT question_type, difficulty_band::int AS difficulty_band,
            count(*)::int AS total, (count(*) FILTER (WHERE is_active))::int AS active,
            max(rules_version)::int AS rules_version, max(created_at) AS built
       FROM wordigo_questions
      GROUP BY question_type, difficulty_band`
  );
  return summariseBank(rows, CURATION_RULES_VERSION);
}

// ---------------------------------------------------------------- is the database behind the code?

export interface MigrationStatus {
  file: string;
  /** Each table or column the migration adds, and whether the database has it */
  adds: Array<{ what: string; present: boolean }>;
  applied: boolean;
}

/**
 * Compare what the migrations add with what the database has.
 * `columns` is every column of every table, as "table.column"; `tables` every table.
 */
export function migrationStatus(migrations: Migration[], tables: Set<string>, columns: Set<string>): MigrationStatus[] {
  return migrations.map(({ file, adds }) => {
    const found = adds.map(addition => ({
      what: additionName(addition),
      present: addition.column ? columns.has(additionName(addition)) : tables.has(addition.table),
    }));
    return { file: file.split('/').pop()!, adds: found, applied: found.every(item => item.present) };
  });
}

async function schemaStatus(): Promise<MigrationStatus[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{ table_name: string; column_name: string }>>(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
  );
  const tables = new Set(rows.map(row => row.table_name.toLowerCase()));
  const columns = new Set(rows.map(row => `${row.table_name}.${row.column_name}`.toLowerCase()));

  return migrationStatus(MIGRATION_LIST, tables, columns);
}

// ---------------------------------------------------------------- the totals

export interface Totals {
  accounts: number;
  games: number;
  gamesLast7Days: number;
  guestGames: number;
  accountGames: number;
  /** Started and never finished: still marked as in progress */
  unfinishedGames: number;
  /** Of those, the ones started more than a day ago, which nobody is coming back to */
  abandonedGames: number;
  answers: number;
}

async function totals(): Promise<Totals> {
  const [accounts, games, answers] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM users`),
    prisma.$queryRawUnsafe<Array<{ games: number; last7: number; guests: number; unfinished: number; abandoned: number }>>(
      `SELECT count(*)::int AS games,
              (count(*) FILTER (WHERE created_at > now() - interval '7 days'))::int AS last7,
              (count(*) FILTER (WHERE "user_ID" IS NULL))::int AS guests,
              (count(*) FILTER (WHERE "gameStatus" = 'in_progress'))::int AS unfinished,
              (count(*) FILTER (WHERE "gameStatus" = 'in_progress' AND created_at < now() - interval '1 day'))::int AS abandoned
         FROM wordigo_games`
    ),
    prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM wordigo_history WHERE wordigo_result IS NOT NULL`),
  ]);

  const g = games[0];
  return {
    accounts: accounts[0].n,
    games: g.games,
    gamesLast7Days: g.last7,
    guestGames: g.guests,
    accountGames: g.games - g.guests,
    unfinishedGames: g.unfinished,
    abandonedGames: g.abandoned,
    answers: answers[0].n,
  };
}

// ---------------------------------------------------------------- all of it

export interface Overview {
  database: DatabaseSize | null;
  bank: BankSummary | null;
  migrations: MigrationStatus[] | null;
  switches: SwitchStatus[];
  totals: Totals | null;
  /** The word review: how many words are waiting on a decision, and what has been decided */
  review: { waiting: number; total: number; retired: number; kept: number } | null;
  /** When this was worked out */
  at: string;
}

export async function getOverview(): Promise<Overview> {
  const [database, bank, migrations, counted, review] = await Promise.all([
    part(databaseSize),
    part(bankSummary),
    part(schemaStatus),
    part(totals),
    part(reviewCounts),
  ]);

  return { database, bank, migrations, switches: describeSwitches(), totals: counted, review, at: new Date().toISOString() };
}

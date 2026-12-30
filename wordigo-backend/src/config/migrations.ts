/**
 * The SQL migrations the current code needs, and what each one adds.
 *
 * `npm run migrate:sql` (scripts/applyMigration.ts) runs them. The admin's
 * overview reads the same list to say whether the database is behind the
 * code: the code copes quietly when a table or column is missing, so without
 * that there is no telling.
 *
 * What a migration adds is written out here, beside its file name, because
 * the server cannot read the .sql files where it is deployed (.vercelignore
 * leaves them out). A unit test reads each file and fails if this list and
 * the SQL disagree, so the two cannot drift apart.
 */

/** A table a migration creates, or a column it adds to a table that was already there. */
export interface Addition {
  table: string;
  /** Absent for a whole table */
  column?: string;
}

export interface Migration {
  file: string;
  adds: Addition[];
}

const columns = (table: string, ...names: string[]): Addition[] => names.map(column => ({ table, column }));

/**
 * Oldest first. All are additive: new tables, or new columns that are
 * nullable or have a default. Add new files to the end, with what they add.
 */
export const MIGRATION_LIST: Migration[] = [
  {
    file: 'migrations/add_gameplay_columns.sql',
    adds: [
      ...columns('wordigo_games', 'current_streak', 'best_streak', 'band', 'adaptive', 'window_answers', 'window_correct'),
      ...columns('wordigo_history', 'band', 'answered_at'),
    ],
  },
  { file: 'migrations/add_guest_selection.sql', adds: columns('wordigo_games', 'selection') },
  { file: 'migrations/add_game_mode.sql', adds: columns('wordigo_games', 'mode') },
  {
    file: 'migrations/add_timed_modes.sql',
    adds: [
      ...columns('wordigo_games', 'started_at', 'ends_at', 'challenge_date'),
      ...columns('daily_challenges', 'questions'),
      ...columns('challenge_completions', 'game_id', 'correct_words', 'words_completed', 'best_streak'),
    ],
  },
  {
    file: 'migrations/add_question_types.sql',
    adds: [
      ...columns('wordigo_questions', 'answer_sense_ids'),
      ...columns('wordigo_history', 'question_type', 'prompt_senseid'),
    ],
  },
  {
    file: 'migrations/add_enthusiast_columns.sql',
    adds: [
      ...columns('wordigo_history', 'multiplier', 'risk_state'),
      ...columns('wordigo_games', 'pack_key'),
    ],
  },
  {
    file: 'migrations/add_stickiness_tables.sql',
    adds: [{ table: 'push_subscriptions' }, { table: 'analytics_events' }],
  },
  {
    file: 'migrations/add_plans.sql',
    adds: [
      { table: 'purchases' },
      { table: 'classes' },
      { table: 'class_members' },
      ...columns('users', 'plan', 'plan_expires_at', 'hint_credits', 'billing_customer_id'),
      ...columns('wordigo_games', 'extra_strikes'),
    ],
  },
  {
    file: 'migrations/add_admin.sql',
    adds: [{ table: 'admin_changes' }, ...columns('users', 'admin_level')],
  },
  { file: 'migrations/add_word_decisions.sql', adds: [{ table: 'word_decisions' }] },
];

/** The files, in the order they are run. */
export const MIGRATIONS = MIGRATION_LIST.map(migration => migration.file);

/** Split a migration file into statements, dropping comments and blank lines. */
export function splitStatements(sql: string): string[] {
  const withoutComments = sql
    .split(/\r?\n/)
    .map(line => line.replace(/--.*$/, ''))
    .join('\n');

  return withoutComments
    .split(/;\s*(?:\n|$)/)
    .map(statement => statement.trim())
    .filter(statement => statement.length > 0);
}

const name = (raw: string) => raw.replace(/"/g, '').toLowerCase();

/**
 * The tables a migration's SQL creates and the columns it adds to existing
 * tables. (The columns of a table it creates are not listed: the table is
 * either there or not.) Indexes and anything else are left out.
 */
export function whatMigrationAdds(sql: string): Addition[] {
  const additions: Addition[] = [];

  for (const statement of splitStatements(sql)) {
    const created = statement.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[A-Za-z_][A-Za-z0-9_]*"?)/i);
    if (created) {
      additions.push({ table: name(created[1]) });
      continue;
    }

    const altered = statement.match(/^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?("?[A-Za-z_][A-Za-z0-9_]*"?)/i);
    if (altered) {
      const added = statement.matchAll(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[A-Za-z_][A-Za-z0-9_]*"?)/gi);
      for (const column of added) {
        additions.push({ table: name(altered[1]), column: name(column[1]) });
      }
    }
  }

  return additions;
}

/** An addition as one word: "users.plan", or "purchases" for a whole table. */
export const additionName = (addition: Addition): string =>
  addition.column ? `${addition.table}.${addition.column}` : addition.table;

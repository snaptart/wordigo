import test from 'node:test';
import assert from 'node:assert/strict';
import { migrationStatus, summariseBank } from './adminOverviewService';

const built = new Date('2026-12-30T10:00:00Z');

test('the bank is added up by type and by band', () => {
  const summary = summariseBank([
    { question_type: 'definition', difficulty_band: 1, total: 100, active: 100, rules_version: 3, built },
    { question_type: 'definition', difficulty_band: 2, total: 50, active: 40, rules_version: 3, built: new Date('2026-12-29T10:00:00Z') },
    { question_type: 'word', difficulty_band: 1, total: 80, active: 80, rules_version: 2, built: null },
  ], 3);

  assert.equal(summary.total, 230);
  assert.equal(summary.active, 220);
  assert.deepEqual(summary.byType, [
    { type: 'definition', total: 150, active: 140 },
    { type: 'word', total: 80, active: 80 },
  ]);
  assert.deepEqual(summary.byBand, [
    { band: 1, total: 180, active: 180 },
    { band: 2, total: 50, active: 40 },
  ]);
  assert.equal(summary.rulesVersion, 3);
  assert.equal(summary.codeRulesVersion, 3);
  assert.equal(summary.builtAt, built.toISOString());
});

test('an empty bank is all noughts, not an error', () => {
  const summary = summariseBank([], 3);
  assert.equal(summary.total, 0);
  assert.equal(summary.active, 0);
  assert.deepEqual(summary.byType, []);
  assert.deepEqual(summary.byBand, []);
  assert.equal(summary.rulesVersion, null);
  assert.equal(summary.builtAt, null);
});

test('a migration is applied when everything it adds is there', () => {
  const migrations = [
    { file: 'migrations/one.sql', adds: [{ table: 'users', column: 'plan' }, { table: 'purchases' }] },
    { file: 'migrations/two.sql', adds: [{ table: 'users', column: 'admin_level' }, { table: 'admin_changes' }] },
  ];
  const tables = new Set(['users', 'purchases']);
  const columns = new Set(['users.id', 'users.plan', 'purchases.id']);

  assert.deepEqual(migrationStatus(migrations, tables, columns), [
    { file: 'one.sql', applied: true, adds: [{ what: 'users.plan', present: true }, { what: 'purchases', present: true }] },
    { file: 'two.sql', applied: false, adds: [{ what: 'users.admin_level', present: false }, { what: 'admin_changes', present: false }] },
  ]);
});

test('a migration with one column missing is not applied', () => {
  const migrations = [{ file: 'migrations/half.sql', adds: [{ table: 'games', column: 'a' }, { table: 'games', column: 'b' }] }];
  const status = migrationStatus(migrations, new Set(['games']), new Set(['games.a']));
  assert.equal(status[0].applied, false);
  assert.deepEqual(status[0].adds, [{ what: 'games.a', present: true }, { what: 'games.b', present: false }]);
});

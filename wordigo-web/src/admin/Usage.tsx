import { useCallback, useState } from 'react';
import { getUsage } from './adminApi';
import type { DayTable, Rate } from './adminApi';
import { number, percent, useAdminData } from './admin';
import { AdminTable, Bar, Figures, Load, Section } from './ui';
import type { Column } from './ui';

type Row = DayTable['rows'][number];

/** "2026-12-30" as "Wed 30 Dec". */
function dayLabel(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/**
 * One table of counts: a row a day, newest first, a column for each thing
 * counted, and the day's total with a bar. Days before the first on which
 * anything happened are left off, so a long period is not a page of noughts.
 */
function Days({ table }: { table: DayTable }) {
  if (table.total === 0) {
    return (
      <div>
        <h3 className="admin-table-title">{table.title}</h3>
        <p className="admin-empty">nothing in this period</p>
      </div>
    );
  }

  // Rows are newest first, so the oldest day with anything in it is the last such row
  const oldest = table.rows.reduce((last, row, index) => (row.total > 0 ? index : last), 0);
  const rows = table.rows.slice(0, oldest + 1);
  const busiest = Math.max(...rows.map(row => row.total), 1);
  const several = table.columns.length > 1;

  const columns: Array<Column<Row>> = [
    { label: 'day', keep: true, cell: row => dayLabel(row.day) },
    ...(several
      ? table.columns.map((name, index): Column<Row> => ({ label: name, numeric: true, cell: row => (row.counts[index] ? number(row.counts[index]) : '·') }))
      : []),
    { label: several ? 'all' : table.columns[0], cell: row => <Bar value={row.total} max={busiest} /> },
  ];

  return (
    <div>
      <h3 className="admin-table-title">
        {table.title} <span className="admin-table-total">{number(table.total)} in all</span>
      </h3>
      <AdminTable rows={rows} rowKey={row => row.day} columns={columns} />
      {several && (
        <p className="admin-table-foot">
          {table.columns.map((name, index) => `${name} ${number(table.totals[index])}`).join(' · ')}
        </p>
      )}
    </div>
  );
}

function Rates({ rates }: { rates: Rate[] }) {
  return (
    <Figures
      items={rates.map(rate => ({
        label: rate.label,
        value: percent(rate.part, rate.whole),
        note: rate.whole > 0 ? `of ${number(rate.whole)} ${rate.of}, ${number(rate.part)} ${rate.did}` : `none ${rate.of} in this period`,
      }))}
    />
  );
}

/** /admin/usage - what players did, day by day. */
export default function Usage() {
  const [days, setDays] = useState(14);
  const load = useCallback(() => getUsage(days), [days]);
  const usage = useAdminData(load);

  return (
    <>
      <h1 className="admin-page-title">usage</h1>

      <div className="admin-choice" role="group" aria-label="Period">
        {(usage.data?.periods ?? [14, 30, 90]).map(period => (
          <button
            key={period}
            type="button"
            className={`admin-choice-button${period === days ? ' is-chosen' : ''}`}
            aria-pressed={period === days}
            onClick={() => setDays(period)}
          >
            last {period} days
          </button>
        ))}
      </div>
      <p className="admin-note">
        Days are UTC, as the daily challenge's are.
        {usage.data && ` Showing ${dayLabel(usage.data.from)} to ${dayLabel(usage.data.to)}.`}
      </p>

      <Load from={usage}>
        {data => (
          <>
            <Section title="two rates" note="From the usage counts, over the whole period.">
              <Rates rates={data.rates} />
            </Section>

            <Section
              title="from the game tables"
              note="Counted from the games and accounts themselves. A game not finished today may still be in play."
            >
              <div className="admin-columns">
                {data.games.map(table => <Days key={table.title} table={table} />)}
              </div>
            </Section>

            <Section
              title="from the usage counts"
              note="How often each thing happened, as the app reported it. A count, with nothing about who. The same figures as npm run events:summary."
            >
              <div className="admin-columns">
                {data.events.map(table => <Days key={table.title} table={table} />)}
              </div>
            </Section>
          </>
        )}
      </Load>
    </>
  );
}

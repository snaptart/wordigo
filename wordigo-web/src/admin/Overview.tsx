import { Link } from 'react-router-dom';
import { getOverview } from './adminApi';
import type { Overview as OverviewData } from './adminApi';
import { megabytes, number, percent, useAdminData, when } from './admin';
import { AdminTable, Bar, Figures, Load, Meter, Section, State } from './ui';
import Changes from './Changes';

const NOT_AVAILABLE = <p className="admin-empty">this could not be worked out; the server log has the reason</p>;

function Database({ database }: { database: NonNullable<OverviewData['database']> }) {
  const { bytes, limitBytes, stopBytes, tables } = database;
  const pastTheLine = bytes >= stopBytes;
  const largest = Math.max(...tables.map(table => table.bytes), 1);

  return (
    <>
      <Figures
        items={[
          { label: 'size', value: megabytes(bytes), note: `${percent(bytes, limitBytes)} of the ${megabytes(limitBytes)} the plan allows`, warn: pastTheLine },
          {
            label: `room before the ${megabytes(stopBytes)} line`,
            value: megabytes(Math.max(0, stopBytes - bytes)),
            note: pastTheLine ? 'the question bank can no longer be rebuilt' : 'where a rebuild of the question bank stops writing',
            warn: pastTheLine,
          },
        ]}
      />
      <Meter value={bytes} max={limitBytes} mark={stopBytes} warn={pastTheLine} />
      <AdminTable
        caption="the largest tables, with their indexes"
        rows={tables}
        rowKey={table => table.name}
        columns={[
          { label: 'table', cell: table => <span className="admin-code">{table.name}</span> },
          { label: 'size', cell: table => <Bar value={table.bytes} max={largest} show={megabytes} /> },
        ]}
      />
    </>
  );
}

function Bank({ bank }: { bank: NonNullable<OverviewData['bank']> }) {
  const behind = bank.rulesVersion !== null && bank.rulesVersion !== bank.codeRulesVersion;
  const largestType = Math.max(...bank.byType.map(row => row.total), 1);
  const largestBand = Math.max(...bank.byBand.map(row => row.total), 1);

  return (
    <>
      <Figures
        items={[
          { label: 'questions', value: number(bank.total) },
          { label: 'switched off', value: number(bank.total - bank.active), note: 'not asked; a retired word\'s questions are switched off' },
          {
            label: 'rules version',
            value: bank.rulesVersion ?? '—',
            note: behind ? `the code is at ${bank.codeRulesVersion}: the bank wants rebuilding` : 'the same as the code',
            warn: behind,
          },
          { label: 'built (UTC)', value: bank.builtAt ? when(bank.builtAt) : '—' },
        ]}
      />
      <div className="admin-columns">
        <AdminTable
          caption="by kind of question"
          rows={bank.byType}
          rowKey={row => row.type}
          columns={[
            { label: 'kind', cell: row => row.type },
            { label: 'questions', cell: row => <Bar value={row.total} max={largestType} /> },
            { label: 'off', cell: row => number(row.total - row.active), numeric: true },
          ]}
        />
        <AdminTable
          caption="by difficulty band"
          rows={bank.byBand}
          rowKey={row => row.band}
          columns={[
            { label: 'band', cell: row => row.band },
            { label: 'questions', cell: row => <Bar value={row.total} max={largestBand} /> },
            { label: 'off', cell: row => number(row.total - row.active), numeric: true },
          ]}
        />
      </div>
    </>
  );
}

function Migrations({ migrations }: { migrations: NonNullable<OverviewData['migrations']> }) {
  const missing = migrations.flatMap(migration => migration.adds.filter(item => !item.present));

  return (
    <>
      <p className={missing.length ? 'admin-failed' : 'admin-note'}>
        {missing.length
          ? `The database is behind the code: ${missing.length} table${missing.length === 1 ? '' : 's'} or column${missing.length === 1 ? '' : 's'} the code expects ${missing.length === 1 ? 'is' : 'are'} not there. Run the migrations (npm run migrate:sql -- --all --apply).`
          : 'The database has every table and column the code expects.'}
      </p>
      <AdminTable
        rows={migrations}
        rowKey={migration => migration.file}
        columns={[
          { label: 'migration', cell: migration => <span className="admin-code">{migration.file}</span> },
          { label: 'state', cell: migration => <State on={migration.applied} yes="applied" no="not applied" warnWhenOff /> },
          {
            label: 'missing',
            cell: migration => {
              const absent = migration.adds.filter(item => !item.present);
              return absent.length ? <span className="admin-code">{absent.map(item => item.what).join(', ')}</span> : '—';
            },
          },
        ]}
      />
    </>
  );
}

function Switches({ switches }: { switches: OverviewData['switches'] }) {
  return (
    <AdminTable
      rows={switches}
      rowKey={item => item.key}
      columns={[
        {
          label: 'switch',
          cell: item => (
            <>
              {item.label}
              {item.note && <span className="admin-cell-note">{item.note}</span>}
            </>
          ),
        },
        { label: 'state', cell: item => <State on={item.on} /> },
        {
          label: 'variables (set or not; never the value)',
          wide: true,
          cell: item => (
            <ul className="admin-inline-list">
              {item.variables.map(variable => (
                <li key={variable.name}>
                  <span className="admin-code">{variable.name}</span>{' '}
                  <State on={variable.set} yes="set" no={variable.optional ? 'not set (optional)' : 'not set'} />
                </li>
              ))}
            </ul>
          ),
        },
      ]}
    />
  );
}

function Totals({ totals }: { totals: NonNullable<OverviewData['totals']> }) {
  return (
    <Figures
      items={[
        { label: 'accounts', value: number(totals.accounts) },
        { label: 'games', value: number(totals.games), note: `${number(totals.gamesLast7Days)} in the last 7 days` },
        { label: 'games by guests', value: number(totals.guestGames), note: percent(totals.guestGames, totals.games) },
        { label: 'games by accounts', value: number(totals.accountGames), note: percent(totals.accountGames, totals.games) },
        {
          label: 'games never finished',
          value: number(totals.unfinishedGames),
          note: `${percent(totals.unfinishedGames, totals.games)} of all games; ${number(totals.abandonedGames)} started more than a day ago`,
        },
        { label: 'answers', value: number(totals.answers) },
      ]}
    />
  );
}

/** /admin - what state the game is in. */
export default function Overview() {
  const overview = useAdminData(getOverview);

  return (
    <>
      <h1 className="admin-page-title">overview</h1>

      <Load from={overview}>
        {data => (
          <>
            <Section title="words waiting on a decision">
              {data.review ? (
                <Figures
                  items={[
                    {
                      label: 'waiting',
                      value: <Link to="/admin/words" className="admin-figure-link">{number(data.review.waiting)}</Link>,
                      note: `of ${number(data.review.total)} put up for review`,
                      warn: data.review.waiting > 0,
                    },
                    { label: 'retired by a decision', value: number(data.review.retired) },
                    { label: 'kept', value: number(data.review.kept) },
                  ]}
                />
              ) : (
                <p className="admin-empty">the review has not been set up in this database yet (the word_decisions table is not there)</p>
              )}
            </Section>

            <Section title="the database">
              {data.database ? <Database database={data.database} /> : NOT_AVAILABLE}
            </Section>

            <Section title="the question bank">
              {data.bank ? <Bank bank={data.bank} /> : NOT_AVAILABLE}
            </Section>

            <Section title="is the database behind the code?">
              {data.migrations ? <Migrations migrations={data.migrations} /> : NOT_AVAILABLE}
            </Section>

            <Section title="what is switched on">
              <Switches switches={data.switches} />
            </Section>

            <Section title="the totals" note={`As of ${when(data.at)} UTC.`}>
              {data.totals ? <Totals totals={data.totals} /> : NOT_AVAILABLE}
            </Section>
          </>
        )}
      </Load>

      <Section title="latest changes" note="Every change made through the admin, newest first. Reading is not recorded.">
        <Changes />
      </Section>
    </>
  );
}

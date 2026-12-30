import type { ReactNode } from 'react';
import { adminError } from './adminApi';
import { number } from './admin';
import type { Loaded } from './admin';

/**
 * The pieces every admin page is drawn with: showing something that was
 * loaded, a section, a list of figures, a table, and a number with a bar.
 * (Loading itself, and who is signed in, are in admin.ts.)
 *
 * A page should need nothing else for its layout. If one does, and a second
 * page could use the same thing, it belongs here.
 */

/** Shows what was loaded, or that it is loading, or why it did not. */
export function Load<T>({ from, children }: { from: Loaded<T>; children: (data: T) => ReactNode }) {
  if (from.data !== undefined) {
    return <div className={from.loading ? 'admin-stale' : undefined}>{children(from.data)}</div>;
  }
  if (from.error !== undefined) {
    return (
      <p className="admin-failed" role="alert">
        {adminError(from.error)} <button type="button" className="admin-link" onClick={from.reload}>try again</button>
      </p>
    );
  }
  return <p className="admin-loading">loading…</p>;
}

export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="admin-section">
      <h2 className="admin-section-title">{title}</h2>
      {note && <p className="admin-note">{note}</p>}
      {children}
    </section>
  );
}

export interface Figure {
  label: string;
  value: ReactNode;
  /** A few words under the number */
  note?: ReactNode;
  /** Something to look at: shown in the warning colour */
  warn?: boolean;
}

/** A row of labelled numbers. */
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="admin-figures">
      {items.map(item => (
        <div key={item.label} className={`admin-figure${item.warn ? ' is-warn' : ''}`}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.note && <dd className="admin-figure-note">{item.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export interface Column<Row> {
  label: string;
  /** What goes in the cell */
  cell: (row: Row) => ReactNode;
  /** Numbers line up on the right */
  numeric?: boolean;
  /** A cell that may be long takes the room that is left */
  wide?: boolean;
  /** A short cell that must stay on one line however narrow the screen (a date) */
  keep?: boolean;
}

export function AdminTable<Row>({ columns, rows, rowKey, empty = 'nothing to show', caption }: {
  columns: Array<Column<Row>>;
  rows: Row[];
  rowKey: (row: Row, index: number) => string | number;
  empty?: string;
  caption?: string;
}) {
  if (rows.length === 0) return <p className="admin-empty">{empty}</p>;

  const classOf = (column: Column<Row>) => (column.numeric ? 'is-numeric' : column.wide ? 'is-wide' : column.keep ? 'is-kept' : undefined);

  return (
    <div className="admin-table-wrap">
      <table className={columns.some(column => column.wide) ? 'admin-table has-wide' : 'admin-table'}>
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>
            {columns.map(column => (
              <th key={column.label} scope="col" className={classOf(column)}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map(column => (
                <td key={column.label} className={classOf(column)}>{column.cell(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A number with a plain bar beside it, drawn against the largest number it is
 * compared with. `show` writes the number some other way than as a count.
 */
export function Bar({ value, max, warn, show = number }: { value: number; max: number; warn?: boolean; show?: (value: number) => string }) {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <span className="admin-bar">
      <span className="admin-bar-number">{show(value)}</span>
      <span className="admin-bar-track" aria-hidden="true">
        <span className={`admin-bar-fill${warn ? ' is-warn' : ''}`} style={{ width: `${share * 100}%` }} />
      </span>
    </span>
  );
}

/**
 * How full something is: a wide bar filled to `value` of `max`, with a line
 * at `mark` (a point short of full that matters). The words go beside it.
 */
export function Meter({ value, max, mark, warn }: { value: number; max: number; mark?: number; warn?: boolean }) {
  const share = (amount: number) => (max > 0 ? Math.max(0, Math.min(1, amount / max)) * 100 : 0);
  return (
    <div className="admin-meter" role="img" aria-label={`${Math.round(share(value))}% full`}>
      <span className={`admin-meter-fill${warn ? ' is-warn' : ''}`} style={{ width: `${share(value)}%` }} />
      {mark !== undefined && <span className="admin-meter-mark" style={{ left: `${share(mark)}%` }} />}
    </div>
  );
}

/** "on" or "off" (or any two words), said in words and not by colour alone. */
export function State({ on, yes = 'on', no = 'off', warnWhenOff }: { on: boolean; yes?: string; no?: string; warnWhenOff?: boolean }) {
  return <span className={`admin-state ${on ? 'is-on' : warnWhenOff ? 'is-missing' : 'is-off'}`}>{on ? yes : no}</span>;
}

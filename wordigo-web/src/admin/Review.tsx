import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminError, decideRow, decideRows, getReview } from './adminApi';
import type { Decided, Decision, ReviewRow } from './adminApi';
import { number, useAdmin, useAdminData } from './admin';
import { AdminTable, Load, Section } from './ui';
import { CHOICES, decisionLabel, inTheGame, retiredByLabel, retires, whatItDid } from './wordLabels';

type StateFilter = 'undecided' | 'kept' | 'retired' | 'all';

const STATES: StateFilter[] = ['undecided', 'kept', 'retired', 'all'];
const ALL_GROUPS = '';

function stateOf(row: ReviewRow): Exclude<StateFilter, 'all'> {
  if (row.decision === null) return 'undecided';
  return row.decision === 'keep' ? 'kept' : 'retired';
}

/** A row as it will be once a decision is made, until the server says exactly. */
function expected(row: ReviewRow, decision: Decision | null): ReviewRow {
  const out = retires(decision) || row.retiredBy !== null;
  return { ...row, decision, retired: out, questionsOn: out ? 0 : row.questions };
}

interface Counts {
  group: string;
  undecided: number;
  kept: number;
  retired: number;
}

/**
 * /admin/words - the words waiting on a decision.
 *
 * Built for getting through several hundred rows: one key decides the row
 * the cursor is on and moves to the next. A decision shows at once and is
 * sent in the background, in order; if the server refuses, the row goes back
 * to what it was and the reason is shown.
 */
export default function Review() {
  const { can } = useAdmin();
  const mayDecide = can('editor');
  const review = useAdminData(getReview);

  const [state, setState] = useState<StateFilter>('undecided');
  const [group, setGroup] = useState(ALL_GROUPS);
  const [search, setSearch] = useState('');
  const [cursor, setCursor] = useState(0);

  // Decisions made here that the list from the server does not show yet
  const [edits, setEdits] = useState<Map<number, ReviewRow>>(new Map());
  const [sending, setSending] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  // What the last decision did, as the server reported it
  const [did, setDid] = useState<string | null>(null);
  const [last, setLast] = useState<{ id: number; word: string; before: Decision | null } | null>(null);
  const [confirming, setConfirming] = useState<Decision | null | undefined>(undefined);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => () => clearTimeout(reloadTimer.current), []);

  const rows = useMemo(() => (review.data?.rows ?? []).map(row => {
    const edit = edits.get(row.id);
    // An edit stands until the server's own row has caught up with it
    return edit && edit.decision !== row.decision ? edit : row;
  }), [review.data, edits]);

  const counts = useMemo(() => {
    const byGroup = new Map<string, Counts>();
    for (const row of rows) {
      const entry = byGroup.get(row.group) ?? { group: row.group, undecided: 0, kept: 0, retired: 0 };
      entry[stateOf(row)]++;
      byGroup.set(row.group, entry);
    }
    return Array.from(byGroup.values()).sort((a, b) => a.group.localeCompare(b.group));
  }, [rows]);

  const shown = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    return rows.filter(row =>
      (state === 'all' || stateOf(row) === state)
      && (group === ALL_GROUPS || row.group === group)
      && (wanted === '' || row.word.toLowerCase().includes(wanted)));
  }, [rows, state, group, search]);

  const at = Math.min(cursor, Math.max(0, shown.length - 1));
  const current = shown[at];

  const setEdit = (id: number, row: ReviewRow | null) => setEdits(previous => {
    const next = new Map(previous);
    if (row) next.set(id, row);
    else next.delete(id);
    return next;
  });

  /** Once nothing is being sent: fetch the list again, for whatever else a decision changed (the other words with a retired meaning). */
  const reloadSoon = () => {
    clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => {
      if (waiting.current === 0) review.reload();
    }, 1200);
  };

  const send = (work: () => Promise<void>) => {
    waiting.current++;
    setSending(waiting.current);
    queue.current = queue.current.then(work).finally(() => {
      waiting.current--;
      setSending(waiting.current);
      reloadSoon();
    });
  };

  const decide = (row: ReviewRow, decision: Decision | null, moveOn = true) => {
    if (!mayDecide || row.decision === decision || progress) return;

    const after = expected(row, decision);
    setProblem(null);
    setEdit(row.id, after);
    setLast({ id: row.id, word: row.word, before: row.decision });

    // The row leaves the list if it no longer fits what is being shown: the next one is then under the cursor already
    if (moveOn && (state === 'all' || stateOf(after) === state)) setCursor(at + 1);

    send(() => decideRow(row.id, decision)
      .then((result: Decided) => {
        setEdit(row.id, result.row);
        setDid(whatItDid(result));
      })
      .catch(error => {
        setEdit(row.id, null);
        setProblem(`"${row.word}" was not changed: ${adminError(error)}`);
      }));
  };

  const undoLast = () => {
    if (!last) return;
    const row = rows.find(candidate => candidate.id === last.id);
    if (row) decide(row, last.before, false);
    setLast(null);
  };

  /** Decide everything shown, a request at a time, each no bigger than the server takes. */
  const decideAllShown = (decision: Decision | null) => {
    const ids = shown.filter(row => row.decision !== decision).map(row => row.id);
    const size = review.data?.mostAtOnce ?? 25;
    setConfirming(undefined);
    setProblem(null);
    setDid(null);
    if (ids.length === 0) return;
    setProgress({ done: 0, of: ids.length });

    for (let start = 0; start < ids.length; start += size) {
      const batch = ids.slice(start, start + size);
      send(() => decideRows(batch, decision)
        .then(result => {
          setEdits(previous => {
            const next = new Map(previous);
            for (const one of result.decided) next.set(one.row.id, one.row);
            return next;
          });
          setProgress(start + size >= ids.length ? null : { done: start + batch.length, of: ids.length });
        })
        .catch(error => {
          setProgress(null);
          setProblem(`Stopped after ${start} of ${ids.length}: ${adminError(error)}`);
        }));
    }
    setCursor(0);
    setLast(null);
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === 'ArrowDown' || event.key === 'j') {
      event.preventDefault();
      setCursor(Math.min(shown.length - 1, at + 1));
    } else if (event.key === 'ArrowUp' || event.key === 'k') {
      event.preventDefault();
      setCursor(Math.max(0, at - 1));
    } else if (mayDecide && event.key === 'z') {
      undoLast();
    } else if (mayDecide && current) {
      const choice = CHOICES.find(option => option.key === event.key);
      if (choice) decide(current, choice.decision);
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // Keep the row under the cursor in view as it moves
  useEffect(() => {
    list.current?.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
  }, [at, current?.id]);

  const pick = (nextState: StateFilter, nextGroup: string) => {
    setState(nextState);
    setGroup(nextGroup);
    setCursor(0);
    setConfirming(undefined);
  };

  const total = (key: 'undecided' | 'kept' | 'retired') => counts.reduce((sum, entry) => sum + entry[key], 0);
  const cell = (entry: Counts, key: 'undecided' | 'kept' | 'retired') => (entry[key] === 0 ? '·' : (
    <button type="button" className="admin-link" onClick={() => pick(key, entry.group)}>{number(entry[key])}</button>
  ));

  return (
    <>
      <h1 className="admin-page-title">word review</h1>

      <Load from={review}>
        {data => (
          <>
            <Section
              title="by group"
              note={`${number(total('undecided'))} of ${number(rows.length)} are waiting on a decision. A number shows those rows.`}
            >
              <AdminTable
                rows={counts}
                rowKey={entry => entry.group}
                columns={[
                  { label: 'group', cell: entry => <button type="button" className="admin-link" onClick={() => pick('all', entry.group)}>{entry.group}</button> },
                  { label: 'undecided', numeric: true, cell: entry => cell(entry, 'undecided') },
                  { label: 'kept', numeric: true, cell: entry => cell(entry, 'kept') },
                  { label: 'retired', numeric: true, cell: entry => cell(entry, 'retired') },
                ]}
              />
            </Section>

            <Section
              title="the words"
              note={`A decision leaves the game at once here, and within ${data.takesEffectWithin} seconds for every player. Every decision can be changed.`}
            >
              <div className="admin-filters">
                <div className="admin-choice" role="group" aria-label="Which rows">
                  {STATES.map(option => (
                    <button
                      key={option}
                      type="button"
                      className={`admin-choice-button${option === state ? ' is-chosen' : ''}`}
                      aria-pressed={option === state}
                      onClick={() => pick(option, group)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
                <label className="admin-field">
                  <span>group</span>
                  <select value={group} onChange={event => pick(state, event.target.value)}>
                    <option value={ALL_GROUPS}>every group</option>
                    {counts.map(entry => <option key={entry.group} value={entry.group}>{entry.group}</option>)}
                  </select>
                </label>
                <label className="admin-field">
                  <span>word</span>
                  <input
                    type="search"
                    value={search}
                    placeholder="find a word"
                    onChange={event => { setSearch(event.target.value); setCursor(0); }}
                  />
                </label>
              </div>

              <p className="admin-review-status" aria-live="polite">
                {number(shown.length)} shown
                {sending > 0 && <span className="admin-review-sending"> · saving{progress ? ` ${progress.done} of ${progress.of}` : ''}…</span>}
                {mayDecide && last && !progress && (
                  <> · <button type="button" className="admin-link" onClick={undoLast}>undo the last decision ("{last.word}")</button></>
                )}
              </p>
              {did && !problem && <p className="admin-review-did" aria-live="polite">{did}</p>}
              {problem && <p className="admin-failed" role="alert">{problem}</p>}

              {mayDecide && (
                <>
                  <p className="admin-keys">
                    <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>1</kbd> keep · <kbd>2</kbd> retire this meaning · <kbd>3</kbd> retire the word · <kbd>0</kbd> undecided · <kbd>z</kbd> undo the last
                  </p>
                  {shown.length > 1 && !progress && (
                    <div className="admin-review-bulk">
                      {confirming === undefined ? (
                        <>
                          <span>all {number(shown.length)} shown:</span>
                          {CHOICES.map(choice => (
                            <button key={choice.key} type="button" className="admin-button" onClick={() => setConfirming(choice.decision)}>
                              {choice.label}
                            </button>
                          ))}
                        </>
                      ) : (
                        <>
                          <strong>
                            {CHOICES.find(choice => choice.decision === confirming)?.doing} all {number(shown.length)} shown?
                          </strong>
                          <button type="button" className="admin-button is-primary" onClick={() => decideAllShown(confirming)}>
                            yes, all {number(shown.length)}
                          </button>
                          <button type="button" className="admin-button" onClick={() => setConfirming(undefined)}>no</button>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}

              {shown.length === 0 ? (
                <p className="admin-empty">no row fits</p>
              ) : (
                <ol className="admin-review" ref={list}>
                  {shown.map((row, index) => (
                    <li
                      key={row.id}
                      className={`admin-review-row is-${stateOf(row)}${index === at ? ' is-current' : ''}`}
                      aria-current={index === at ? 'true' : undefined}
                      onClick={() => setCursor(index)}
                    >
                      <div className="admin-review-word">
                        <Link to={`/admin/lookup?word=${encodeURIComponent(row.word)}`} className="admin-review-headword">{row.word}</Link>{' '}
                        <span className="admin-review-pos">{row.posName}</span>
                        <span className="admin-cell-note">{row.group}</span>
                      </div>
                      <div className="admin-review-meaning">
                        {row.definition}
                        <span className="admin-cell-note">{row.why}</span>
                      </div>
                      <div className="admin-review-state">
                        <span className={`admin-state ${row.decision === null ? 'is-off' : retires(row.decision) ? 'is-missing' : 'is-on'}`}>
                          {decisionLabel(row.decision)}
                        </span>
                        <span className="admin-cell-note">{inTheGame(row.questions, row.questionsOn)}</span>
                        {row.retiredBy && <span className="admin-cell-note">{retiredByLabel(row.retiredBy)}</span>}
                        {row.decidedBy && <span className="admin-cell-note">by {row.decidedBy}</span>}
                      </div>
                      {mayDecide && (
                        <div className="admin-review-actions">
                          {CHOICES.map(choice => (
                            <button
                              key={choice.key}
                              type="button"
                              className={`admin-button${row.decision !== null && row.decision === choice.decision ? ' is-chosen' : ''}`}
                              aria-pressed={row.decision === choice.decision}
                              disabled={progress !== null}
                              onClick={event => { event.stopPropagation(); setCursor(index); decide(row, choice.decision, false); }}
                            >
                              {choice.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </Section>
          </>
        )}
      </Load>
    </>
  );
}

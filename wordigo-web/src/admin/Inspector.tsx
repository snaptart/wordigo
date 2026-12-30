import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { adminError, decideRow, inspectWord, retireSense } from './adminApi';
import type { Decision, InspectedQuestion, InspectedSense, Inspection } from './adminApi';
import { useAdmin, useAdminData } from './admin';
import { AdminTable, Load, Section, State } from './ui';
import { CHOICES, decisionLabel, retiredByLabel } from './wordLabels';

const NEW_GROUP = '\u0000new';

/** A question's pool: each wrong answer with the rule that put it there. One that has been retired is struck out. */
function Pool({ question }: { question: InspectedQuestion }) {
  const entries = [...question.answers, ...question.pool];
  if (entries.length === 0) return <>—</>;
  return (
    <ul className="admin-pool">
      {entries.map((entry, index) => (
        <li key={`${entry.senseId}-${index}`} className={entry.retired ? 'is-retired' : undefined} title={entry.definition}>
          <span className="admin-pool-word">{entry.word}</span> <span className="admin-pool-rule">{entry.rule}</span>
          {entry.retired && <span className="admin-pool-rule"> · retired, never drawn</span>}
        </li>
      ))}
    </ul>
  );
}

/** Retiring a word that was never put up for review: it needs a group to be filed under, and a reason. */
function RetireForm({ sense, groups, onDone }: { sense: InspectedSense; groups: string[]; onDone: () => void }) {
  const [group, setGroup] = useState(groups[0] ?? NEW_GROUP);
  const [newGroup, setNewGroup] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const filedUnder = (group === NEW_GROUP ? newGroup : group).trim();
  const ready = filedUnder !== '' && why.trim() !== '' && !busy;

  const retire = (decision: Decision) => {
    setBusy(true);
    setProblem(null);
    retireSense(sense.senseId, decision, filedUnder, why.trim())
      .then(onDone)
      .catch(error => {
        setProblem(adminError(error));
        setBusy(false);
      });
  };

  return (
    <form className="admin-retire" onSubmit={(event: FormEvent) => event.preventDefault()}>
      <label className="admin-field">
        <span>group</span>
        <select value={group} onChange={event => setGroup(event.target.value)}>
          {groups.map(name => <option key={name} value={name}>{name}</option>)}
          <option value={NEW_GROUP}>a new group…</option>
        </select>
      </label>
      {group === NEW_GROUP && (
        <label className="admin-field">
          <span>its name</span>
          <input value={newGroup} maxLength={80} onChange={event => setNewGroup(event.target.value)} />
        </label>
      )}
      <label className="admin-field is-wide">
        <span>why, in a line</span>
        <input value={why} maxLength={500} onChange={event => setWhy(event.target.value)} />
      </label>
      <div className="admin-review-actions">
        <button type="button" className="admin-button" disabled={!ready} onClick={() => retire('retire_meaning')}>retire this meaning</button>
        <button type="button" className="admin-button" disabled={!ready} onClick={() => retire('retire_word')}>retire the word</button>
      </div>
      {problem && <p className="admin-failed" role="alert">{problem}</p>}
    </form>
  );
}

function Sense({ sense, groups, onChanged }: { sense: InspectedSense; groups: string[]; onChanged: () => void }) {
  const mayDecide = useAdmin().can('editor');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const builtIn = sense.retired?.source === 'built in';
  const throughAnother = sense.retired !== null && !builtIn && !sense.retired.own;

  const decide = (decision: Decision | null) => {
    if (!sense.review) return;
    setBusy(true);
    setProblem(null);
    decideRow(sense.review.id, decision)
      .then(onChanged)
      .catch(error => setProblem(adminError(error)))
      .finally(() => setBusy(false));
  };

  return (
    <article className="admin-sense">
      <h3 className="admin-sense-head">
        <span className="admin-review-headword">{sense.word}</span> <span className="admin-review-pos">{sense.posName}</span>
        <span className="admin-sense-definition">{sense.definition}</span>
      </h3>

      <p className="admin-sense-facts">
        <State on={sense.retired === null} yes="in the game" no="retired" warnWhenOff />
        {sense.retired && !sense.retired.own && <> · {retiredByLabel(sense.retired)}</>}
        {sense.review && <> · in the review: {decisionLabel(sense.review.decision)} ({sense.review.group})</>}
        {' · '}a wrong answer in {sense.wrongAnswerIn} other question{sense.wrongAnswerIn === 1 ? '' : 's'}
        {' · '}{sense.themes.length ? `themed runs: ${sense.themes.join(', ')}` : 'in no themed run'}
      </p>

      {sense.questions.length === 0 ? (
        <p className="admin-empty">the bank has no question for this meaning</p>
      ) : (
        <AdminTable
          rows={sense.questions}
          rowKey={question => question.id}
          columns={[
            { label: 'kind', cell: question => question.type },
            { label: 'band', numeric: true, cell: question => question.band },
            { label: 'state', cell: question => <State on={question.on} /> },
            {
              label: 'can draw',
              cell: question => (
                <State
                  on={question.canDraw >= question.needs}
                  yes={`${question.canDraw} of ${question.needs}`}
                  no={`${question.canDraw} of ${question.needs}: skipped`}
                  warnWhenOff
                />
              ),
            },
            { label: 'pool: the word behind each option, and the rule that chose it', wide: true, cell: question => <Pool question={question} /> },
          ]}
        />
      )}

      {mayDecide && !builtIn && (
        sense.review ? (
          <div className="admin-review-actions">
            {CHOICES.map(choice => (
              <button
                key={choice.key}
                type="button"
                className={`admin-button${sense.review?.decision != null && sense.review.decision === choice.decision ? ' is-chosen' : ''}`}
                aria-pressed={sense.review?.decision === choice.decision}
                disabled={busy}
                onClick={() => decide(choice.decision)}
              >
                {choice.label}
              </button>
            ))}
          </div>
        ) : throughAnother ? null : (
          <RetireForm sense={sense} groups={groups} onDone={onChanged} />
        )
      )}
      {problem && <p className="admin-failed" role="alert">{problem}</p>}
    </article>
  );
}

function Found({ found, onChanged }: { found: Inspection; onChanged: () => void }) {
  const asked = found.senses.filter(sense => sense.questions.some(question => question.on)).length;
  return (
    <Section
      title={`"${found.word}"`}
      note={`${found.senses.length} meaning${found.senses.length === 1 ? '' : 's'} in the dictionary; the game asks ${asked}. A change can take a minute to reach every player.`}
    >
      {found.senses.map(sense => <Sense key={sense.senseId} sense={sense} groups={found.groups} onChanged={onChanged} />)}
    </Section>
  );
}

/** Asks the server about one word. Given a key of the word, so that another word starts afresh. */
function Lookup({ word }: { word: string }) {
  const load = useCallback(() => inspectWord(word), [word]);
  const found = useAdminData(load);
  return <Load from={found}>{data => <Found found={data} onChanged={found.reload} />}</Load>;
}

/** /admin/lookup - what the game does with any word. */
export default function Inspector() {
  const [params, setParams] = useSearchParams();
  const word = (params.get('word') ?? '').trim().toLowerCase();
  const [typed, setTyped] = useState(word);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wanted = typed.trim().toLowerCase();
    setParams(wanted ? { word: wanted } : {});
  };

  return (
    <>
      <h1 className="admin-page-title">word inspector</h1>

      <form className="admin-filters" onSubmit={submit}>
        <label className="admin-field">
          <span>a word, as the dictionary spells it</span>
          <input type="search" value={typed} autoFocus onChange={event => setTyped(event.target.value)} />
        </label>
        <button type="submit" className="admin-button is-primary">look up</button>
      </form>

      {word ? <Lookup key={word} word={word} /> : (
        <p className="admin-note">
          Every question the game has for a word, the pool of wrong answers behind each, and whether the word is retired and by what.
          A word that was never put up for review can be retired from here.
        </p>
      )}
    </>
  );
}

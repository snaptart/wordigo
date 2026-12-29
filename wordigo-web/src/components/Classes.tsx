import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import PageHeader from './PageHeader';
import { getClasses, createClass, joinClass, getClassProgress, removeClass, errorMessage } from '../services/api';
import type { ClassSummary, ClassProgress } from '../types/index';
import './Daily.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDay(iso: string | null): string {
  if (!iso) return 'not yet';
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

const format = (value: number) => value.toLocaleString('en-US');

/**
 * /classes - the classes a player teaches or belongs to: make one, or join
 * one by its code.
 */
export const Classes: React.FC = () => {
  const [classes, setClasses] = useState<ClassSummary[] | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => getClasses().then(setClasses), []);

  useEffect(() => {
    load().catch(() => setStatus({ ok: false, text: "Couldn't load your classes. Check your connection and try again." }));
  }, [load]);

  const submit = async (action: () => Promise<ClassSummary>, done: (made: ClassSummary) => string) => {
    if (busy) return;
    setBusy(true);
    setStatus(null);

    try {
      const result = await action();
      setStatus({ ok: true, text: done(result) });
      setName('');
      setCode('');
      await load();
    } catch (err) {
      setStatus({ ok: false, text: errorMessage(err, "That didn't work. Check your connection and try again.") });
    } finally {
      setBusy(false);
    }
  };

  const leave = async (entry: ClassSummary) => {
    await removeClass(entry.id, 'membership').catch(() => undefined);
    await load().catch(() => undefined);
  };

  return (
    <div className="page">
      <PageHeader title="class·es" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">class</span>
            <span className="entry-ipa">/ˈklæs/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a group that plays under one teacher, who can see how each member is getting on</span>
          <span className="entry-note">
            A teacher makes a class and gives out its code. Members join with the code. Only the teacher sees
            the class's progress: games and points this week, and words met, known and still to learn. Members
            do not see one another.
          </span>

          {status && <p className={`page-status ${status.ok ? 'is-success' : 'is-error'}`} role={status.ok ? 'status' : 'alert'}>{status.text}</p>}
        </section>

        <section className="entry" aria-labelledby="classes-mine">
          <h2 className="entry-head" id="classes-mine">
            <span className="entry-word entry-word-sub">your classes</span>
          </h2>
          {!classes ? (
            <p className="page-status" role="status">loading…</p>
          ) : classes.length === 0 ? (
            <span className="entry-note">None yet. Make one below, or join one with a code.</span>
          ) : (
            <ul className="class-list">
              {classes.map(entry => (
                <li key={entry.id}>
                  {entry.role === 'teacher' ? (
                    <>
                      <Link className="text-button is-primary" to={`/classes/${entry.id}`}>{entry.name} →</Link>
                      <span className="entry-note">
                        you teach it; {entry.members} {entry.members === 1 ? 'member' : 'members'}; code <strong>{entry.joinCode}</strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="class-name">{entry.name}</span>
                      <span className="entry-note">you are a member</span>
                      <button className="text-button" onClick={() => void leave(entry)}>leave</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="entry" aria-labelledby="classes-join">
          <h2 className="entry-head" id="classes-join">
            <span className="entry-word entry-word-sub">join</span>
            <span className="entry-pos">verb</span>
          </h2>
          <form onSubmit={(event) => { event.preventDefault(); void submit(() => joinClass(code), joined => `You have joined ${joined.name}.`); }}>
            <label className="field">
              <span className="field-label">the class code your teacher gave you</span>
              <input className="text-field" value={code} onChange={(event) => setCode(event.target.value)} placeholder="six letters and digits" autoComplete="off" maxLength={12} />
            </label>
            <div className="button-row">
              <button className="text-button is-primary" type="submit" disabled={busy || code.trim().length === 0}>join the class</button>
            </div>
          </form>
        </section>

        <section className="entry" aria-labelledby="classes-make">
          <h2 className="entry-head" id="classes-make">
            <span className="entry-word entry-word-sub">make</span>
            <span className="entry-pos">verb</span>
          </h2>
          <form onSubmit={(event) => { event.preventDefault(); void submit(() => createClass(name), made => `${made.name} is made. Its code is ${made.joinCode}.`); }}>
            <label className="field">
              <span className="field-label">a name for the class</span>
              <input className="text-field" value={name} onChange={(event) => setName(event.target.value)} placeholder="Year 9 English" maxLength={80} />
            </label>
            <div className="button-row">
              <button className="text-button is-primary" type="submit" disabled={busy || name.trim().length < 2}>make the class</button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
};

/** /classes/:id - how a class is getting on, for its teacher. */
export const ClassView: React.FC = () => {
  const navigate = useNavigate();
  const classId = Number(useParams().id);

  const [progress, setProgress] = useState<ClassProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getClassProgress(classId)
      .then(loaded => {
        if (!cancelled) setProgress(loaded);
      })
      .catch(err => {
        if (!cancelled) setError(errorMessage(err, "Couldn't load the class. Check your connection and try again."));
      });
    return () => {
      cancelled = true;
    };
  }, [classId]);

  const remove = async () => {
    await removeClass(classId).catch(() => undefined);
    navigate('/classes', { replace: true });
  };

  return (
    <div className="page">
      <PageHeader title="class" />

      <main className="page-main">
        {error ? (
          <p className="page-status is-error" role="alert">{error}</p>
        ) : !progress ? (
          <p className="page-status" role="status">loading the class…</p>
        ) : (
          <>
            <section className="entry">
              <h2 className="entry-head">
                <span className="entry-word">{progress.name}</span>
                <span className="entry-pos">class</span>
              </h2>
              <span className="entry-meta">[CODE - {progress.joinCode}; MEMBERS - {progress.members.length}; WEEK OF {shortDay(`${progress.weekStart}T00:00:00Z`).toUpperCase()}]</span>
              <span className="entry-def">: give the code to your pupils; they join from the classes page with an account</span>
            </section>

            <section className="entry">
              {progress.members.length === 0 ? (
                <p className="page-empty">Nobody has joined yet.</p>
              ) : (
                <table className="leaderboard">
                  <thead>
                    <tr>
                      <th scope="col">member</th>
                      <th scope="col" className="leaderboard-number">games this week</th>
                      <th scope="col" className="leaderboard-number">points this week</th>
                      <th scope="col" className="leaderboard-number">words known / met</th>
                      <th scope="col" className="leaderboard-number">last played</th>
                    </tr>
                  </thead>
                  <tbody>
                    {progress.members.map(member => (
                      <tr key={member.username}>
                        <td className="leaderboard-player">{member.username}</td>
                        <td className="leaderboard-number">{member.gamesThisWeek}</td>
                        <td className="leaderboard-number">{format(member.pointsThisWeek)}</td>
                        <td className="leaderboard-number">{format(member.wordsKnown)} / {format(member.wordsMet)}</td>
                        <td className="leaderboard-number">{shortDay(member.lastPlayed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <span className="entry-note">Placement and review are practice and are not counted in games or points.</span>
            </section>

            <section className="entry">
              <div className="button-row">
                {confirming ? (
                  <>
                    <button className="text-button is-danger" onClick={() => void remove()}>yes, delete the class</button>
                    <button className="text-button" onClick={() => setConfirming(false)}>keep it</button>
                  </>
                ) : (
                  <button className="text-button" onClick={() => setConfirming(true)}>delete this class</button>
                )}
              </div>
              <span className="entry-note">Deleting a class does not touch its members' games or lexicons.</span>
            </section>
          </>
        )}
      </main>
    </div>
  );
};

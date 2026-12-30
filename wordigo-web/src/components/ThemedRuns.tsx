import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from './PageHeader';
import { useAuth } from '../hooks/useAuth';
import { getPacks } from '../services/api';
import { recallStart, rememberPacks } from '../services/startMemory';
import { knownIn } from '../services/themes';
import { track } from '../services/analytics';
import type { PackSummary } from '../types/index';
import './ThemedRuns.css';

/**
 * /themes - the themed runs: games with a word list of their own, each a
 * theme the dictionary itself groups ("kinds of sound", "winds").
 *
 * Each theme's card says how far through it the player is, from their
 * lexicon, and starts a run of it. The list is drawn at once from what this
 * device last knew (services/startMemory.ts) and brought up to date when the
 * server answers.
 */
const ThemedRuns: React.FC = () => {
  const navigate = useNavigate();
  const { user, isGuest } = useAuth();
  const userId = user?.id;

  const [packs, setPacks] = useState<PackSummary[]>(() => recallStart(userId).packs);
  // 'loading' until the server has answered; 'failed' if it could not be reached
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    track('page', 'themes');
  }, []);

  useEffect(() => {
    let cancelled = false;
    getPacks()
      .then(list => {
        rememberPacks(userId, list);
        if (cancelled) return;
        setPacks(list);
        setState('ready');
      })
      .catch(() => {
        // What the device remembers is still good to play from
        if (!cancelled) setState('failed');
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <div className="page">
      <PageHeader title="themed runs" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">themed runs</span>
            <span className="entry-ipa">/ˈθiːmd ˈrʌnz/</span>
            <span className="entry-pos">plural noun</span>
          </h2>
          <span className="entry-def">
            : runs of up to twenty words on one theme, as the dictionary groups them; three strikes and you're out
          </span>
          <span className="entry-note">
            Easiest first, and the words you have not met before the ones you have. A word is known when your
            last answer to it was right; a theme is complete when you know every word in it.
          </span>
        </section>

        <section className="entry" aria-label="The themes">
          {packs.length === 0 && (
            <p className={`page-status ${state === 'failed' ? 'is-error' : ''}`} role="status">
              {state === 'loading'
                ? 'finding the themes…'
                : state === 'failed'
                  ? "Couldn't load the themed runs. Check your connection and try again."
                  : 'No themed runs are available just now.'}
            </p>
          )}

          <ul className="themed-run-list">
            {packs.map(pack => {
              const known = knownIn(pack, isGuest);
              const complete = known !== null && pack.words > 0 && known >= pack.words;
              return (
                <li key={pack.key}>
                  <button
                    className={`themed-run ${complete ? 'is-complete' : ''}`}
                    // A theme that needs a subscription leads to the plan page instead. (None does while the plan gate is off.)
                    onClick={() => (pack.locked ? navigate('/plan') : navigate('/play/pack', { state: { options: { packKey: pack.key } } }))}
                  >
                    <span className="entry-word entry-word-sub themed-run-word">{pack.headword}</span>
                    <span className="entry-pos themed-run-pos">{pack.pos}</span>
                    <span className="entry-meta themed-run-meta">
                      [{known === null
                        ? `${pack.words} WORDS`
                        : complete
                          ? `COMPLETE - ALL ${pack.words} KNOWN`
                          : `${known} OF ${pack.words} KNOWN`}
                      {pack.locked ? '; WITH A SUBSCRIPTION' : ''}]
                    </span>
                    <span className="entry-def">: {pack.definition}</span>
                    {complete && (
                      <span className="themed-run-done">
                        <span className="themed-run-mark" aria-hidden="true">✓</span> complete. Play it again as a refresher →
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </main>
    </div>
  );
};

export default ThemedRuns;

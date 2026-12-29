import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PageHeader from './PageHeader';
import ShareResult from './ShareResult';
import { useAuth } from '../hooks/useAuth';
import { getLexicon, estimateVocabulary } from '../services/api';
import { deviceLexiconPage, deviceBandRecords, type LexiconFilter } from '../services/lexicon';
import { track } from '../services/analytics';
import type { LexiconPage, VocabularyReport } from '../types/index';
import './Lexicon.css';

const WORDS_PER_PAGE = 30;

const FILTERS: Array<{ value: LexiconFilter; label: string }> = [
  { value: 'all', label: 'all' },
  { value: 'missed', label: 'to learn' },
  { value: 'known', label: 'known' },
];

const format = (value: number) => value.toLocaleString('en-US');

/**
 * /lexicon - the player's personal lexicon: every word they have met, with
 * whether they got it right. An account's comes from the server; a guest's
 * is kept on this device.
 */
const Lexicon: React.FC = () => {
  const navigate = useNavigate();
  const { user, isGuest } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    track('page', 'lexicon');
  }, []);

  const [filter, setFilter] = useState<LexiconFilter>('all');
  const [page, setPage] = useState(1);
  const [lexicon, setLexicon] = useState<LexiconPage | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [vocabulary, setVocabulary] = useState<VocabularyReport | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = userId
      ? getLexicon(filter, page, WORDS_PER_PAGE)
      : Promise.resolve(deviceLexiconPage(filter, page, WORDS_PER_PAGE));

    load
      .then(loaded => {
        if (cancelled) return;
        setLexicon(loaded);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [userId, filter, page]);

  // The vocabulary estimate: an account's from the server's record, a guest's
  // from the counts this device keeps. Extra: the page works without it.
  useEffect(() => {
    let cancelled = false;
    estimateVocabulary(userId ? [] : deviceBandRecords())
      .then(report => {
        if (!cancelled) setVocabulary(report);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const choose = (next: LexiconFilter) => {
    setFilter(next);
    setPage(1);
  };

  const summary = lexicon?.summary;

  return (
    <div className="page">
      <PageHeader title="lex·i·con" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">lex·i·con</span>
            <span className="entry-ipa">/ˈlɛksɪˌkɑn/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: every word you have met here, and whether you knew it</span>
          {summary && (
            <span className="entry-meta">
              [MET - {format(summary.met)}; KNOWN - {format(summary.known)}; TO LEARN - {format(summary.missed)}]
            </span>
          )}
          {summary && summary.missed > 0 && (
            <div className="button-row">
              <button className="text-button is-primary" onClick={() => navigate('/play/review')}>
                review {summary.missed === 1 ? 'the word' : `up to ten of the ${summary.missed} words`} to learn →
              </button>
            </div>
          )}
          {summary && summary.missed > 0 && (
            <span className="entry-note">
              A review asks your missed words again. It has no strikes and no points: get a word right and it moves to known.
            </span>
          )}
          {isGuest && (
            <span className="entry-note">
              As a guest your lexicon is kept on this device.{' '}
              <Link to="/signup">Sign up</Link> and the words you meet from then on are kept with your account.
            </span>
          )}
        </section>

        {vocabulary && (
          <section className="entry" aria-labelledby="lexicon-vocabulary">
            <h2 className="entry-head" id="lexicon-vocabulary">
              <span className="entry-word entry-word-sub">es·ti·mat·ed vo·cab·u·lar·y</span>
              <span className="entry-pos">noun phrase</span>
            </h2>
            {vocabulary.ready ? (
              <>
                <span className="entry-def">
                  : about <strong>{format(vocabulary.estimate)}</strong> of the {format(vocabulary.outOf)} words in the game
                </span>
                <span className="entry-note">
                  A rough estimate, from your {format(vocabulary.answered)} answers: the share you get right at each
                  level, less what guessing would get you, times the words at that level. It moves as you play.
                </span>
                {vocabulary.shareText && <ShareResult text={vocabulary.shareText} kind="vocabulary" note="It is an estimate about this game's words, not a test score." />}
              </>
            ) : (
              <span className="entry-def">
                : not enough to go on yet. Answer {vocabulary.answersNeeded} more {vocabulary.answersNeeded === 1 ? 'word' : 'words'} and there will be a rough figure here.
              </span>
            )}
          </section>
        )}

        <section className="entry" aria-labelledby="lexicon-words">
          <h2 className="entry-head" id="lexicon-words">
            <span className="entry-word entry-word-sub">words</span>
            <span className="entry-pos">plural noun</span>
          </h2>

          <div className="lexicon-filters" role="group" aria-label="Which words to list">
            {FILTERS.map(option => (
              <button
                key={option.value}
                className={`text-button ${filter === option.value ? 'is-primary' : ''}`}
                aria-pressed={filter === option.value}
                onClick={() => choose(option.value)}
              >
                {filter === option.value ? '✓ ' : ''}{option.label}
              </button>
            ))}
          </div>

          {loadFailed ? (
            <p className="page-status is-error" role="alert">Couldn't load your lexicon. Check your connection and try again.</p>
          ) : !lexicon ? (
            <p className="page-status" role="status">loading your lexicon…</p>
          ) : lexicon.words.length === 0 ? (
            <p className="page-empty">
              {filter === 'all'
                ? 'No words yet. Every word you answer in a game is entered here.'
                : filter === 'missed'
                  ? 'Nothing to learn here: every word you have met, you got right last time.'
                  : 'No words known yet.'}
            </p>
          ) : (
            <ul className="lexicon-words">
              {lexicon.words.map(word => (
                <li key={word.senseId} className="lexicon-word">
                  <span className={word.lastRight ? 'mark-right' : 'mark-wrong'}>
                    <span aria-hidden="true">{word.lastRight ? '✓' : '✗'}</span>
                    <span className="visually-hidden">{word.lastRight ? 'Known: ' : 'To learn: '}</span>
                  </span>
                  <span className="entry-word entry-word-sub">{word.word}</span>
                  {word.posName && <span className="entry-pos">{word.posName}</span>}
                  <span className="entry-def">: {word.definition}</span>
                  <span className="entry-note">
                    {word.seen === 1 ? 'met once' : `met ${word.seen} times, right ${word.right}`}
                    {word.band ? `; level ${word.band}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {lexicon && lexicon.pagination.totalPages > 1 && (
            <nav className="pager" aria-label="Pages of the lexicon">
              <button className="text-button" onClick={() => setPage(page - 1)} disabled={page <= 1}>← earlier</button>
              <span>page {lexicon.pagination.page} of {lexicon.pagination.totalPages}</span>
              <button className="text-button" onClick={() => setPage(page + 1)} disabled={page >= lexicon.pagination.totalPages}>later →</button>
            </nav>
          )}
        </section>
      </main>
    </div>
  );
};

export default Lexicon;

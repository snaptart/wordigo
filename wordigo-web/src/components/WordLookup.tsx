import React, { useState } from 'react';
import './WordLookup.css';
import PageHeader from './PageHeader';
import { lookupWord } from '../services/api';
import type { WordLookupResponse } from '../services/api';
import axios from 'axios';

interface WordLookupProps {
  onBack: () => void;
  onMenuClick: () => void;
}

type Definitions = WordLookupResponse['definitions'];

// Nouns first, then verbs, adjectives (two kinds in the data) and adverbs
const POS_ORDER = ['n', 'v', 'a', 's', 'r'];

/** The definitions grouped by part of speech, in dictionary order. */
function groupByPartOfSpeech(definitions: Definitions): Array<{ pos: string; posName: string; definitions: Definitions }> {
  const groups = new Map<string, Definitions>();
  for (const definition of definitions) {
    // Head and satellite adjectives are one part of speech to a reader
    const pos = definition.pos === 's' ? 'a' : definition.pos;
    const group = groups.get(pos);
    if (group) group.push(definition);
    else groups.set(pos, [definition]);
  }

  return Array.from(groups.entries())
    .sort(([a], [b]) => {
      const rank = (pos: string) => (POS_ORDER.includes(pos) ? POS_ORDER.indexOf(pos) : POS_ORDER.length);
      return rank(a) - rank(b);
    })
    .map(([pos, group]) => ({ pos, posName: group[0].posName, definitions: group }));
}

const WordLookup: React.FC<WordLookupProps> = ({ onBack, onMenuClick }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [wordDetails, setWordDetails] = useState<WordLookupResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();

    const query = searchQuery.trim().toLowerCase();
    if (!query) return;

    setIsSearching(true);
    setError(null);
    setWordDetails(null);

    try {
      setWordDetails(await lookupWord(query));
    } catch (err) {
      setError(
        axios.isAxiosError(err) && err.response?.status === 404
          ? `“${query}” is not in this dictionary. Check the spelling, or try another word.`
          : "Couldn't look that up. Check your connection and try again."
      );
    } finally {
      setIsSearching(false);
    }
  };

  const history = wordDetails?.userHistory;
  const headword = wordDetails?.pronunciation?.formattedSyllables || wordDetails?.word;

  return (
    <div className="page">
      <PageHeader title="word look·up" onBack={onBack} onMenuClick={onMenuClick} />

      <main className="page-main">
        <form className="lookup-form" onSubmit={handleSearch} role="search">
          <label className="field lookup-field">
            <span className="field-label">look up a word</span>
            <input
              type="search"
              className="text-field"
              placeholder="type a word…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              disabled={isSearching}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <button type="submit" className="text-button is-primary" disabled={isSearching || !searchQuery.trim()}>
            {isSearching ? 'looking…' : 'look up'}
          </button>
        </form>

        {error && <p className="page-status is-error" role="alert">{error}</p>}

        {!wordDetails && !error && !isSearching && (
          <p className="page-empty">Every meaning of a word, with examples, and how you have done with it in play.</p>
        )}

        {wordDetails && (
          <>
            {groupByPartOfSpeech(wordDetails.definitions).map((group, groupIndex) => (
              <section key={group.pos} className="entry">
                <h2 className="entry-head">
                  <span className="entry-word">{headword}</span>
                  {wordDetails.pronunciation?.ipa && <span className="entry-ipa">{wordDetails.pronunciation.ipa}</span>}
                  <span className="entry-pos">{group.posName}</span>
                </h2>
                {groupIndex === 0 && wordDetails.difficulty && (
                  <span className="entry-meta">[DIFFICULTY - {wordDetails.difficulty}]</span>
                )}

                <ol className="lookup-senses">
                  {group.definitions.map((definition, index) => (
                    <li key={definition.id} className="lookup-sense">
                      <span className="lookup-sense-number" aria-hidden="true">{index + 1}</span>
                      <div>
                        <span className="entry-def lookup-sense-def">: {definition.definition}</span>
                        {definition.example && <span className="entry-note">“{definition.example}”</span>}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))}

            {history && (
              <section className="entry" aria-labelledby="lookup-history">
                <h2 className="entry-head" id="lookup-history">
                  <span className="entry-word entry-word-sub">you and this word</span>
                </h2>
                <span className="entry-meta">
                  [{[
                    `MET - ${history.timesEncountered} ${history.timesEncountered === 1 ? 'time' : 'times'}`,
                    `RIGHT - ${history.timesCorrect}`,
                    `SUCCESS - ${Math.round((history.timesCorrect / history.timesEncountered) * 100)}%`,
                    history.lastSeen ? `LAST SEEN - ${new Date(history.lastSeen).toLocaleDateString()}` : null,
                  ].filter(Boolean).join('; ')}]
                </span>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
};

export default WordLookup;

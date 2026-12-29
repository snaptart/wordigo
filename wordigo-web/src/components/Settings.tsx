import React, { useState, useEffect, useRef } from 'react';
import PageHeader from './PageHeader';
import { getAvailableCategories, type Category } from '../services/api';
import {
  loadSettings,
  saveSettings,
  DEFAULT_SETTINGS,
  DIFFICULTY_LABELS,
  type PlayerSettings,
  type Difficulty,
  type WordLength,
} from '../services/settings';
import { giveFeedback } from '../services/feedback';
import { useAuth } from '../hooks/useAuth';
import { discardUntouchedRun } from '../services/gameStart';
import AppSettings from './AppSettings';

/** The difficulties in the order they are offered, each with what it means. (Their names are in services/settings.ts.) */
const DIFFICULTY_OPTIONS: Array<{ value: Difficulty; definition: string }> = [
  { value: 'adaptive', definition: 'follows how you are doing: harder after a good run, easier after a bad one' },
  { value: 'easy', definition: 'the words most people know' },
  { value: 'less_easy', definition: 'a step up' },
  { value: 'medium', definition: 'a fair test for a keen reader' },
  { value: 'hard', definition: 'uncommon words and finer distinctions' },
  { value: 'hardest', definition: 'the rarest words, told apart from their nearest neighbours' },
];

const WORD_LENGTH_OPTIONS: Array<{ value: WordLength; label: string; definition: string }> = [
  { value: 'all', label: 'any', definition: 'words of every length' },
  { value: 'short', label: 'short', definition: 'up to 7 letters' },
  { value: 'medium', label: 'medium', definition: 'up to 14 letters' },
  { value: 'long', label: 'long', definition: 'everything, the very longest included' },
];

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** Settings for whoever is playing: saved to the account, or on this device for a guest. */
const Settings: React.FC = () => {
  const { user } = useAuth();
  const userId = user?.id;

  const [settings, setSettings] = useState<PlayerSettings>(DEFAULT_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  // Only the latest save may report its outcome
  const saveCounter = useRef(0);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setIsLoading(true);
      setLoadError(null);

      // The two loads are independent: a guest can still set difficulty and
      // word length if the list of categories cannot be fetched
      const [loadedSettings, loadedCategories] = await Promise.allSettled([
        loadSettings(userId),
        getAvailableCategories(),
      ]);
      if (cancelled) return;

      if (loadedSettings.status === 'fulfilled') {
        setSettings(loadedSettings.value);
      } else {
        setLoadError("Couldn't load your settings. Check your connection and try again.");
      }
      if (loadedCategories.status === 'fulfilled') {
        setCategories(loadedCategories.value);
      }
      setIsLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  /** Apply a change and save it straight away: there is no save button. */
  const change = (changes: Partial<PlayerSettings>) => {
    const next = { ...settings, ...changes };
    setSettings(next);
    setSaveState('saving');

    const thisSave = ++saveCounter.current;
    saveSettings(userId, next)
      .then(() => {
        if (thisSave === saveCounter.current) setSaveState('saved');
        // A game fetched ahead of time with the old settings is no use now
        void discardUntouchedRun('endless');
      })
      .catch(() => {
        if (thisSave === saveCounter.current) setSaveState('error');
      });
  };

  const toggleCategory = (key: string) => {
    change({
      categories: settings.categories.includes(key)
        ? settings.categories.filter(existing => existing !== key)
        : [...settings.categories, key],
    });
  };

  const statusText: Record<SaveState, string> = {
    idle: user ? 'changes are saved to your account as you make them' : 'changes are saved on this device as you make them',
    saving: 'saving…',
    saved: user ? 'saved to your account' : 'saved on this device',
    error: "couldn't save that change; check your connection and try again",
  };

  return (
    <div className="page">
      <PageHeader title="set·tings" />

      <main className="page-main">
        {isLoading ? (
          <p className="page-empty">loading your settings…</p>
        ) : loadError ? (
          <p className="page-status is-error" role="alert">{loadError}</p>
        ) : (
          <>
            <p
              className={`page-status ${saveState === 'error' ? 'is-error' : saveState === 'saved' ? 'is-success' : ''}`}
              role="status"
              aria-live="polite"
            >
              {statusText[saveState]}
            </p>

            <section className="entry" aria-labelledby="settings-difficulty">
              <h2 className="entry-head" id="settings-difficulty">
                <span className="entry-word">dif·fi·cul·ty</span>
                <span className="entry-ipa">/ˈdɪfɪkəlti/</span>
                <span className="entry-pos">noun</span>
              </h2>
              <span className="entry-def">: how hard the words are in an endless run, and in a sprint unless you pick another there</span>

              <div className="sense-list" role="radiogroup" aria-labelledby="settings-difficulty">
                {DIFFICULTY_OPTIONS.map((option, index) => {
                  const selected = settings.defaultDifficulty === option.value;
                  return (
                    <label key={option.value} className={`sense ${selected ? 'is-selected' : ''}`}>
                      <input
                        type="radio"
                        name="difficulty"
                        value={option.value}
                        checked={selected}
                        onChange={() => change({ defaultDifficulty: option.value })}
                      />
                      <span className="sense-mark" aria-hidden="true">{selected ? '✓' : index + 1}</span>
                      <span className="sense-label">{DIFFICULTY_LABELS[option.value]}</span>
                      <span className="sense-def">: {option.definition}</span>
                    </label>
                  );
                })}
              </div>
            </section>

            <section className="entry" aria-labelledby="settings-length">
              <h2 className="entry-head" id="settings-length">
                <span className="entry-word">word length</span>
                <span className="entry-pos">noun phrase</span>
              </h2>
              <span className="entry-def">: the longest word you want to be asked</span>

              <div className="sense-list" role="radiogroup" aria-labelledby="settings-length">
                {WORD_LENGTH_OPTIONS.map((option, index) => {
                  const selected = settings.wordLengthFilter === option.value;
                  return (
                    <label key={option.value} className={`sense ${selected ? 'is-selected' : ''}`}>
                      <input
                        type="radio"
                        name="wordLength"
                        value={option.value}
                        checked={selected}
                        onChange={() => change({ wordLengthFilter: option.value })}
                      />
                      <span className="sense-mark" aria-hidden="true">{selected ? '✓' : index + 1}</span>
                      <span className="sense-label">{option.label}</span>
                      <span className="sense-def">: {option.definition}</span>
                    </label>
                  );
                })}
              </div>
            </section>

            <section className="entry" aria-labelledby="settings-categories">
              <h2 className="entry-head" id="settings-categories">
                <span className="entry-word">word cat·e·go·ries</span>
                <span className="entry-pos">plural noun</span>
              </h2>
              <span className="entry-def">
                : the kinds of words, and names of people and places, you are asked.
                With none ticked you get them all.
              </span>

              {categories.length === 0 ? (
                <span className="entry-note">The list of categories could not be loaded just now.</span>
              ) : (
                <div className="sense-list sense-list-wrap" role="group" aria-labelledby="settings-categories">
                  {categories.map(category => {
                    const key = category.groupKey || category.name || '';
                    const selected = settings.categories.includes(key);
                    return (
                      <label key={category.id} className={`sense ${selected ? 'is-selected' : ''}`}>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleCategory(key)}
                        />
                        <span className="sense-mark" aria-hidden="true">{selected ? '✓' : '·'}</span>
                        <span className="sense-label">{category.displayName}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              {settings.categories.length > 0 && (
                <div className="button-row">
                  <button className="text-button" onClick={() => change({ categories: [] })}>
                    untick all
                  </button>
                </div>
              )}
            </section>

            <section className="entry" aria-labelledby="settings-feedback">
              <h2 className="entry-head" id="settings-feedback">
                <span className="entry-word">feed·back</span>
                <span className="entry-ipa">/ˈfidˌbæk/</span>
                <span className="entry-pos">noun</span>
              </h2>
              <span className="entry-def">: what you hear and feel when you answer</span>

              <div className="sense-list" role="group" aria-labelledby="settings-feedback">
                <label className={`sense ${settings.soundEnabled ? 'is-selected' : ''}`}>
                  <input
                    type="checkbox"
                    checked={settings.soundEnabled}
                    onChange={(event) => {
                      change({ soundEnabled: event.target.checked });
                      // Let the player hear what they have just switched on
                      if (event.target.checked) giveFeedback('right');
                    }}
                  />
                  <span className="sense-mark" aria-hidden="true">{settings.soundEnabled ? '✓' : '·'}</span>
                  <span className="sense-label">sound</span>
                  <span className="sense-def">: a quiet tone for a right answer and another for a wrong one</span>
                </label>

                <label className={`sense ${settings.hapticsEnabled ? 'is-selected' : ''}`}>
                  <input
                    type="checkbox"
                    checked={settings.hapticsEnabled}
                    onChange={(event) => {
                      change({ hapticsEnabled: event.target.checked });
                      if (event.target.checked) giveFeedback('right');
                    }}
                  />
                  <span className="sense-mark" aria-hidden="true">{settings.hapticsEnabled ? '✓' : '·'}</span>
                  <span className="sense-label">vibration</span>
                  <span className="sense-def">: a short buzz on phones that support it</span>
                </label>
              </div>
            </section>

            {/* Installing the app and the daily reminder: shown only when they can do something */}
            <AppSettings />

            <section className="entry">
              <div className="button-row">
                <button className="text-button" onClick={() => change(DEFAULT_SETTINGS)}>
                  reset to defaults
                </button>
              </div>
              {!user && (
                <span className="entry-note">
                  You are playing as a guest, so these settings live on this device only.
                </span>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};

export default Settings;

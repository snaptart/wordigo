import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from './PageHeader';
import { useAuth } from '../hooks/useAuth';
import { useCountdown, formatClock } from '../hooks/useCountdown';
import { getCurrentGame, completeGame } from '../services/api';
import { localDeadline } from '../services/gameStart';
import { loadSettings, type Difficulty } from '../services/settings';
import { loadSprintChoice, saveSprintChoice, SPRINT_DURATIONS } from '../services/sprintChoice';
import type { ResumableGame } from '../types/index';

const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  adaptive: 'adaptive',
  easy: 'easy',
  less_easy: 'less easy',
  medium: 'medium',
  hard: 'hard',
  hardest: 'hardest',
};

const DIFFICULTY_ORDER: Difficulty[] = ['adaptive', 'easy', 'less_easy', 'medium', 'hard', 'hardest'];

/**
 * /sprint - choose how long and how hard, then race the clock. The clock
 * starts on the server the moment the game is made, so nothing is started
 * until the player says go.
 */
const SprintSetup: React.FC = () => {
  const navigate = useNavigate();
  const userId = useAuth().user?.id;

  const [choice, setChoice] = useState(loadSprintChoice);
  // The player's own difficulty setting: what a sprint uses unless they pick another here
  const [usualDifficulty, setUsualDifficulty] = useState<Difficulty>('adaptive');
  const [openSprint, setOpenSprint] = useState<{ game: ResumableGame; deadline: number | null } | null>(null);

  useEffect(() => {
    let cancelled = false;

    loadSettings(userId)
      .then(settings => {
        if (!cancelled) setUsualDifficulty(settings.defaultDifficulty);
      })
      .catch(() => undefined);

    // A sprint left by a refresh or the back button is still running
    getCurrentGame('sprint')
      .then(game => {
        if (!cancelled && game) setOpenSprint({ game, deadline: localDeadline(game.endsAt, game.serverNow) });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const secondsLeft = useCountdown(openSprint?.deadline ?? null, () => setOpenSprint(null));

  const difficulty = choice.difficulty ?? usualDifficulty;

  const change = (changes: Partial<typeof choice>) => {
    const next = { ...choice, ...changes };
    setChoice(next);
    saveSprintChoice(next);
  };

  const [isStarting, setIsStarting] = useState(false);

  const start = async () => {
    if (isStarting) return;
    setIsStarting(true);

    // The game screen carries on an open sprint if it finds one, so a sprint
    // still running is ended (and its score banked) before a new one starts
    if (openSprint) {
      await completeGame({ gameId: openSprint.game.gameId, reason: 'quit' }).catch(() => undefined);
    }

    navigate('/play/sprint', { state: { options: { durationSeconds: choice.durationSeconds, difficulty } } });
  };

  return (
    <div className="page">
      <PageHeader title="sprint" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">sprint</span>
            <span className="entry-ipa">/sprɪnt/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a race against the clock; three strikes and you're out</span>
          <span className="entry-note">
            Answer as many words as you can before time runs out. The game moves to the next
            word by itself. Your Word Categories and word length apply, as in an endless run.
          </span>

          {openSprint && secondsLeft !== null && secondsLeft > 0 && (
            <div className="button-row">
              <button className="text-button is-primary" onClick={() => navigate('/play/sprint')}>
                a sprint is running: {formatClock(secondsLeft)} left, {openSprint.game.sessionScore} pts. carry on →
              </button>
            </div>
          )}
        </section>

        <section className="entry" aria-labelledby="sprint-length">
          <h2 className="entry-head" id="sprint-length">
            <span className="entry-word entry-word-sub">length</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: how long the clock runs</span>

          <div className="sense-list" role="radiogroup" aria-labelledby="sprint-length">
            {SPRINT_DURATIONS.map((seconds, index) => {
              const selected = choice.durationSeconds === seconds;
              const minutes = seconds / 60;
              return (
                <label key={seconds} className={`sense ${selected ? 'is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="sprintLength"
                    value={seconds}
                    checked={selected}
                    onChange={() => change({ durationSeconds: seconds })}
                  />
                  <span className="sense-mark" aria-hidden="true">{selected ? '✓' : index + 1}</span>
                  <span className="sense-label">{minutes} {minutes === 1 ? 'minute' : 'minutes'}</span>
                </label>
              );
            })}
          </div>
        </section>

        <section className="entry" aria-labelledby="sprint-difficulty">
          <h2 className="entry-head" id="sprint-difficulty">
            <span className="entry-word entry-word-sub">dif·fi·cul·ty</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: how hard the words are; harder words score more</span>

          <div className="sense-list" role="radiogroup" aria-labelledby="sprint-difficulty">
            {DIFFICULTY_ORDER.map((value, index) => {
              const selected = difficulty === value;
              return (
                <label key={value} className={`sense ${selected ? 'is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="sprintDifficulty"
                    value={value}
                    checked={selected}
                    onChange={() => change({ difficulty: value })}
                  />
                  <span className="sense-mark" aria-hidden="true">{selected ? '✓' : index + 1}</span>
                  <span className="sense-label">{DIFFICULTY_LABELS[value]}</span>
                  {value === usualDifficulty && <span className="sense-def">: your usual setting</span>}
                </label>
              );
            })}
          </div>
        </section>

        <section className="entry">
          <div className="button-row">
            <button className="text-button is-primary" onClick={() => void start()} disabled={isStarting}>
              {openSprint && secondsLeft ? 'start a new sprint →' : 'start the clock →'}
            </button>
          </div>
          {openSprint && secondsLeft !== null && secondsLeft > 0 && (
            <span className="entry-note">Starting a new sprint ends the one that is running and banks its score.</span>
          )}
        </section>
      </main>
    </div>
  );
};

export default SprintSetup;

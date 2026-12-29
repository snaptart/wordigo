import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMenu } from '../hooks/useMenu';
import { useAuth } from '../hooks/useAuth';
import { prepareGame } from '../services/gameStart';
import { getCurrentGame, getDailyStatus, getPacks } from '../services/api';
import { needsPlacement } from '../services/placement';
import { track } from '../services/analytics';
import { localDeadline } from '../services/gameStart';
import { loadSettings, rememberedSettings, DEFAULT_SETTINGS, DIFFICULTY_LABELS, type Difficulty } from '../services/settings';
import { loadSprintChoice } from '../services/sprintChoice';
import { deviceKnownCount } from '../services/lexicon';
import {
  recallStart,
  rememberDaily,
  rememberOpenRun,
  rememberPacks,
  rememberSprint,
  type DailyNote,
  type OpenRunNote,
} from '../services/startMemory';
import type { PackSummary } from '../types/index';
import './StartScreen.css';

/**
 * How far through a themed run the player is: how many of its words they
 * know, which is to say the words whose last answer was right in their
 * lexicon. An account's count comes from the server; a guest's lexicon is on
 * this device, so it is counted here against the theme's words. Null when
 * neither is to hand yet (the card then gives the plain word count).
 */
function knownIn(pack: PackSummary, isGuest: boolean): number | null {
  if (!isGuest) return typeof pack.known === 'number' ? pack.known : null;
  return pack.senseIds ? deviceKnownCount(pack.senseIds) : null;
}

/** A difficulty as the bracket under a mode names it: "Hardest", "Less easy". Not known yet: an ellipsis. */
function difficultyName(difficulty: Difficulty | null): string {
  if (!difficulty) return '…';
  const label = DIFFICULTY_LABELS[difficulty];
  return label.charAt(0).toUpperCase() + label.slice(1);
}

const StartScreen: React.FC = () => {
  const navigate = useNavigate();
  const { toggleMenu } = useMenu();
  const userId = useAuth().user?.id;

  // Everything below starts from what this device last knew (services/startMemory.ts),
  // so the screen opens in its final shape; the server's answers then replace it in place.
  const [remembered] = useState(() => recallStart(userId));

  // A run left open by a refresh or the back button can be carried on
  const [openRun, setOpenRun] = useState<OpenRunNote | null>(remembered.openRun);
  // Where the player stands with today's challenge, and whether a sprint is running
  const [daily, setDaily] = useState<DailyNote | null>(remembered.daily);
  const [sprintRunning, setSprintRunning] = useState(remembered.sprintRunning);
  // Themed runs: games with a word list of their own
  const [packs, setPacks] = useState<PackSummary[]>(remembered.packs);
  // The player's difficulty setting. Null only for an account whose settings this device has never loaded.
  const [usualDifficulty, setUsualDifficulty] = useState<Difficulty | null>(
    () => rememberedSettings(userId)?.defaultDifficulty ?? null
  );
  // A sprint uses the difficulty last picked on its own page, if one was
  const [sprintPick] = useState(() => loadSprintChoice().difficulty);
  // A new player is offered five words to find their level first. Null until known.
  const [placementNeeded, setPlacementNeeded] = useState<boolean | null>(null);

  // Asking for it also wakes the server and the database while the player is
  // still reading the screen, so the game itself starts without that wait
  useEffect(() => {
    let cancelled = false;
    getCurrentGame('endless')
      .then(game => {
        // A run nobody has answered a word in is not "in progress"
        const run = game && game.wordsCompleted > 0
          ? { wordsCompleted: game.wordsCompleted, sessionScore: game.sessionScore }
          : null;
        rememberOpenRun(userId, run);
        if (!cancelled) setOpenRun(run);
      })
      .catch(() => undefined); // The card simply starts a new run

    getDailyStatus()
      .then(status => {
        const note: DailyNote = { date: status.date, state: status.state, score: status.result?.score ?? 0 };
        rememberDaily(userId, note);
        if (!cancelled) setDaily(note);
      })
      .catch(() => undefined); // The card still leads to the daily page

    getCurrentGame('sprint')
      .then(game => {
        rememberSprint(userId, game ? localDeadline(game.endsAt, game.serverNow) : null);
        if (!cancelled) setSprintRunning(!!game);
      })
      .catch(() => undefined);

    getPacks()
      .then(list => {
        rememberPacks(userId, list);
        if (!cancelled) setPacks(list);
      })
      .catch(() => undefined); // The start screen works without them

    // The settings give the difficulty named under each mode, and decide whether placement is offered
    loadSettings(userId)
      .catch(() => DEFAULT_SETTINGS)
      .then(settings => {
        if (!cancelled) setUsualDifficulty(settings.defaultDifficulty);
        return needsPlacement(userId, settings);
      })
      .then(needed => {
        if (!cancelled) setPlacementNeeded(needed);
      })
      .catch(() => {
        if (!cancelled) setPlacementNeeded(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  // The line under the daily challenge. Its place is kept even before anything
  // is known, so the rest of the page does not move when the answer arrives.
  const dailyLine = !daily
    ? null
    : daily.state === 'done'
      ? `played today: ${daily.score} pts. See the leaderboard →`
      : daily.state === 'playing'
        ? 'your game is running. Carry on →'
        : "today's challenge is waiting →";

  // Start fetching the game as soon as the player shows they are about to
  // pick it: the pointer reaches the card, it gets keyboard focus, or a finger
  // lands on it. By the time the click arrives the words are usually here.
  // (Not for a player about to be placed: their first game is not chosen yet.)
  const prepareEndless = () => {
    if (placementNeeded === false) prepareGame('endless', userId);
  };

  return (
    <div className="start-screen">
      <header className="start-screen-header">
        <div className="header-spacer"></div>

        <h1 className="app-title">de·find·able</h1>

        <button className="menu-button" onClick={toggleMenu} aria-label="Menu">
          <div className="hamburger-line"></div>
          <div className="hamburger-line"></div>
          <div className="hamburger-line"></div>
        </button>
      </header>

      <main className="start-screen-content">
        <button className="daily-challenge" onClick={() => navigate('/daily')}>
          <div className="mode-content dictionary-style">
            <span className="mode-word">dai·ly chal·lenge</span>
            <span className="mode-pronunciation">/ ˈdeɪli ˈtʃælɪndʒ /</span>
            <span className="mode-pos">noun phrase</span>
            <span className="mode-metadata">[MODE - Timed; DURATION - 2 minutes, COMPETITION - The entire planet]</span>
            <span className="mode-definition">: a unique game refreshed every day; compete with players worldwide for the best score</span>
            <span className="mode-resume" aria-hidden={dailyLine ? undefined : true}>
              {dailyLine ?? '\u00A0'}
            </span>
          </div>
        </button>

        <div className="game-modes">
          <button
            className="game-mode-card"
            onClick={() => {
              if (placementNeeded) track('placement', 'offered');
              navigate(placementNeeded ? '/placement' : '/play/endless');
            }}
            onPointerEnter={prepareEndless}
            onPointerDown={prepareEndless}
            onFocus={prepareEndless}
          >
            <div className="mode-content dictionary-style">
              <span className="mode-word">end·less</span>
              <span className="mode-pronunciation">/ ˈendləs /</span>
              <span className="mode-pos">adjective</span>
              <span className="mode-metadata">[MODE - Leisurely; DIFFICULTY - {difficultyName(usualDifficulty)}]</span>
              <span className="mode-definition">: play continuously with no time limit; three strikes and you're out</span>
              {openRun && (
                <span className="mode-resume">
                  run in progress: word {openRun.wordsCompleted + 1}, {openRun.sessionScore} pts. Carry on →
                </span>
              )}
            </div>
          </button>

          <button className="game-mode-card" onClick={() => navigate('/sprint')}>
            <div className="mode-content dictionary-style">
              <span className="mode-word">sprint</span>
              <span className="mode-pronunciation">/ sprɪnt /</span>
              <span className="mode-pos">noun</span>
              <span className="mode-metadata">[MODE - Timed; DURATION - 1, 2 or 5 minutes; DIFFICULTY - {difficultyName(sprintPick ?? usualDifficulty)}]</span>
              <span className="mode-definition">: race against the clock; three strikes and you're out</span>
              {sprintRunning && <span className="mode-resume">a sprint is running. Carry on →</span>}
            </div>
          </button>
        </div>

        {packs.length > 0 && (
          <section className="themed-runs" aria-labelledby="themed-runs-title">
            <h2 className="themed-runs-title" id="themed-runs-title">themed runs</h2>
            <p className="themed-runs-note">
              Up to twenty words on one theme, as the dictionary groups them, easiest first: the ones you have not
              met before the ones you have. Three strikes, as ever. A theme is complete when you know every word in it.
            </p>
            {packs.map(pack => {
              const known = knownIn(pack, !userId);
              const complete = known !== null && pack.words > 0 && known >= pack.words;
              return (
                <button
                  key={pack.key}
                  className={`themed-run ${complete ? 'is-complete' : ''}`}
                  // A pack that needs a subscription leads to the plan page instead. (None does while the plan gate is off.)
                  onClick={() => (pack.locked ? navigate('/plan') : navigate('/play/pack', { state: { options: { packKey: pack.key } } }))}
                >
                  <span className="mode-word themed-run-word">{pack.headword}</span>
                  <span className="mode-pos">{pack.pos}</span>
                  <span className="mode-metadata">
                    [{known === null
                      ? `${pack.words} WORDS`
                      : complete
                        ? `COMPLETE - ALL ${pack.words} KNOWN`
                        : `${known} OF ${pack.words} KNOWN`}
                    {pack.locked ? '; WITH A SUBSCRIPTION' : ''}]
                  </span>
                  <span className="mode-definition">: {pack.definition}</span>
                  {complete && (
                    <span className="mode-resume">
                      <span className="themed-run-mark" aria-hidden="true">✓</span> complete. Play it again as a refresher →
                    </span>
                  )}
                </button>
              );
            })}
          </section>
        )}
      </main>
    </div>
  );
};

export default StartScreen;

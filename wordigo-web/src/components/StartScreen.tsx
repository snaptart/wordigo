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
import { isComplete } from '../services/themes';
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
  // Themed runs: games with a word list of their own. They have a page to themselves (/themes);
  // the start screen says how many there are and how many the player has completed.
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

  // Themes whose every word the player knows (from their lexicon: see services/themes.ts)
  const completeThemes = packs.filter(pack => isComplete(pack, !userId)).length;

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

          {/* The themed runs have a page of their own. The card is always here: it is the way to that page,
              which says so itself if there is nothing to play. */}
          <button className="game-mode-card" onClick={() => navigate('/themes')}>
            <div className="mode-content dictionary-style">
              <span className="mode-word">themed runs</span>
              <span className="mode-pronunciation">/ ˈθiːmd ˈrʌnz /</span>
              <span className="mode-pos">plural noun</span>
              <span className="mode-metadata">
                [MODE - Leisurely; THEMES - {packs.length > 0 ? packs.length : '…'}
                {completeThemes > 0 ? `; COMPLETE - ${completeThemes}` : ''}]
              </span>
              <span className="mode-definition">: runs of up to twenty words on one theme, as the dictionary groups them; three strikes and you're out</span>
            </div>
          </button>
        </div>

      </main>
    </div>
  );
};

export default StartScreen;

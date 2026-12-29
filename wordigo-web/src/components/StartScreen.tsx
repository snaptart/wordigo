import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMenu } from '../hooks/useMenu';
import { useAuth } from '../hooks/useAuth';
import { prepareGame } from '../services/gameStart';
import { getCurrentGame, getDailyStatus, getPacks } from '../services/api';
import { needsPlacement } from '../services/placement';
import { track } from '../services/analytics';
import type { ResumableGame, DailyStatus, PackSummary } from '../types/index';
import './StartScreen.css';

const StartScreen: React.FC = () => {
  const navigate = useNavigate();
  const { toggleMenu } = useMenu();
  const userId = useAuth().user?.id;

  // A run left open by a refresh or the back button can be carried on
  const [openRun, setOpenRun] = useState<ResumableGame | null>(null);
  // Where the player stands with today's challenge, and whether a sprint is running
  const [daily, setDaily] = useState<DailyStatus | null>(null);
  const [sprintRunning, setSprintRunning] = useState(false);
  // Themed runs: games with a word list of their own
  const [packs, setPacks] = useState<PackSummary[]>([]);
  // A new player is offered five words to find their level first. Null until known.
  const [placementNeeded, setPlacementNeeded] = useState<boolean | null>(null);

  // Asking for it also wakes the server and the database while the player is
  // still reading the screen, so the game itself starts without that wait
  useEffect(() => {
    let cancelled = false;
    getCurrentGame('endless')
      .then(game => {
        // A run nobody has answered a word in is not "in progress"
        if (!cancelled) setOpenRun(game && game.wordsCompleted > 0 ? game : null);
      })
      .catch(() => undefined); // The card simply starts a new run

    getDailyStatus()
      .then(status => {
        if (!cancelled) setDaily(status);
      })
      .catch(() => undefined); // The card still leads to the daily page

    getCurrentGame('sprint')
      .then(game => {
        if (!cancelled) setSprintRunning(!!game);
      })
      .catch(() => undefined);

    getPacks()
      .then(list => {
        if (!cancelled) setPacks(list);
      })
      .catch(() => undefined); // The start screen works without them

    needsPlacement(userId)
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
            {daily && (
              <span className="mode-resume">
                {daily.state === 'done'
                  ? `played today: ${daily.result?.score ?? 0} pts. See the leaderboard →`
                  : daily.state === 'playing'
                    ? 'your game is running. Carry on →'
                    : "today's challenge is waiting →"}
              </span>
            )}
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
              <span className="mode-metadata">[MODE - Leisurely; DIFFICULTY - Player choice, Adaptive]</span>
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
              <span className="mode-metadata">[MODE - Timed; DURATION - 1, 2 or 5 minutes; DIFFICULTY - Player choice, Adaptive]</span>
              <span className="mode-definition">: race against the clock; three strikes and you're out</span>
              {sprintRunning && <span className="mode-resume">a sprint is running. Carry on →</span>}
            </div>
          </button>
        </div>

        {packs.length > 0 && (
          <section className="themed-runs" aria-labelledby="themed-runs-title">
            <h2 className="themed-runs-title" id="themed-runs-title">themed runs</h2>
            <p className="themed-runs-note">
              Twenty words on one theme, as the dictionary groups them, easiest first. Three strikes, as ever.
            </p>
            {packs.map(pack => (
              <button
                key={pack.key}
                className="themed-run"
                // A pack that needs a subscription leads to the plan page instead. (None does while the plan gate is off.)
                onClick={() => (pack.locked ? navigate('/plan') : navigate('/play/pack', { state: { options: { packKey: pack.key } } }))}
              >
                <span className="mode-word themed-run-word">{pack.headword}</span>
                <span className="mode-pos">{pack.pos}</span>
                <span className="mode-metadata">[{pack.words} WORDS{pack.locked ? '; WITH A SUBSCRIPTION' : ''}]</span>
                <span className="mode-definition">: {pack.definition}</span>
              </button>
            ))}
          </section>
        )}
      </main>
    </div>
  );
};

export default StartScreen;

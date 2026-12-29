import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMenu } from '../hooks/useMenu';
import { useAuth } from '../hooks/useAuth';
import { prepareGame } from '../services/gameStart';
import { getCurrentGame, getDailyStatus } from '../services/api';
import type { ResumableGame, DailyStatus } from '../types/index';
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

    return () => {
      cancelled = true;
    };
  }, []);

  // Start fetching the game as soon as the player shows they are about to
  // pick it: the pointer reaches the card, it gets keyboard focus, or a finger
  // lands on it. By the time the click arrives the words are usually here.
  const prepareEndless = () => prepareGame('endless', userId);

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
            onClick={() => navigate('/play/endless')}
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
      </main>
    </div>
  );
};

export default StartScreen;

import React, { useState } from 'react';
import {
  EXTRA_COLLECTIONS,
  getExtraCollections,
  setExtraCollections,
} from '../services/collections';
import type { ExtraCollection } from '../services/collections';
import './StartScreen.css';

interface StartScreenProps {
  onSelectMode: (mode: 'endless' | 'sprint' | 'categories' | 'daily') => void;
  onMenuClick: () => void;
}

const StartScreen: React.FC<StartScreenProps> = ({
  onSelectMode,
  onMenuClick
}) => {
  // Optional question sets, remembered in this browser for the next game
  const [extras, setExtras] = useState<ExtraCollection[]>(getExtraCollections);

  const toggleExtra = (id: ExtraCollection) => {
    const next = extras.includes(id)
      ? extras.filter((extra) => extra !== id)
      : [...extras, id];
    setExtras(next);
    setExtraCollections(next);
  };

  return (
    <div className="start-screen">
      <header className="start-screen-header">
        <div className="header-spacer"></div>

        <h1 className="app-title">de·find·able</h1>

        <button
          className="menu-button"
          onClick={onMenuClick}
          aria-label="Menu"
        >
          <div className="hamburger-line"></div>
          <div className="hamburger-line"></div>
          <div className="hamburger-line"></div>
        </button>
      </header>

      <main className="start-screen-content">
        <button
          className="daily-challenge daily-challenge-disabled"
          disabled
        >
          <div className="mode-content dictionary-style">
            <span className="mode-word">dai·ly chal·lenge</span>
            <span className="mode-pronunciation">/ ˈdeɪli ˈtʃælɪndʒ /</span>
            <span className="mode-pos">noun phrase</span>
            <span className="mode-metadata">[MODE - Timed; DURATION - 2 minutes, COMPETITION - The entire planet]</span>
            <span className="mode-definition">: a unique game refreshed every day; compete with players worldwide for the best score</span>
          </div>
        </button>

        <div className="game-modes">
          <button
            className="game-mode-card"
            onClick={() => onSelectMode('endless')}
          >
            <div className="mode-content dictionary-style">
              <span className="mode-word">end·less</span>
              <span className="mode-pronunciation">/ ˈendləs /</span>
              <span className="mode-pos">adjective</span>
              <span className="mode-metadata">[MODE - Leisurely; DIFFICULTY - Player choice, Adaptive]</span>
              <span className="mode-definition">: play continuously with no time limit; three strikes and you're out</span>
            </div>
          </button>

          <button
            className="game-mode-card game-mode-disabled"
            disabled
          >
            <div className="mode-content dictionary-style">
              <span className="mode-word">sprint</span>
              <span className="mode-pronunciation">/ sprɪnt /</span>
              <span className="mode-pos">noun</span>
              <span className="mode-metadata">[MODE - Timed; DURATION - Player choice; DIFFICULTY - Player choice, Adaptive]</span>
              <span className="mode-definition">: race against the clock; three strikes and you're out</span>
            </div>
          </button>
        </div>

        <section className="extras" aria-labelledby="extras-heading">
          <div className="mode-content dictionary-style">
            <span className="mode-word" id="extras-heading">ex·tras</span>
            <span className="mode-pronunciation">/ ˈekstrəz /</span>
            <span className="mode-pos">plural noun</span>
            <span className="mode-definition">: names to mix in with the ordinary words; off unless you switch them on</span>
          </div>

          <div className="extras-options">
            {EXTRA_COLLECTIONS.map((collection) => {
              const isOn = extras.includes(collection.id);
              return (
                <button
                  key={collection.id}
                  type="button"
                  role="switch"
                  aria-checked={isOn}
                  className={`extra-toggle ${isOn ? 'extra-toggle-on' : ''}`}
                  onClick={() => toggleExtra(collection.id)}
                >
                  <span className="extra-toggle-mark" aria-hidden="true">{isOn ? '✓' : ''}</span>
                  <span className="extra-toggle-text">
                    <span className="extra-toggle-label">{collection.label}</span>
                    <span className="extra-toggle-description">{collection.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
};

export default StartScreen;

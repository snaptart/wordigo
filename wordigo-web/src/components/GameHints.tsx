import { useState } from 'react';
import { hasSeenGameHints, markGameHintsSeen } from '../services/firstUse';
import './GameHints.css';

interface GameHintsProps {
  /** Guests have no winnow hints and no all-time total */
  isGuest: boolean;
}

/**
 * A note shown during a player's first game on this device, explaining the
 * controls that are not self-evident: the score, "divulge", "winnow" and the
 * two rows of dots. It sits above the footer without covering the question
 * and stays until it is dismissed, once.
 */
export default function GameHints({ isGuest }: GameHintsProps) {
  const [visible, setVisible] = useState(() => !hasSeenGameHints());

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    markGameHintsSeen();
  };

  return (
    <aside className="game-hints" aria-label="How the game screen works">
      <dl className="game-hints-list">
        <div>
          <dt>score</dt>
          <dd>
            top right: {isGuest ? 'the points this run has earned' : 'this run / all time'}. Harder words and
            longer streaks are worth more.
          </dd>
        </div>
        <div>
          <dt>divulge</dt>
          <dd>shows the answer. The word then scores nothing, but it is not a strike.</dd>
        </div>
        <div>
          <dt>winnow</dt>
          <dd>
            {isGuest
              ? 'removes a wrong definition. It needs an account.'
              : "removes a wrong definition, for a quarter of the word's points."}
          </dd>
        </div>
        <div>
          <dt>
            <span className="game-hints-dot game-hints-dot-strike" aria-hidden="true" /> red dots
          </dt>
          <dd>your strikes. The third wrong answer ends the run.</dd>
        </div>
        {!isGuest && (
          <div>
            <dt>
              <span className="game-hints-dot game-hints-dot-hint" aria-hidden="true" /> blue dots
            </dt>
            <dd>the winnow hints you have left. A right answer earns one back.</dd>
          </div>
        )}
      </dl>
      <button className="text-button is-primary game-hints-dismiss" onClick={dismiss}>
        got it
      </button>
    </aside>
  );
}

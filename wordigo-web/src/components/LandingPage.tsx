import React, { useEffect, useState } from 'react';
import { getCurrentGame } from '../services/api';
import './LandingPage.css';
import efTab from '../assets/EF-Tab.png';

interface LandingPageProps {
  onStart: () => void;
}

// Hardcoded entry for "definable"
const DEFINABLE_WORD = {
  word: 'de·find·able',
  ipa: '/dɪˈfaɪndəbəɫ/',
  posName: 'noun',
  correctDefinition: 'a highly addictive online dictionary game'
};

// Decoy definitions for the front page. They ship with the app so the first
// screen appears instantly and never depends on the API being awake.
const DECOY_DEFINITIONS = [
  'a small flat-bottomed boat moved along a river with a pole',
  'the hard outer covering of a seed or nut',
  'a craftsman who makes and repairs wooden barrels',
  'a long narrow inlet of the sea between steep cliffs',
  'the soft, wavering light of a candle seen from a distance',
  'a heavy woollen cloth with a raised, felted surface',
  'a person who studies the origin and history of words',
  'the fine dust carried from one flower to another by bees',
  'a low wall built along the edge of a roof or bridge',
  'a stringed instrument played by plucking with a quill',
  'the short period of fading light after the sun has set',
  'a tool with a curved blade for cutting grass or grain',
  'a narrow ridge of sand built up by tides at a river mouth',
  'a sweet paste of ground almonds and sugar',
  'the part of a river where the current runs fastest',
  'a formal statement given under oath before a court',
  'a small enclosed field where horses are kept or exercised',
  'the dry husks separated from grain by threshing',
  'a bird of the crow family noted for collecting bright objects',
  'a covered walk with arches along one or both sides',
  'the metal frame that holds the wick of an oil lamp',
  'a traveller who makes a long journey to a sacred place',
  'the thin layer of ice that forms on roads after freezing rain',
  'a knot used to shorten a rope without cutting it',
  'the keeper of the records in a medieval monastery',
  'a wind that blows steadily toward the equator',
  'a shallow dish in which a plant pot is stood',
  'the right to graze animals on common land',
  'a short tale meant to teach a moral lesson',
  'the curved upper surface of a liquid in a narrow tube',
  'a loose sleeveless garment worn over armour',
  'the smallest pig in a litter',
  'a ring of light seen around the moon in misty weather',
  'a clerk who copies documents out by hand',
  'the hollow in a hillside where a stream begins',
  'a brass instrument with a slide for changing its pitch',
];

const randomIndex = (length: number, except?: number): number => {
  if (length <= 1) return 0;
  let index = Math.floor(Math.random() * length);
  if (index === except) {
    index = (index + 1) % length;
  }
  return index;
};

const LandingPage: React.FC<LandingPageProps> = ({ onStart }) => {
  const [decoyIndex, setDecoyIndex] = useState(() => randomIndex(DECOY_DEFINITIONS.length));
  // 0 = correct definition first, 1 = decoy first
  const [defOrder, setDefOrder] = useState(() => Math.floor(Math.random() * 2));
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [showFeedback, setShowFeedback] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);

  // Wake the server and the database while the visitor reads this page: the
  // first request after a quiet spell is the slow one, and this way it is not
  // the one that starts their game. The answer itself is not needed.
  useEffect(() => {
    void getCurrentGame('endless').catch(() => undefined);
  }, []);

  const handleDefinitionClick = (index: number) => {
    if (showFeedback) return; // Already answered

    setSelectedIndex(index);
    setShowFeedback(true);

    // If correct answer, wait a moment then navigate to start
    if (index === defOrder) {
      setTimeout(() => {
        setIsFadingOut(true);
      }, 1200); // Start fade out after 1.2s

      setTimeout(() => {
        onStart();
      }, 1500); // Navigate after 1.5s total
    }
    // If incorrect, show "next word" button (no auto-navigation)
  };

  const handleNextWord = () => {
    // Reset state and offer a different decoy
    setSelectedIndex(null);
    setShowFeedback(false);
    setDecoyIndex((current) => randomIndex(DECOY_DEFINITIONS.length, current));
    setDefOrder(Math.floor(Math.random() * 2));
  };

  // Arrange definitions based on defOrder
  const decoy = DECOY_DEFINITIONS[decoyIndex];
  const definitions = defOrder === 0
    ? [DEFINABLE_WORD.correctDefinition, decoy]
    : [decoy, DEFINABLE_WORD.correctDefinition];

  return (
    <div className={`landing-page ${isFadingOut ? 'fade-out' : ''}`}>
      {/* Dictionary Tab */}
      <div className="dictionary-tab">
        <img src={efTab} alt="" />
      </div>
      <div className="landing-content">
        {/* Word Display */}
        <div className="landing-word-display">
          <div className="word-headword-line">
            <span className="word-text">{DEFINABLE_WORD.word}</span>
            <span className="word-pronunciation">{DEFINABLE_WORD.ipa}</span>
            <span className="word-pos">{DEFINABLE_WORD.posName}</span>
          </div>
        </div>

        {/* Definition Buttons */}
        <div className="landing-definitions">
          {definitions.map((definition, index) => {
            const isCorrect = index === defOrder;
            const isSelected = selectedIndex === index;
            const showCorrect = showFeedback && isCorrect;
            const showIncorrect = showFeedback && isSelected && !isCorrect;

            return (
              <button
                key={`${decoyIndex}-${index}`}
                className={`landing-definition-button ${showCorrect ? 'correct' : ''} ${showIncorrect ? 'incorrect' : ''}`}
                onClick={() => handleDefinitionClick(index)}
                disabled={showFeedback}
              >
                <div className="definition-content">
                  <span className="definition-text">
                    {/* Right and wrong are marked with a symbol, not colour alone */}
                    {showCorrect && (
                      <span className="answer-mark">
                        <span aria-hidden="true">✓</span>
                        <span className="visually-hidden">Correct: </span>
                      </span>
                    )}
                    {showIncorrect && (
                      <span className="answer-mark">
                        <span aria-hidden="true">✗</span>
                        <span className="visually-hidden">Incorrect: </span>
                      </span>
                    )}
                    : {definition}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Next Word Button or Prompt - show prompt initially, button after wrong answer */}
        {!showFeedback ? (
          <p className="choose-prompt">(choose a definition!)</p>
        ) : selectedIndex !== null && selectedIndex !== defOrder ? (
          <button className="next-word-button" onClick={handleNextWord}>
            next word →
          </button>
        ) : null}
      </div>
    </div>
  );
};

export default LandingPage;

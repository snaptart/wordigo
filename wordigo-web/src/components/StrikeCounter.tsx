import './StrikeCounter.css';

interface StrikeCounterProps {
  strikes: number;
  hintsRemaining?: number;
  currentWord?: number;
  totalWords?: number;
  /** The entries for this word were shown before it was answered, so it scores nothing */
  divulged?: boolean;
  onDivulge?: () => void;
  divulgeDisabled?: boolean;
  onWinnow?: () => void;
  winnowDisabled?: boolean;
  /** Placement has no strikes: its dots are left out */
  showStrikes?: boolean;
  /** The strikes that end the game: three, or four with a spare one */
  strikeLimit?: number;
}

export default function StrikeCounter({
  strikes,
  hintsRemaining = 0,
  currentWord,
  totalWords,
  divulged,
  onDivulge,
  divulgeDisabled,
  onWinnow,
  winnowDisabled,
  showStrikes = true,
  strikeLimit = 3,
}: StrikeCounterProps) {
  return (
    <div className="strike-counter">
      {currentWord !== undefined && (
        <div className="word-progress">
          {totalWords !== undefined
            ? `word ${currentWord} / ${totalWords}`
            : `word ${currentWord}`
          }
        </div>
      )}
      <div className="button-group">
        {onDivulge && (
          <button
            onClick={onDivulge}
            className={`metadata-toggle-button ${divulged ? 'active' : ''}`}
            disabled={divulgeDisabled}
          >
            {divulged ? 'ineligible' : 'divulge'}
          </button>
        )}
        {onWinnow && (
          <button
            className="winnow-button"
            onClick={onWinnow}
            disabled={winnowDisabled}
          >
            winnow
          </button>
        )}
      </div>
      <div className="strike-section">
        {/* Hint dots (blue) - only show if hints are available */}
        {hintsRemaining > 0 && (
          <div className="hint-dots" role="img" aria-label={`${hintsRemaining} of 3 hints left`}>
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className={`hint-dot ${index < hintsRemaining ? 'active' : ''}`}
              />
            ))}
          </div>
        )}
        {/* Strike dots (red) */}
        {showStrikes && (
          <div className="strike-dots" role="img" aria-label={`${strikes} of ${strikeLimit} strikes`}>
            {Array.from({ length: strikeLimit }, (_, index) => index).map((index) => (
              <div
                key={index}
                className={`strike-dot ${index < strikes ? 'active' : ''}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

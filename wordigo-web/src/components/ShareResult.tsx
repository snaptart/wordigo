import { useState } from 'react';
import './Daily.css';

interface ShareResultProps {
  /** The text to share: the score and a row of squares, with none of the day's words in it */
  text: string;
}

/**
 * A daily result to pass on. It shows how the game went (a square per answer)
 * without naming a word, so it spoils nothing for someone yet to play.
 */
export default function ShareResult({ text }: ShareResultProps) {
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      // No clipboard access (an old browser, or a page not served securely):
      // the text is on screen to be selected by hand
      setCopied('failed');
    }
  };

  const share = async () => {
    try {
      await navigator.share({ text });
    } catch {
      // The player closed the share sheet: nothing to do
    }
  };

  return (
    <div className="share-result">
      <pre className="share-text" aria-label="Your result, ready to share">{text}</pre>
      <div className="button-row">
        <button className="text-button is-primary" onClick={() => void copy()}>
          {copied === 'yes' ? 'copied ✓' : 'copy result'}
        </button>
        {canShare && (
          <button className="text-button" onClick={() => void share()}>share…</button>
        )}
      </div>
      <span className="entry-note" role="status" aria-live="polite">
        {copied === 'failed'
          ? "Couldn't copy it for you: select the text above and copy it by hand."
          : 'It names none of the words, so it spoils nothing.'}
      </span>
    </div>
  );
}

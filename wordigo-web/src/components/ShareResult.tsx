import { useState } from 'react';
import './Daily.css';

interface ShareResultProps {
  /** The text to share */
  text: string;
  /** A line under the buttons saying what is, and is not, in the text */
  note?: string;
}

/**
 * Something of the player's to pass on: a daily result (the score and a
 * square per answer, with none of the day's words in it), or their estimated
 * vocabulary. Copies it, or hands it to the device's share sheet.
 */
export default function ShareResult({ text, note = 'It names none of the words, so it spoils nothing.' }: ShareResultProps) {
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
      <pre className="share-text" aria-label="Ready to share">{text}</pre>
      <div className="button-row">
        <button className="text-button is-primary" onClick={() => void copy()}>
          {copied === 'yes' ? 'copied ✓' : 'copy'}
        </button>
        {canShare && (
          <button className="text-button" onClick={() => void share()}>share…</button>
        )}
      </div>
      <span className="entry-note" role="status" aria-live="polite">
        {copied === 'failed'
          ? "Couldn't copy it for you: select the text above and copy it by hand."
          : note}
      </span>
    </div>
  );
}

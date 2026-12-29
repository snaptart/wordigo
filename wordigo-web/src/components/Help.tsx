import React, { useState } from 'react';
import PageHeader from './PageHeader';
import { resetGameHints } from '../services/firstUse';

interface HelpProps {
  onBack: () => void;
  onMenuClick: () => void;
}

/** How the game works, set out as dictionary entries. */
const Help: React.FC<HelpProps> = ({ onBack, onMenuClick }) => {
  const [hintsReset, setHintsReset] = useState(false);

  return (
    <div className="page">
      <PageHeader title="help" onBack={onBack} onMenuClick={onMenuClick} />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">play</span>
            <span className="entry-ipa">/ˈpleɪ/</span>
            <span className="entry-pos">verb</span>
          </h2>
          <span className="entry-def">
            : to be shown a word and four definitions, and to pick the one that is right
          </span>
          <div className="prose">
            <p>
              Three of the definitions belong to other words. After you answer, each definition
              shows the word it really belongs to, and the right one shows an example and its synonyms.
            </p>
            <p>
              A wrong answer is a <strong>strike</strong>. Three strikes end the run. In an endless run
              there is no clock: take as long as you like.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">score</span>
            <span className="entry-ipa">/ˈskɔɹ/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: the points a run has earned; the number at the top right</span>
          <div className="prose">
            <p>
              Every word has a difficulty level from 1 to 5. A right answer is worth
              10 points per level, so 10 for the easiest words and 50 for the hardest.
            </p>
            <p>
              Each right answer in a row adds 1 more point per level to the next word, up to
              double. A wrong answer starts the streak again.
            </p>
            <p>
              With an account the score shows as <em>this run / all time</em>, and every run you
              finish is added to your all-time total.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">win·now</span>
            <span className="entry-ipa">/ˈwɪnoʊ/</span>
            <span className="entry-pos">verb</span>
          </h2>
          <span className="entry-def">: to remove one wrong definition from the four</span>
          <div className="prose">
            <p>
              Each use costs a quarter of that word's points. You hold up to three (the blue
              dots), and every right answer gives one back. Winnowing needs an account.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">di·vulge</span>
            <span className="entry-ipa">/daɪˈvəɫdʒ/</span>
            <span className="entry-pos">verb</span>
          </h2>
          <span className="entry-def">: to show which word each definition belongs to before you answer</span>
          <div className="prose">
            <p>
              This gives the answer away, so the word scores nothing and your streak ends.
              It is not a strike. Use it when you would rather learn the word than guess.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">dots</span>
            <span className="entry-pos">plural noun</span>
          </h2>
          <span className="entry-def">: the two rows at the bottom right of the game</span>
          <div className="prose">
            <p>
              <strong>Blue</strong> dots are the winnow hints you have left.{' '}
              <strong>Red</strong> dots are your strikes: when the third fills in, the run is over.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">end run</span>
            <span className="entry-pos">verb phrase</span>
          </h2>
          <span className="entry-def">: to stop while you are ahead</span>
          <div className="prose">
            <p>
              The button at the top left banks the points you have and shows your results.
              Closing the page mid-run banks them too.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">key·board</span>
            <span className="entry-ipa">/ˈkiˌbɔɹd/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a faster way to play, if you have one</span>
          <div className="prose">
            <p>
              <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> pick a definition.{' '}
              <kbd>Enter</kbd> or <kbd>Space</kbd> goes to the next word.{' '}
              <kbd>W</kbd> winnows, <kbd>D</kbd> divulges, and <kbd>Esc</kbd> ends the run.
            </p>
          </div>
        </section>

        <section className="entry">
          <span className="entry-note">
            The first time you played, a short note explained the buttons and dots.
          </span>
          <div className="button-row">
            <button
              className="text-button"
              onClick={() => {
                resetGameHints();
                setHintsReset(true);
              }}
              disabled={hintsReset}
            >
              {hintsReset ? 'it will show in your next game' : 'show that note again'}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};

export default Help;

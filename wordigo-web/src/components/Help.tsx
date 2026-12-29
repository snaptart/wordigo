import React, { useState } from 'react';
import PageHeader from './PageHeader';
import { resetGameHints } from '../services/firstUse';

/** How the game works, set out as dictionary entries. */
const Help: React.FC = () => {
  const [hintsReset, setHintsReset] = useState(false);

  return (
    <div className="page">
      <PageHeader title="help" />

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
              Most questions are like that. Some turn it round: a definition and four words to
              choose from; a word and four words, one of which means the opposite; or, at the harder
              levels, a word and four definitions of which three really are meanings of it and you
              pick the one that is not. Each says what it is asking.
            </p>
            <p>
              A wrong answer is a <strong>strike</strong>. Three strikes end the run. In an endless run
              there is no clock: take as long as you like, and come back to it later if you want.
              A run you leave stays open until you end it.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">sprint</span>
            <span className="entry-ipa">/sprɪnt/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a race against the clock: one, two or five minutes</span>
          <div className="prose">
            <p>
              You pick the length and the difficulty, and the clock starts when the first word appears.
              The game moves to the next word by itself, three strikes still end it, and your
              Word Categories apply. The clock is kept by the server, so it keeps running if you
              leave the page, and an answer sent after time is up does not count.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">dai·ly chal·lenge</span>
            <span className="entry-ipa">/ˈdeɪli ˈtʃælɪndʒ/</span>
            <span className="entry-pos">noun phrase</span>
          </h2>
          <span className="entry-def">: one two-minute game a day, the same for everyone</span>
          <div className="prose">
            <p>
              Everybody gets the same words in the same order, starting easy and getting harder.
              There are no hints, your settings are set aside, and you get one go. A new challenge
              starts at midnight UTC.
            </p>
            <p>
              Guests can play. Scores from players with an account go on the day's leaderboard.
              Afterwards you can copy your result to share: it shows how each answer went without
              naming a word.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">risk</span>
            <span className="entry-ipa">/ˈrɪsk/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a harder word, offered now and then in an endless run for triple points</span>
          <div className="prose">
            <p>
              You are told its level before you see it. Take it and it is a word like any other, worth
              three times as much, with a strike if you miss. Pass and it is gone, at no cost.
            </p>
          </div>
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">lex·i·con</span>
            <span className="entry-ipa">/ˈlɛksɪˌkɑn/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: every word you have met, and whether you knew it</span>
          <div className="prose">
            <p>
              It is in the menu. With an account it is kept with the account; as a guest it is kept on
              your device. Once you have answered thirty words it also gives a rough estimate of how
              many of the game's words you know.
            </p>
            <p>
              A new player is offered <strong>placement</strong> first: five words, one from each level,
              to find where to start. And your all-time points earn a <strong>rank</strong>, from
              neophyte upward, shown on your profile and with your results.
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
              Leaving the page does not end an endless run: it is there to carry on when you come back.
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
              <kbd>Enter</kbd> or <kbd>Space</kbd> goes to the next word (in a timed game, without waiting).{' '}
              <kbd>W</kbd> winnows, <kbd>D</kbd> divulges, and <kbd>Esc</kbd> ends the run.
              When a risk word is offered, <kbd>T</kbd> takes it and <kbd>P</kbd> passes.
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

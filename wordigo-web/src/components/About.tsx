import React from 'react';
import PageHeader from './PageHeader';

/** What the game is and where its words come from. */
const About: React.FC = () => (
  <div className="page">
    <PageHeader title="a·bout" />

    <main className="page-main">
      <section className="entry">
        <h2 className="entry-head">
          <span className="entry-word">de·find·able</span>
          <span className="entry-ipa">/dɪˈfaɪndəbəɫ/</span>
          <span className="entry-pos">noun</span>
        </h2>
        <span className="entry-def">: a highly addictive online dictionary game</span>
        <div className="prose">
          <p>
            You are given a word and four definitions. One is right. The other three are real
            definitions of other words, chosen to be as tempting as the difficulty allows: at the
            easy end they are about something else entirely, and at the hard end they belong to
            the word's nearest neighbours.
          </p>
          <p>
            Play as a guest, or open an account to keep your score, your hints and your history.
          </p>
        </div>
      </section>

      <section className="entry">
        <h2 className="entry-head">
          <span className="entry-word">sour·ces</span>
          <span className="entry-ipa">/ˈsɔɹsɪz/</span>
          <span className="entry-pos">plural noun</span>
        </h2>
        <span className="entry-def">: where the words, definitions and pronunciations come from</span>
        <div className="prose">
          <p>
            Words, definitions, example sentences and the links between meanings are from{' '}
            <a href="https://wordnet.princeton.edu/" target="_blank" rel="noreferrer">WordNet</a>:
            Princeton University, “About WordNet.” WordNet. Princeton University, 2010.
          </p>
          <p>
            Syllable counts are from the{' '}
            <a href="http://www.speech.cs.cmu.edu/cgi-bin/cmudict" target="_blank" rel="noreferrer">
              CMU Pronouncing Dictionary
            </a>
            , Carnegie Mellon University.
          </p>
          <p>
            WordNet 3.0 Copyright 2006 by Princeton University. All rights reserved. It is provided
            “as is”, and Princeton University makes no representations or warranties, express or
            implied. This game is not endorsed by Princeton University.
          </p>
          <p>
            The Carnegie Mellon Pronouncing Dictionary is Copyright 1993–2015 Carnegie Mellon
            University, and is used here with thanks to the many volunteers who built it. The
            phonetic (IPA) transcriptions are from the ipa-dict project (MIT licence, © 2016
            dohliam), which builds on cmudict-ipa (MIT licence, © 2016 Lingliang Zhang) and
            syllabify (© 2012–2013 Kyle Gorman).
          </p>
          <p>
            The full notices are in the file THIRD_PARTY_NOTICES.md that comes with the game's source.
          </p>
        </div>
      </section>

      <section className="entry">
        <h2 className="entry-head">
          <span className="entry-word">pri·va·cy</span>
          <span className="entry-ipa">/ˈpraɪvəsi/</span>
          <span className="entry-pos">noun</span>
        </h2>
        <span className="entry-def">: what the game keeps, and what it does not</span>
        <div className="prose">
          <p>
            As a guest, your settings, your lexicon and your progress are kept on your device and
            nowhere else. With an account, your games and the words you met are kept with it, and
            your username and points appear on the leaderboards.
          </p>
          <p>
            The game counts how often things happen (a sprint started, a page opened), as a
            running total per day. Nothing about you goes with a count: no account, no device, no
            address. There is no advertising or tracking script from anyone else.
          </p>
        </div>
      </section>
    </main>
  </div>
);

export default About;

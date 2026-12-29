import React from 'react';
import PageHeader from './PageHeader';

interface AboutProps {
  onBack: () => void;
  onMenuClick: () => void;
}

/** What the game is and where its words come from. */
const About: React.FC<AboutProps> = ({ onBack, onMenuClick }) => (
  <div className="page">
    <PageHeader title="a·bout" onBack={onBack} onMenuClick={onMenuClick} />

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
        </div>
      </section>
    </main>
  </div>
);

export default About;

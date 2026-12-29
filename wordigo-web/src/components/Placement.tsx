import React from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from './PageHeader';
import { useAuth } from '../hooks/useAuth';
import { markPlaced } from '../services/placement';
import { track } from '../services/analytics';

/**
 * /placement - offered to a new player before their first endless run: five
 * words that find their level, or skip and start in the middle.
 */
const Placement: React.FC = () => {
  const navigate = useNavigate();
  const userId = useAuth().user?.id;

  const skip = () => {
    // Remembered, so the offer is not made again
    markPlaced(userId);
    track('placement', 'skipped');
    navigate('/play/endless', { replace: true });
  };

  return (
    <div className="page">
      <PageHeader title="place·ment" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">place·ment</span>
            <span className="entry-ipa">/ˈpleɪsmənt/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: five words to find your level, before your first run</span>
          <span className="entry-note">
            One word from each of the five levels, easiest first. There are no strikes and no
            hints, and nothing is scored: every word you know starts you one level higher, so you
            are not handed easy words for your first twenty. After that the game follows how you
            are doing, moving up or down every few words.
          </span>

          <div className="button-row">
            <button className="text-button is-primary" onClick={() => navigate('/play/placement', { replace: true })}>
              find my level →
            </button>
            <button className="text-button" onClick={skip}>
              skip
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};

export default Placement;

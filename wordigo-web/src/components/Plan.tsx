import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import PageHeader from './PageHeader';
import { getPlan, startCheckout, errorMessage } from '../services/api';
import type { PlanSummary } from '../types/index';

const FEATURE_NAMES: Record<string, string> = {
  review: 'review of the words you missed',
  full_stats: 'personal bests and the calendar of days played',
  daily_archive: "earlier days' daily leaderboards",
  themed_lists: 'themed runs and word-list packs',
  classroom: 'classes, with a teacher’s view of progress',
};

/**
 * /plan - the player's plan, what an optional subscription covers, and what
 * (if anything) is for sale. While the plan gate is off, everything listed
 * here is free and the page says so; nothing can be bought unless the server
 * has payments set up.
 */
const Plan: React.FC = () => {
  const [params] = useSearchParams();
  const justPaid = params.get('paid');

  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [buying, setBuying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPlan()
      .then(loaded => {
        if (!cancelled) setPlan(loaded);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Payment happens on the provider's own page: the player is sent there and comes back
  const buy = async (product: 'subscription' | 'hints') => {
    if (buying) return;
    setBuying(product);
    setError(null);

    try {
      window.location.assign(await startCheckout(product));
    } catch (err) {
      setError(errorMessage(err, "Couldn't open the payment page. Nothing has been charged."));
      setBuying(null);
    }
  };

  return (
    <div className="page">
      <PageHeader title="sub·scrip·tion" />

      <main className="page-main">
        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word">sub·scrip·tion</span>
            <span className="entry-ipa">/səbˈskrɪpʃən/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: an optional way to support the game, for the features that help you learn</span>

          {loadFailed ? (
            <p className="page-status is-error" role="alert">Couldn't load your plan. Check your connection and try again.</p>
          ) : !plan ? (
            <p className="page-status" role="status">loading…</p>
          ) : (
            <>
              {justPaid && (
                <p className="page-status is-success" role="status">
                  Thank you. Your payment is being confirmed; it shows here within a minute.
                </p>
              )}

              <span className="entry-meta">
                [PLAN - {plan.active ? plan.plan : 'free'}; HINT CREDITS - {plan.hintCredits}]
              </span>

              {!plan.gateOn && (
                <span className="entry-note">
                  Everything below is free for everyone at the moment. Nothing in the game is locked.
                </span>
              )}

              <ul className="plan-features">
                {plan.features.map(({ feature, open }) => (
                  <li key={feature}>
                    <span className={open ? 'mark-right' : 'mark-wrong'} aria-hidden="true">{open ? '✓' : '✗'}</span>
                    {FEATURE_NAMES[feature] ?? feature}
                    <span className="visually-hidden">{open ? ': open to you' : ': needs a subscription'}</span>
                  </li>
                ))}
              </ul>

              <span className="entry-note">
                The game itself (endless runs, sprints, the daily challenge, your lexicon, the leaderboards) is free and stays free.
              </span>

              {plan.onSale.length > 0 ? (
                <div className="button-row">
                  {plan.onSale.includes('subscription') && !plan.active && (
                    <button className="text-button is-primary" onClick={() => void buy('subscription')} disabled={buying !== null}>
                      {buying === 'subscription' ? 'opening the payment page…' : 'subscribe →'}
                    </button>
                  )}
                  {plan.onSale.includes('hints') && (
                    <button className="text-button" onClick={() => void buy('hints')} disabled={buying !== null}>
                      {buying === 'hints' ? 'opening the payment page…' : `buy ${plan.hintPackSize} hint credits →`}
                    </button>
                  )}
                </div>
              ) : (
                <span className="entry-note">There is nothing to buy at the moment.</span>
              )}

              {error && <p className="page-status is-error" role="alert">{error}</p>}
            </>
          )}
        </section>

        <section className="entry">
          <h2 className="entry-head">
            <span className="entry-word entry-word-sub">hint cred·it</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a winnow hint kept in reserve</span>
          <span className="entry-note">
            When you are out of hints in a game, a credit puts one back in hand. Credits do not run out, and
            they cannot be used in the daily challenge, where everyone plays on the same terms.
          </span>
        </section>
      </main>
    </div>
  );
};

export default Plan;

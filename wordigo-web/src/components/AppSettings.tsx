import { useEffect, useState } from 'react';
import { useFeatures } from '../hooks/useFeatures';
import {
  canInstall,
  install,
  onInstallChange,
  remindersSupported,
  reminderIsOn,
  turnReminderOn,
  turnReminderOff,
} from '../services/reminder';
import { track } from '../services/analytics';

/**
 * The part of Settings about the app itself: installing it, and the one
 * reminder a day. Each line shows only when it can do something: the install
 * button when the browser offers to install, the reminder when the server
 * has push set up and the browser supports it.
 */
export default function AppSettings() {
  const features = useFeatures();
  const [installable, setInstallable] = useState(canInstall);
  const [reminderOn, setReminderOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const reminderOffered = features.dailyReminder && remindersSupported();

  useEffect(() => onInstallChange(() => setInstallable(canInstall())), []);

  useEffect(() => {
    if (installable) track('install', 'offered');
  }, [installable]);

  useEffect(() => {
    if (!reminderOffered) return;
    let cancelled = false;
    void reminderIsOn().then(on => {
      if (!cancelled) setReminderOn(on);
    });
    return () => {
      cancelled = true;
    };
  }, [reminderOffered]);

  const toggleReminder = async (wanted: boolean) => {
    if (busy) return;
    setBusy(true);
    setNote(null);

    try {
      const result = wanted ? await turnReminderOn() : await turnReminderOff();
      setReminderOn(result === 'on');
      if (result === 'on' || result === 'off') track('reminder', result);
      if (result === 'blocked') setNote('Your browser is set not to allow notifications from this site. Allow them in its settings, then try again.');
      if (result === 'unavailable') setNote('Reminders are not available in this browser.');
    } catch {
      setNote("Couldn't change the reminder. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const installApp = async () => {
    if (await install()) track('install', 'accepted');
  };

  if (!installable && !reminderOffered) return null;

  return (
    <section className="entry" aria-labelledby="settings-app">
      <h2 className="entry-head" id="settings-app">
        <span className="entry-word">app</span>
        <span className="entry-ipa">/ˈæp/</span>
        <span className="entry-pos">noun</span>
      </h2>
      <span className="entry-def">: de·find·able on your home screen, and a nudge when the daily challenge is ready</span>

      {installable && (
        <div className="button-row">
          <button className="text-button is-primary" onClick={() => void installApp()}>install the app</button>
        </div>
      )}

      {reminderOffered && (
        <div className="sense-list" role="group" aria-labelledby="settings-app">
          <label className={`sense ${reminderOn ? 'is-selected' : ''}`}>
            <input
              type="checkbox"
              checked={reminderOn}
              disabled={busy}
              onChange={(event) => void toggleReminder(event.target.checked)}
            />
            <span className="sense-mark" aria-hidden="true">{reminderOn ? '✓' : '·'}</span>
            <span className="sense-label">daily reminder</span>
            <span className="sense-def">: one notification a day, on this device, when the new challenge is ready</span>
          </label>
        </div>
      )}

      {note && <p className="page-status is-error" role="alert">{note}</p>}
      {reminderOffered && (
        <span className="entry-note">
          The reminder is the same for everyone and says nothing about you. Switch it off here at any time.
        </span>
      )}
    </section>
  );
}

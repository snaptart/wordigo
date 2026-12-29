import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { resetPassword, errorMessage } from '../services/api';
import './Auth.css';

/** /reset-password#token=... - choose a new password with an emailed link. */
const ResetPassword: React.FC = () => {
  const navigate = useNavigate();
  // The token is in the link's fragment, which the browser never sends to a server
  const token = new URLSearchParams(useLocation().hash.replace(/^#/, '')).get('token') ?? '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('A password needs at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }

    setIsSaving(true);
    try {
      const notice = await resetPassword(token, password);
      // On to the log-in page, which shows that it worked
      navigate('/login', { replace: true, state: { notice } });
    } catch (err) {
      setError(errorMessage(err, "Couldn't change the password. Check your connection and try again."));
      setIsSaving(false);
    }
  };

  return (
    <div className="page">
      <main className="page-main auth-main">
        <section className="entry">
          <h1 className="entry-head">
            <span className="entry-word">re·set</span>
            <span className="entry-ipa">/ɹiˈsɛt/</span>
            <span className="entry-pos">verb</span>
          </h1>
          <span className="entry-def">: to set again; here, your password</span>

          {!token ? (
            <p className="page-status is-error" role="alert">
              This page needs the link from a password-reset email. Ask for a new one from the log-in page.
            </p>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <label className="field">
                <span className="field-label">new password (at least 8 characters)</span>
                <input
                  type="password"
                  className="text-field"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSaving}
                  autoComplete="new-password"
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">new password, again</span>
                <input
                  type="password"
                  className="text-field"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={isSaving}
                  autoComplete="new-password"
                  required
                />
              </label>

              {error && <p className="page-status is-error" role="alert">{error}</p>}

              <div className="button-row">
                <button type="submit" className="text-button is-primary" disabled={isSaving}>
                  {isSaving ? 'saving…' : 'set my new password'}
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="entry">
          <div className="button-row">
            <Link className="text-button" to="/login">back to log in</Link>
          </div>
        </section>
      </main>
    </div>
  );
};

export default ResetPassword;

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { requestPasswordReset, errorMessage } from '../services/api';
import './Auth.css';

/** /forgot-password - ask for a reset link to be emailed. */
const ForgotPassword: React.FC = () => {
  const [email, setEmail] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter the email address of your account.');
      return;
    }

    setIsSending(true);
    try {
      // The same reply comes back whether or not the address has an account
      setSentMessage(await requestPasswordReset(email.trim()));
    } catch (err) {
      setError(errorMessage(err, "Couldn't send that. Check your connection and try again."));
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="page">
      <main className="page-main auth-main">
        <section className="entry">
          <h1 className="entry-head">
            <span className="entry-word">for·get</span>
            <span className="entry-ipa">/fɝˈɡɛt/</span>
            <span className="entry-pos">verb</span>
          </h1>
          <span className="entry-def">: to be unable to recall; it happens to passwords</span>

          {sentMessage ? (
            <>
              <p className="page-status is-success" role="status">{sentMessage}</p>
              <span className="entry-note">The link works once and lasts an hour. Check your spam folder if it does not arrive.</span>
            </>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <label className="field">
                <span className="field-label">the email address of your account</span>
                <input
                  type="email"
                  className="text-field"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isSending}
                  autoComplete="email"
                  required
                />
              </label>

              {error && <p className="page-status is-error" role="alert">{error}</p>}

              <div className="button-row">
                <button type="submit" className="text-button is-primary" disabled={isSending}>
                  {isSending ? 'sending…' : 'email me a reset link'}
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

export default ForgotPassword;

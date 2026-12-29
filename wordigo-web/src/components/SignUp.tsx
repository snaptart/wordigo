import React, { useState } from 'react';
import { signUp, errorMessage, type CurrentUser } from '../services/api';
import './Auth.css';

interface SignUpProps {
  onSignUpSuccess: (user: CurrentUser, accessToken: string) => void;
  onSwitchToLogin: () => void;
  /** Carry on without an account */
  onSkip?: () => void;
}

const SignUp: React.FC<SignUpProps> = ({ onSignUpSuccess, onSwitchToLogin, onSkip }) => {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email || !username || !password || !confirmPassword) {
      setError('Fill in your email, a username and a password (twice).');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("That doesn't look like an email address.");
      return;
    }

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      setError('A username is 3 to 20 letters, numbers or underscores.');
      return;
    }

    if (password.length < 8) {
      setError('A password needs at least 8 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }

    setIsLoading(true);

    try {
      const result = await signUp({ email, username, password, name: name || username });
      onSignUpSuccess(result.user, result.accessToken);
    } catch (err) {
      setError(errorMessage(err, "Couldn't create your account. Check your connection and try again."));
      setIsLoading(false);
    }
  };

  return (
    <div className="page">
      <main className="page-main auth-main">
        <section className="entry">
          <h1 className="entry-head">
            <span className="entry-word">sign up</span>
            <span className="entry-ipa">/ˈsaɪn ˌʌp/</span>
            <span className="entry-pos">verb</span>
          </h1>
          <span className="entry-def">: to open an account, so your scores, hints and history are kept</span>

          <form onSubmit={handleSubmit} noValidate>
            <label className="field">
              <span className="field-label">email</span>
              <input
                type="email"
                className="text-field"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                autoComplete="email"
                required
              />
            </label>

            <label className="field">
              <span className="field-label">username (3 to 20 letters, numbers or underscores)</span>
              <input
                type="text"
                className="text-field"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={isLoading}
                autoComplete="username"
                autoCapitalize="none"
                required
              />
            </label>

            <label className="field">
              <span className="field-label">display name (optional)</span>
              <input
                type="text"
                className="text-field"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isLoading}
                autoComplete="name"
              />
            </label>

            <label className="field">
              <span className="field-label">password (at least 8 characters)</span>
              <input
                type="password"
                className="text-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                autoComplete="new-password"
                required
              />
            </label>

            <label className="field">
              <span className="field-label">password, again</span>
              <input
                type="password"
                className="text-field"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isLoading}
                autoComplete="new-password"
                required
              />
            </label>

            {error && <p className="page-status is-error" role="alert">{error}</p>}

            <div className="button-row">
              <button type="submit" className="text-button is-primary" disabled={isLoading}>
                {isLoading ? 'creating your account…' : 'sign up'}
              </button>
            </div>
          </form>
        </section>

        <section className="entry">
          <span className="entry-note">Already have an account?</span>
          <div className="button-row">
            <button className="text-button" onClick={onSwitchToLogin} disabled={isLoading}>
              log in
            </button>
            {onSkip && (
              <button className="text-button" onClick={onSkip} disabled={isLoading}>
                keep playing as a guest
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

export default SignUp;

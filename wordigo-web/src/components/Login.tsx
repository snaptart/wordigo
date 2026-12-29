import React, { useState } from 'react';
import { logIn, errorMessage, type CurrentUser } from '../services/api';
import './Auth.css';

interface LoginProps {
  onLoginSuccess: (user: CurrentUser, accessToken: string) => void;
  onSwitchToSignUp: () => void;
  /** Carry on without an account */
  onSkip?: () => void;
}

const Login: React.FC<LoginProps> = ({ onLoginSuccess, onSwitchToSignUp, onSkip }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email || !password) {
      setError('Enter your email and your password.');
      return;
    }

    setIsLoading(true);

    try {
      const result = await logIn({ email, password, rememberMe });
      onLoginSuccess(result.user, result.accessToken);
    } catch (err) {
      setError(errorMessage(err, "Couldn't log you in. Check your connection and try again."));
      setIsLoading(false);
    }
  };

  return (
    <div className="page">
      <main className="page-main auth-main">
        <section className="entry">
          <h1 className="entry-head">
            <span className="entry-word">log in</span>
            <span className="entry-ipa">/ˈlɔɡ ˌɪn/</span>
            <span className="entry-pos">verb</span>
          </h1>
          <span className="entry-def">: to pick up where you left off, with your score, your hints and your history</span>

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
              <span className="field-label">password</span>
              <input
                type="password"
                className="text-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                autoComplete="current-password"
                required
              />
            </label>

            <label className="auth-check">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                disabled={isLoading}
              />
              <span>keep me logged in on this device for 90 days</span>
            </label>

            {error && <p className="page-status is-error" role="alert">{error}</p>}

            <div className="button-row">
              <button type="submit" className="text-button is-primary" disabled={isLoading}>
                {isLoading ? 'logging in…' : 'log in'}
              </button>
            </div>
          </form>
        </section>

        <section className="entry">
          <span className="entry-note">No account yet? It takes a minute, and it keeps your scores.</span>
          <div className="button-row">
            <button className="text-button" onClick={onSwitchToSignUp} disabled={isLoading}>
              sign up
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

export default Login;

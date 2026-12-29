import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { logIn as logInRequest, errorMessage } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useFeatures } from '../hooks/useFeatures';
import GoogleSignIn from './GoogleSignIn';
import './Auth.css';

const Login: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { logIn } = useAuth();
  const features = useFeatures();

  // Where to go once logged in: the page that sent the player here, or the start
  const state = location.state as { from?: string; notice?: string } | null;
  const destination = state?.from || '/';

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
      const result = await logInRequest({ email, password, rememberMe });
      logIn(result.user, result.accessToken);
      navigate(destination, { replace: true });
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

          {state?.notice && <p className="page-status is-success" role="status">{state.notice}</p>}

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
              {/* Only offered when this deployment can send email */}
              {features.passwordReset && (
                <Link className="text-button" to="/forgot-password">forgot your password?</Link>
              )}
            </div>
          </form>

          {/* Shown only when Google sign-in is set up on the server */}
          <GoogleSignIn
            onSignedIn={(result) => {
              logIn(result.user, result.accessToken);
              navigate(destination, { replace: true });
            }}
          />
        </section>

        <section className="entry">
          <span className="entry-note">No account yet? It takes a minute, and it keeps your scores.</span>
          <div className="button-row">
            <Link className="text-button" to="/signup" state={state}>sign up</Link>
            <Link className="text-button" to="/">keep playing as a guest</Link>
          </div>
        </section>
      </main>
    </div>
  );
};

export default Login;

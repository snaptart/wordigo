import { useEffect, useRef, useState } from 'react';
import { getPublicKeys, googleSignIn, errorMessage, type AuthResult } from '../services/api';
import { useFeatures } from '../hooks/useFeatures';

interface GoogleSignInProps {
  /** The player is signed in: the account (new or existing) and its access token */
  onSignedIn: (result: AuthResult) => void;
}

const GOOGLE_SCRIPT = 'https://accounts.google.com/gsi/client';

/** What Google's sign-in script puts on `window`. Only the two calls used here. */
interface GoogleAccounts {
  accounts: {
    id: {
      initialize: (options: { client_id: string; callback: (response: { credential?: string }) => void }) => void;
      renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
    };
  };
}

let scriptLoading: Promise<void> | null = null;

function loadGoogleScript(): Promise<void> {
  if (!scriptLoading) {
    scriptLoading = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GOOGLE_SCRIPT;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptLoading = null;
        reject(new Error('Could not load Google sign-in'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptLoading;
}

/**
 * "Continue with Google". Shown only when the server has a Google client id
 * (see GOOGLE_CLIENT_ID); until then nothing is rendered and Google's script
 * is never loaded. Google hands the browser a signed statement of who the
 * person is, and the server checks it before signing them in.
 */
export default function GoogleSignIn({ onSignedIn }: GoogleSignInProps) {
  const features = useFeatures();
  const button = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const onSignedInRef = useRef(onSignedIn);

  useEffect(() => {
    onSignedInRef.current = onSignedIn;
  });

  useEffect(() => {
    if (!features.googleSignIn) return;
    let cancelled = false;

    void (async () => {
      try {
        const [{ googleClientId }] = await Promise.all([getPublicKeys(), loadGoogleScript()]);
        const google = (window as unknown as { google?: GoogleAccounts }).google;
        if (cancelled || !googleClientId || !google || !button.current) return;

        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: (response) => {
            if (!response.credential) return;
            googleSignIn(response.credential)
              .then(result => onSignedInRef.current(result))
              .catch(err => setError(errorMessage(err, "Couldn't sign in with Google. Please try again.")));
          },
        });
        google.accounts.id.renderButton(button.current, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular' });
      } catch {
        if (!cancelled) setError("Couldn't load Google sign-in. You can still use your email and password.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [features.googleSignIn]);

  if (!features.googleSignIn) return null;

  return (
    <div className="google-sign-in">
      <div ref={button} />
      {error && <p className="page-status is-error" role="alert">{error}</p>}
    </div>
  );
}

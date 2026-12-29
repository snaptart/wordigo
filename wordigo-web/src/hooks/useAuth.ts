import { useState, useEffect } from 'react';
import { AUTH_EXPIRED_EVENT, logOut } from '../services/api';

/**
 * Who is playing. Everyone starts as a guest unless this device holds a
 * login; 'login' and 'signup' mean the player has asked for that screen.
 */
export type AuthState = 'login' | 'signup' | 'authenticated' | 'guest';

export interface User {
  id: number;
  email: string;
  username: string;
  name?: string;
  profilePicture?: string;
}

const ACCESS_TOKEN_KEY = 'wordigo_access_token';
const USER_KEY = 'wordigo_user';

/** The login kept on this device, if there is a usable one. */
function readStoredLogin(): { user: User; token: string } | null {
  try {
    const token = localStorage.getItem(ACCESS_TOKEN_KEY);
    const storedUser = localStorage.getItem(USER_KEY);
    if (!token || !storedUser) return null;
    return { user: JSON.parse(storedUser) as User, token };
  } catch {
    // Unreadable: treat as logged out and clear it
    clearStoredLogin();
    return null;
  }
}

function clearStoredLogin() {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // Nothing more to do
  }
}

export function useAuth() {
  // Read once, before the first render, so a logged-in player never flashes
  // through a guest or login screen
  const [stored] = useState(readStoredLogin);
  const [authState, setAuthState] = useState<AuthState>(stored ? 'authenticated' : 'guest');
  const [user, setUser] = useState<User | null>(stored?.user ?? null);
  const [accessToken, setAccessToken] = useState<string | null>(stored?.token ?? null);

  // The API layer signals when a login can no longer be refreshed; from then
  // on the player is a guest (stored credentials are already cleared)
  useEffect(() => {
    const handleAuthExpired = () => {
      setUser(null);
      setAccessToken(null);
      setAuthState('guest');
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, []);

  const handleLoginSuccess = (userData: User, token: string) => {
    setUser(userData);
    setAccessToken(token);
    setAuthState('authenticated');
    localStorage.setItem(ACCESS_TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(userData));
  };

  const handleLogout = () => {
    // Tell the server to forget the refresh token; the player is logged out
    // here whether or not that request gets through
    void logOut();
    setUser(null);
    setAccessToken(null);
    setAuthState('guest');
    clearStoredLogin();
  };

  const handleContinueAsGuest = () => {
    setAuthState('guest');
  };

  const handleUpdateProfile = (updatedUser: User) => {
    setUser(updatedUser);
    localStorage.setItem(USER_KEY, JSON.stringify(updatedUser));
  };

  const switchToLogin = () => setAuthState('login');
  const switchToSignup = () => setAuthState('signup');

  return {
    authState,
    user,
    accessToken,
    isAuthenticated: authState === 'authenticated',
    // Anyone without an account is a guest, including while they look at the
    // login or sign-up screen
    isGuest: authState !== 'authenticated',
    handleLoginSuccess,
    handleSignUpSuccess: handleLoginSuccess,
    handleLogout,
    handleContinueAsGuest,
    handleUpdateProfile,
    switchToLogin,
    switchToSignup,
  };
}

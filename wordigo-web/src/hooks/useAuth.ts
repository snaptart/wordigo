import { createContext, useContext, useState, useEffect } from 'react';
import { AUTH_EXPIRED_EVENT, logOut } from '../services/api';

export interface User {
  id: number;
  email: string;
  username: string;
  name?: string;
  profilePicture?: string;
  emailVerified?: boolean;
  createdAt?: string;
}

/** Who is playing, and how to change that. Shared by every page through AuthProvider. */
export interface AuthValue {
  /** The logged-in player, or null for a guest */
  user: User | null;
  isAuthenticated: boolean;
  isGuest: boolean;
  /** Record a successful log in or sign up */
  logIn: (user: User, accessToken: string) => void;
  logOut: () => void;
  updateUser: (user: User) => void;
}

const ACCESS_TOKEN_KEY = 'wordigo_access_token';
const USER_KEY = 'wordigo_user';

/** The login kept on this device, if there is a usable one. */
function readStoredUser(): User | null {
  try {
    const token = localStorage.getItem(ACCESS_TOKEN_KEY);
    const storedUser = localStorage.getItem(USER_KEY);
    if (!token || !storedUser) return null;
    return JSON.parse(storedUser) as User;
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

/**
 * The state behind AuthProvider. Everyone is a guest unless this device holds
 * a login; logging in and signing up are pages, not states.
 */
export function useAuthState(): AuthValue {
  // Read once, before the first render, so a logged-in player never flashes
  // through a guest screen
  const [user, setUser] = useState<User | null>(readStoredUser);

  // The API layer signals when a login can no longer be refreshed; from then
  // on the player is a guest (stored credentials are already cleared)
  useEffect(() => {
    const handleAuthExpired = () => setUser(null);

    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, []);

  return {
    user,
    isAuthenticated: user !== null,
    isGuest: user === null,
    logIn: (userData, accessToken) => {
      localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
      localStorage.setItem(USER_KEY, JSON.stringify(userData));
      setUser(userData);
    },
    logOut: () => {
      // Tell the server to forget the refresh token; the player is logged out
      // here whether or not that request gets through
      void logOut();
      clearStoredLogin();
      setUser(null);
    },
    updateUser: (updatedUser) => {
      localStorage.setItem(USER_KEY, JSON.stringify(updatedUser));
      setUser(updatedUser);
    },
  };
}

export const AuthContext = createContext<AuthValue | null>(null);

/** Who is playing. Must be used inside AuthProvider. */
export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return value;
}

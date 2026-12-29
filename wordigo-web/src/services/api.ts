import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type {
  DifficultyPreset,
  StartGameResponse,
  SubmitWordResponse,
  WinnowResponse,
  DivulgeResponse,
  CompleteGameResponse,
  CompleteReason,
  FetchNextBatchResponse,
  GameHistoryResponse
} from '../types/index';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const ACCESS_TOKEN_KEY = 'wordigo_access_token';
const USER_KEY = 'wordigo_user';
const SESSION_ID_KEY = 'wordigo_session_id';

/** Fired on `window` when the login can no longer be refreshed and the player is now a guest. */
export const AUTH_EXPIRED_EVENT = 'wordigo:auth-expired';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true, // Important for cookies
});

// Generate a session ID for anonymous users. A guest's games belong to this
// id, so it is sent with every request.
const getSessionId = (): string => {
  let sessionId = localStorage.getItem(SESSION_ID_KEY);
  if (!sessionId) {
    const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    sessionId = `session_${random}`;
    localStorage.setItem(SESSION_ID_KEY, sessionId);
  }
  return sessionId;
};

// Identify the caller: session id always, access token if logged in
api.interceptors.request.use((config) => {
  config.headers['X-Session-Id'] = getSessionId();

  const token = localStorage.getItem(ACCESS_TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Access tokens are short-lived. When one is rejected, get a new one with the
// refresh cookie and repeat the request once. Concurrent failures share a
// single refresh call.
let refreshInFlight: Promise<string | null> | null = null;

const refreshAccessToken = (): Promise<string | null> => {
  if (!refreshInFlight) {
    refreshInFlight = axios
      .post(`${API_URL}/auth/refresh`, {}, { withCredentials: true })
      .then((response) => {
        const token: string | undefined = response.data?.data?.accessToken;
        if (!token) return null;
        localStorage.setItem(ACCESS_TOKEN_KEY, token);
        return token;
      })
      .catch(() => null)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
};

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

api.interceptors.response.use(undefined, async (error) => {
  const original = error.config as RetriableConfig | undefined;
  const hadToken = !!localStorage.getItem(ACCESS_TOKEN_KEY);

  if (error.response?.status !== 401 || !original || original._retried || !hadToken) {
    throw error;
  }

  original._retried = true;
  const token = await refreshAccessToken();

  if (!token) {
    // The login has expired for good: carry on as a guest
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    delete (original.headers as Record<string, unknown>).Authorization;
  }

  // The request interceptor attaches the new token (or none, for a guest)
  return api(original);
});

// Game API

export const getDifficultyPresets = async (): Promise<DifficultyPreset[]> => {
  const response = await api.get('/game/presets');
  return response.data.data;
};

/** What a guest's device adds to a new game: their own settings. Ignored by the server for accounts. */
export interface DeviceGameOptions {
  settings?: { categories: string[]; wordLengthFilter: string };
  /** Where the guest's adaptive difficulty had got to (1-5) */
  startBand?: number;
}

/** Start a game. The server attributes it to the logged-in user, if any. */
export const startGame = async (
  difficulty: string,
  timerEnabled: boolean = true,
  device: DeviceGameOptions = {}
): Promise<StartGameResponse> => {
  const response = await api.post('/game/start', {
    difficulty,
    sessionId: getSessionId(),
    timerEnabled,
    ...device,
  });
  return response.data.data;
};

const ANSWER_RETRY_DELAY_MS = 600;

/** A request that never got an answer, or that the server itself failed on. */
const isTransientFailure = (error: unknown): boolean =>
  axios.isAxiosError(error) && (!error.response || error.response.status >= 500);

/**
 * Send the player's choice for a word, by its position among the definitions.
 * The server decides whether it is correct and says which one was.
 *
 * Tried twice if the connection fails. That is safe: the server keeps the
 * first answer it receives for a word and replies to a repeat with that
 * answer's result.
 */
export const submitWordAnswer = async (data: {
  gameId: number;
  historyId: number;
  selectedIndex: number;
}): Promise<SubmitWordResponse> => {
  try {
    const response = await api.post('/game/submit-word', data);
    return response.data.data;
  } catch (error) {
    if (!isTransientFailure(error)) throw error;

    await new Promise((resolve) => setTimeout(resolve, ANSWER_RETRY_DELAY_MS));
    const response = await api.post('/game/submit-word', data);
    return response.data.data;
  }
};

/** Spend a hint: the server rules out one wrong definition of the word. */
export const winnowWord = async (data: {
  gameId: number;
  historyId: number;
}): Promise<WinnowResponse> => {
  const response = await api.post('/game/winnow', data);
  return response.data.data;
};

/**
 * Get the dictionary entry behind each definition. Asking before the word is
 * answered gives the answer away, so the server scores that word as zero.
 */
export const divulgeWord = async (data: {
  gameId: number;
  historyId: number;
}): Promise<DivulgeResponse> => {
  const response = await api.post('/game/divulge', data);
  return response.data.data;
};

export const completeGame = async (data: {
  gameId: number;
  timeRemaining: number;
  reason?: CompleteReason;
}): Promise<CompleteGameResponse> => {
  const response = await api.post('/game/complete', data);
  return response.data.data;
};

/**
 * Bank a game's score as the page is going away (tab closed, browser back).
 * Uses a keepalive request so the browser still sends it during unload; there
 * is nobody left to read the reply, so failures are ignored.
 */
export const completeGameOnExit = (gameId: number): void => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Session-Id': getSessionId(),
  };
  const token = localStorage.getItem(ACCESS_TOKEN_KEY);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    void fetch(`${API_URL}/game/complete`, {
      method: 'POST',
      headers,
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify({ gameId, timeRemaining: 0, reason: 'quit' }),
    }).catch(() => undefined);
  } catch {
    // Nothing useful to do while the page is unloading
  }
};

export const fetchNextBatch = async (data: {
  gameId: number;
  batchSize?: number;
}): Promise<FetchNextBatchResponse> => {
  const response = await api.post('/game/fetch-next-batch', data);
  return response.data.data;
};

// Account API

export type CurrentUser = {
  id: number;
  email: string;
  username: string;
  name?: string;
  profilePicture?: string;
  total_points_all_time?: number;
}

export const getCurrentUser = async (): Promise<CurrentUser> => {
  const response = await api.get('/auth/me');
  return response.data.data;
};

export interface AuthResult {
  user: CurrentUser;
  accessToken: string;
}

/** Log in. The refresh token arrives as a cookie; the access token is returned. */
export const logIn = async (credentials: { email: string; password: string; rememberMe?: boolean }): Promise<AuthResult> => {
  const response = await api.post('/auth/login', credentials);
  return response.data.data;
};

/** Create an account and log in to it. */
export const signUp = async (account: { email: string; username: string; password: string; name?: string }): Promise<AuthResult> => {
  const response = await api.post('/auth/register', account);
  return response.data.data;
};

/**
 * Log out on the server: it forgets this device's refresh token and clears
 * the cookie. Failures are ignored; the device forgets its login either way.
 */
export const logOut = async (): Promise<void> => {
  try {
    await axios.post(`${API_URL}/auth/logout`, {}, { withCredentials: true });
  } catch {
    // Nothing useful to do
  }
};

/** The server's own words for why a request failed, when it gave any. */
export const errorMessage = (error: unknown, fallback: string): string => {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.error;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return fallback;
};

export const updateProfile = async (profile: { name: string; email: string }): Promise<void> => {
  await api.put('/auth/update-profile', profile);
};

export const changePassword = async (passwords: { currentPassword: string; newPassword: string }): Promise<void> => {
  await api.put('/auth/change-password', passwords);
};

// User Preferences API

export type UserPreferences = {
  defaultDifficulty: 'easy' | 'less_easy' | 'medium' | 'hard' | 'hardest' | 'adaptive';
  wordLengthFilter: 'short' | 'medium' | 'long' | 'all';
  allowObscureWords: boolean;
  categoryPreferences: string[] | null;
  soundEnabled: boolean;
  hapticFeedbackEnabled: boolean;
}

export type Category = {
  id: number;
  groupKey?: string;        // For simple mode
  name?: string;            // For backward compatibility / advanced mode
  displayName: string;
  description?: string | null;
  icon?: string | null;
  sortOrder?: number;
  lexdomainCount?: number;
  senseCount?: number;
  pos?: string | null;      // For advanced mode
  lexdomainId?: number;     // For advanced mode
  lexdomainName?: string;   // For advanced mode
}

export const getUserPreferences = async (userId: number): Promise<UserPreferences> => {
  const response = await api.get(`/preferences/${userId}`);
  return response.data.data;
};

export const updateUserPreferences = async (
  userId: number,
  preferences: Partial<UserPreferences>
): Promise<UserPreferences> => {
  const response = await api.put(`/preferences/${userId}`, preferences);
  return response.data.data;
};

export const getAvailableCategories = async (): Promise<Category[]> => {
  const response = await api.get('/preferences/categories?mode=simple');
  // New API returns { mode, categories } wrapper
  return response.data.data.categories;
};

// Game History API

/** The logged-in player's own finished games. */
export const getGameHistory = async (
  page: number = 1,
  limit: number = 10
): Promise<GameHistoryResponse> => {
  const response = await api.get('/history/detailed', { params: { page, limit } });
  return response.data.data;
};

// Word Lookup API

export interface WordLookupResponse {
  word: string;
  definitions: Array<{
    id: number;
    definition: string;
    example?: string;
    lexdomainName?: string;
    pos: string;
    posName: string;
  }>;
  difficulty?: string;
  examples?: string[];
  pronunciation?: {
    ipa: string;
    syllables: string[];
    syllableCount: number;
    formattedSyllables: string;
  };
  userHistory?: {
    timesEncountered: number;
    timesCorrect: number;
    lastSeen?: Date;
  };
}

/** Look up a word. A logged-in player also gets their own history with it. */
export const lookupWord = async (word: string): Promise<WordLookupResponse> => {
  const response = await api.get(`/word-lookup/${encodeURIComponent(word)}`);
  return response.data.data;
};

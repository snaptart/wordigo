import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type {
  StartGameResponse,
  ResumableGame,
  SubmitWordResponse,
  WinnowResponse,
  DivulgeResponse,
  CompleteGameResponse,
  CompleteReason,
  FetchNextBatchResponse,
  GameHistoryResponse,
  DailyStatus,
  Leaderboard,
  PreloadedWord,
  LexiconPage,
  VocabularyReport,
  BandRecord,
  Rank,
  PackSummary,
  Progress,
  BoardPage,
  PlanSummary,
  ClassSummary,
  ClassProgress
} from '../types/index';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const ACCESS_TOKEN_KEY = 'wordigo_access_token';
const USER_KEY = 'wordigo_user';
const SESSION_ID_KEY = 'wordigo_session_id';

/** Fired on `window` when the login can no longer be refreshed and the player is now a guest. */
export const AUTH_EXPIRED_EVENT = 'wordigo:auth-expired';

/** The one connection to the server. Exported for the admin section, which has requests of its own (admin/adminApi.ts). */
export const api = axios.create({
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

/** Optional features that need an outside key. Off unless the server says they are set up. */
export interface Features {
  passwordReset: boolean;
  /** "Continue with Google" is offered */
  googleSignIn: boolean;
  /** The daily reminder can be switched on in Settings */
  dailyReminder: boolean;
  /** There is something to buy */
  payments: boolean;
  /** One line from a sponsor is shown with results */
  sponsorLine: boolean;
  /** A spare strike is offered, once a game, beside the sponsor's line */
  rewardedStrike: boolean;
}

export const NO_FEATURES: Features = {
  passwordReset: false,
  googleSignIn: false,
  dailyReminder: false,
  payments: false,
  sponsorLine: false,
  rewardedStrike: false,
};

/** What a browser needs to use a feature that is on. Neither is a secret. */
export interface PublicKeys {
  googleClientId?: string;
  pushPublicKey?: string;
  /** The sponsor's line, when there is one: plain text and an optional link */
  sponsor?: { text: string; url?: string };
}

interface Config {
  features: Features;
  keys: PublicKeys;
}

let configRequest: Promise<Config> | null = null;

/** What this deployment has switched on. Asked once per visit. */
const getConfig = (): Promise<Config> => {
  if (!configRequest) {
    configRequest = api
      .get('/config')
      .then(response => ({
        features: { ...NO_FEATURES, ...(response.data?.data?.features ?? {}) },
        keys: (response.data?.data?.keys ?? {}) as PublicKeys,
      }))
      .catch(() => {
        // Could not ask: leave everything off, and ask again next time
        configRequest = null;
        return { features: NO_FEATURES, keys: {} };
      });
  }
  return configRequest;
};

/** Which optional features this deployment has switched on. */
export const getFeatures = (): Promise<Features> => getConfig().then(config => config.features);

/** The public keys that go with them. */
export const getPublicKeys = (): Promise<PublicKeys> => getConfig().then(config => config.keys);

/**
 * The caller's open run in a mode, ready to carry on, or null if there is
 * none. This is what lets a refresh or the back button leave a run intact.
 */
export const getCurrentGame = async (mode: string): Promise<ResumableGame | null> => {
  const response = await api.get('/game/current', { params: { mode } });
  return response.data.data.game ?? null;
};

/** What a guest's device adds to a new game: their own settings. Ignored by the server for accounts. */
export interface DeviceGameOptions {
  settings?: { categories: string[]; wordLengthFilter: string };
  /** Where the guest's adaptive difficulty had got to (1-5) */
  startBand?: number;
}

/** What the player chose for a new game. The daily challenge takes neither. */
export interface NewGameOptions extends DeviceGameOptions {
  difficulty?: string;
  /** How long a sprint lasts, in seconds */
  durationSeconds?: number;
  /** Which pack, for a pack run */
  packKey?: string;
  /** For a guest's review: the senses of the words their device has down as missed */
  senseIds?: number[];
  /**
   * For a guest's themed run: the words their device's lexicon has down as
   * known and as missed, so the run can bring the ones not met first
   */
  knownSenseIds?: number[];
  missedSenseIds?: number[];
}

/** Start a game. The server attributes it to the logged-in user, if any. */
export const startGame = async (mode: string, options: NewGameOptions = {}): Promise<StartGameResponse> => {
  const response = await api.post('/game/start', {
    mode,
    sessionId: getSessionId(),
    ...options,
  });
  return response.data.data;
};

/** The server refused because the game is over: time ran out, or it was ended elsewhere. */
export const isGameFinishedError = (error: unknown): boolean =>
  axios.isAxiosError(error)
  && error.response?.status === 409
  && /already finished|time is up/i.test(String(error.response?.data?.error ?? ''));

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

/**
 * End a game and get its results. `reason` is what the app believes ended it;
 * the server checks that against its own record and clock.
 */
export const completeGame = async (data: {
  gameId: number;
  reason?: CompleteReason;
}): Promise<CompleteGameResponse> => {
  const response = await api.post('/game/complete', data);
  return response.data.data;
};

/**
 * A risk word: take it (the reply carries the question) or pass on it (the
 * reply carries nothing, and the word is gone at no cost).
 */
export const decideRisk = async (data: {
  gameId: number;
  historyId: number;
  accept: boolean;
}): Promise<PreloadedWord | null> => {
  const response = await api.post('/game/risk', data);
  return response.data.data.word ?? null;
};

export const fetchNextBatch = async (data: {
  gameId: number;
  batchSize?: number;
}): Promise<FetchNextBatchResponse> => {
  const response = await api.post('/game/fetch-next-batch', data);
  return response.data.data;
};

// The lexicon, vocabulary, ranks and packs

/** A page of the logged-in player's lexicon: every word they have met, latest first. */
export const getLexicon = async (filter: string, page: number, limit: number): Promise<LexiconPage> => {
  const response = await api.get('/lexicon', { params: { filter, page, limit } });
  return response.data.data;
};

/**
 * The estimated vocabulary. An account's is worked out from the server's
 * record; a guest sends how they have done at each band from their device.
 */
export const estimateVocabulary = async (bands: BandRecord[] = []): Promise<VocabularyReport> => {
  const response = await api.post('/vocabulary/estimate', { bands });
  return response.data.data;
};

/** Whether the logged-in player has never answered a word, and so can be offered placement. */
export const getPlacementStatus = async (): Promise<boolean> => {
  const response = await api.get('/placement');
  return response.data.data.needed === true;
};

let ranksRequest: Promise<Rank[]> | null = null;

/** The ladder of ranks, lowest first. Asked once per visit. */
export const getRanks = (): Promise<Rank[]> => {
  if (!ranksRequest) {
    ranksRequest = api
      .get('/ranks')
      .then(response => (response.data?.data?.ranks ?? []) as Rank[])
      .catch(() => {
        ranksRequest = null;
        return [] as Rank[];
      });
  }
  return ranksRequest;
};

/** The packs and themed runs that can be started. */
export const getPacks = async (): Promise<PackSummary[]> => {
  const response = await api.get('/packs');
  return response.data.data.packs ?? [];
};

// The plan, checkout, classes, and the two things a game can be given

/** The logged-in player's plan, what a subscription covers and what is for sale. */
export const getPlan = async (): Promise<PlanSummary> => {
  const response = await api.get('/plan');
  return response.data.data;
};

/** Start a payment. Returns the address of the payment provider's page to send the player to. */
export const startCheckout = async (product: 'subscription' | 'hints'): Promise<string> => {
  const response = await api.post('/billing/checkout', { product });
  return response.data.data.url;
};

export const getClasses = async (): Promise<ClassSummary[]> => {
  const response = await api.get('/classes');
  return response.data.data.classes;
};

export const createClass = async (name: string): Promise<ClassSummary> => {
  const response = await api.post('/classes', { name });
  return response.data.data.class;
};

export const joinClass = async (code: string): Promise<ClassSummary> => {
  const response = await api.post('/classes/join', { code });
  return response.data.data.class;
};

export const getClassProgress = async (classId: number): Promise<ClassProgress> => {
  const response = await api.get(`/classes/${classId}`);
  return response.data.data;
};

/** Delete a class (its teacher), or with 'membership' leave it (a member). */
export const removeClass = async (classId: number, what?: 'membership'): Promise<void> => {
  await api.delete(`/classes/${classId}${what ? `/${what}` : ''}`);
};

/** The sponsor slot's spare strike for a game. Returns the strikes that now end it. */
export const takeExtraStrike = async (gameId: number): Promise<number> => {
  const response = await api.post('/game/extra-strike', { gameId });
  return response.data.data.strikeLimit;
};

/** Spend a hint credit to put a hint back in hand. */
export const spendHintCredit = async (gameId: number): Promise<{ hintsRemaining: number; hintCredits: number }> => {
  const response = await api.post('/game/hint-credit', { gameId });
  return response.data.data;
};

// Progress, leaderboards and the reminder

/** The logged-in player's personal bests and the days they played. */
export const getProgress = async (): Promise<Progress> => {
  const response = await api.get('/progress');
  return response.data.data;
};

/** This week's leaderboard, or the all-time one. */
export const getBoard = async (board: 'weekly' | 'all-time'): Promise<BoardPage> => {
  const response = await api.get('/leaderboards', { params: { board } });
  return response.data.data;
};

/** Tell the server this browser wants the daily reminder, or no longer does. */
export const savePushSubscription = async (endpoint: string, wanted: boolean): Promise<void> => {
  if (wanted) await api.post('/push/subscribe', { endpoint });
  else await api.delete('/push/subscribe', { data: { endpoint } });
};

// The daily challenge

/** Where the caller stands with today's challenge. */
export const getDailyStatus = async (): Promise<DailyStatus> => {
  const response = await api.get('/daily');
  return response.data.data;
};

/** A day's leaderboard (today's if no date is given). */
export const getDailyLeaderboard = async (date?: string): Promise<Leaderboard> => {
  const response = await api.get('/daily/leaderboard', { params: date ? { date } : undefined });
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
  /** Only for an admin: their level in the admin section */
  adminLevel?: string;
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
 * Sign in, or sign up, with the signed statement Google gave the browser.
 * The server checks it before trusting it.
 */
export const googleSignIn = async (credential: string): Promise<AuthResult> => {
  const response = await api.post('/auth/google', { credential });
  return response.data.data;
};

/**
 * Ask for a password-reset link to be emailed. The server gives the same
 * answer whether or not the address has an account.
 */
export const requestPasswordReset = async (email: string): Promise<string> => {
  const response = await api.post('/auth/forgot-password', { email });
  return response.data.data.message;
};

/** Set a new password with the token from an emailed reset link. */
export const resetPassword = async (token: string, newPassword: string): Promise<string> => {
  const response = await api.post('/auth/reset-password', { token, newPassword });
  return response.data.data.message;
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

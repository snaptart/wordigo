import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import './App.css';
import type { CompleteGameResponse } from './types/index';
import { useAuth } from './hooks/useAuth';
import { useAdminLevel } from './hooks/useAdminLevel';
import { GAME_MODES, type GameMode } from './hooks/useGame';
import { hasSeenLanding, markLandingSeen } from './services/firstUse';
import { prepareGame, type GameOptions } from './services/gameStart';
import { loadSprintChoice } from './services/sprintChoice';
import { markPlaced } from './services/placement';
import { noteGameEnd } from './services/gameEnd';
import { track } from './services/analytics';

import AuthProvider from './components/AuthProvider';
import AppLayout from './components/AppLayout';
import LandingPage from './components/LandingPage';
import StartScreen from './components/StartScreen';
import GameScreen from './components/GameScreen';
import GameResults from './components/GameResults';
import SprintSetup from './components/SprintSetup';
import Daily from './components/Daily';
import Lexicon from './components/Lexicon';
import ThemedRuns from './components/ThemedRuns';
import Placement from './components/Placement';
import Progress from './components/Progress';
import Leaderboards from './components/Leaderboards';
import Plan from './components/Plan';
import { Classes, ClassView } from './components/Classes';
import GameHistory from './components/GameHistory';
import Profile from './components/Profile';
import Settings from './components/Settings';
import WordLookup from './components/WordLookup';
import Help from './components/Help';
import About from './components/About';
import Login from './components/Login';
import SignUp from './components/SignUp';
import ForgotPassword from './components/ForgotPassword';
import ResetPassword from './components/ResetPassword';

// The admin section is a download of its own, fetched only when an admin opens it
const AdminApp = lazy(() => import('./admin/AdminApp'));

/**
 * The start screen. A device's first visit sees the landing page instead,
 * once; after that the app opens straight here.
 */
function StartPage() {
  const [showLanding, setShowLanding] = useState(() => !hasSeenLanding());
  const userId = useAuth().user?.id;

  if (showLanding) {
    return (
      <LandingPage
        onStart={() => {
          markLandingSeen();
          setShowLanding(false);
        }}
      />
    );
  }

  return (
    <div className="app">
      {/* Logging in or out here is a different player's start screen, begun afresh from what is remembered of theirs */}
      <StartScreen key={userId ?? 'guest'} />
    </div>
  );
}

/** The page a kind of game is started from, where that is not the start screen: its results lead back there. */
const HOME_OF: Partial<Record<GameMode, string>> = { review: '/lexicon', pack: '/themes' };

/** What the results page is handed when a run ends. Kept in the browser's history entry, so a refresh keeps it. */
interface ResultsState {
  results: CompleteGameResponse;
  mode: GameMode;
  /** What the game was started with, so "play again" starts another like it */
  options?: GameOptions;
  /** A guest has just had a good run: ask whether they want to keep it */
  offerSignUp?: boolean;
}

/** What a game page is handed when the player has made choices for it (a sprint's length and difficulty). */
interface PlayState {
  options?: GameOptions;
}

/** /play/:mode - a run. Leaving this page does not end the run; it can be carried on. */
function PlayPage() {
  const navigate = useNavigate();
  const { mode } = useParams();
  const userId = useAuth().user?.id;
  const chosen = (useLocation().state as PlayState | null)?.options;

  if (!GAME_MODES.includes(mode as GameMode)) {
    return <Navigate to="/" replace />;
  }

  const gameMode = mode as GameMode;

  // A sprint opened without choices (a link, "play again" after the page was
  // reopened) uses what the player last picked on the sprint page
  let options = chosen;
  if (!options && gameMode === 'sprint') {
    const last = loadSprintChoice();
    options = { durationSeconds: last.durationSeconds, difficulty: last.difficulty ?? undefined };
  }

  return (
    <GameScreen
      // A different mode is a different game, not the same screen updated
      key={gameMode}
      mode={gameMode}
      options={options}
      // The results replace the game in the browser's history, so "back" from
      // them goes to the start screen rather than into a new game
      onFinished={(results) => {
        // Noted once, here, as the game ends: a guest's progress, the usage counts, placement
        const offerSignUp = noteGameEnd(gameMode, results, userId);
        const state: ResultsState = { results, mode: gameMode, options, offerSignUp };
        navigate('/results', { replace: true, state });
      }}
      // The daily challenge has a page of its own to go back to. Placement left
      // unfinished counts as skipped, and the run it was a prelude to begins.
      onLeave={() => {
        if (gameMode === 'placement') {
          markPlaced(userId);
          track('placement', 'skipped');
        }
        const back: Partial<Record<GameMode, string>> = { daily: '/daily', placement: '/play/endless', review: '/lexicon', pack: HOME_OF.pack };
        navigate(back[gameMode] ?? '/', { replace: true });
      }}
    />
  );
}

/** /results - the results of the run that just ended. */
function ResultsPage() {
  const navigate = useNavigate();
  const userId = useAuth().user?.id;
  const state = useLocation().state as ResultsState | null;
  const mode: GameMode = state?.mode ?? 'endless';
  const results = state?.results;

  // Opened directly, with no run behind it
  if (!state || !results) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="app">
      <GameResults
        results={results}
        mode={mode}
        offerSignUp={state.offerSignUp}
        // The daily challenge is one go a day, and placement is done once: no "play again"
        onPlayAgain={mode === 'daily' || mode === 'placement'
          ? undefined
          : () => navigate(`/play/${mode}`, { replace: true, state: { options: state.options } satisfies PlayState })}
        onPlayAgainIntent={() => prepareGame(mode, userId)}
        onContinue={mode === 'placement' ? () => navigate('/play/endless', { replace: true }) : undefined}
        onLeaderboard={mode === 'daily' ? () => navigate('/daily', { replace: true }) : undefined}
        // A review belongs to the lexicon and a themed run to the themes page: "back" from their results goes there
        onDone={() => navigate(HOME_OF[mode] ?? '/', { replace: true })}
      />
    </div>
  );
}

/** Pages that belong to an account send guests to the log-in page. */
function AccountOnly({ children }: { children: React.ReactNode }) {
  const { isGuest } = useAuth();
  const location = useLocation();

  if (isGuest) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <>{children}</>;
}

/**
 * /admin and everything under it. Anyone who is not an admin is sent to the
 * start screen, as an unknown address is. The server checks again on every
 * request the admin pages make.
 */
function AdminOnly() {
  const { level, checked } = useAdminLevel();

  if (!checked) return null;
  if (!level) return <Navigate to="/" replace />;

  return (
    <Suspense fallback={null}>
      <AdminApp />
    </Suspense>
  );
}

/** Counts a visit: once per time the app is opened, as a guest or with an account. Nothing else is noted. */
function VisitCounter() {
  const { isGuest } = useAuth();
  const counted = useRef(false);

  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    track('app_open', isGuest ? 'guest' : 'account');
  }, [isGuest]);

  return null;
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <VisitCounter />
        <Routes>
          {/* Pages that share the menu */}
          <Route element={<AppLayout />}>
            <Route index element={<StartPage />} />
            <Route path="history" element={<AccountOnly><GameHistory /></AccountOnly>} />
            <Route path="profile" element={<AccountOnly><Profile /></AccountOnly>} />
            <Route path="settings" element={<Settings />} />
            <Route path="sprint" element={<SprintSetup />} />
            <Route path="daily" element={<Daily />} />
            <Route path="lexicon" element={<Lexicon />} />
            <Route path="themes" element={<ThemedRuns />} />
            <Route path="placement" element={<Placement />} />
            <Route path="progress" element={<Progress />} />
            <Route path="leaderboards" element={<Leaderboards />} />
            <Route path="plan" element={<AccountOnly><Plan /></AccountOnly>} />
            <Route path="classes" element={<AccountOnly><Classes /></AccountOnly>} />
            <Route path="classes/:id" element={<AccountOnly><ClassView /></AccountOnly>} />
            <Route path="lookup" element={<WordLookup />} />
            <Route path="help" element={<Help />} />
            <Route path="about" element={<About />} />
          </Route>

          <Route path="play/:mode" element={<PlayPage />} />
          <Route path="results" element={<ResultsPage />} />

          <Route path="login" element={<Login />} />
          <Route path="signup" element={<SignUp />} />
          <Route path="forgot-password" element={<ForgotPassword />} />
          <Route path="reset-password" element={<ResetPassword />} />

          <Route path="admin/*" element={<AdminOnly />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

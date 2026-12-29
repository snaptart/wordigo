import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import './App.css';
import type { CompleteGameResponse } from './types/index';
import { useAuth } from './hooks/useAuth';
import { GAME_MODES, type GameMode } from './hooks/useGame';
import { hasSeenLanding, markLandingSeen } from './services/firstUse';
import { prepareGame, type GameOptions } from './services/gameStart';
import { loadSprintChoice } from './services/sprintChoice';
import { markPlaced } from './services/placement';
import { setGuestBand } from './services/settings';

import AuthProvider from './components/AuthProvider';
import AppLayout from './components/AppLayout';
import LandingPage from './components/LandingPage';
import StartScreen from './components/StartScreen';
import GameScreen from './components/GameScreen';
import GameResults from './components/GameResults';
import SprintSetup from './components/SprintSetup';
import Daily from './components/Daily';
import Lexicon from './components/Lexicon';
import Placement from './components/Placement';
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

/**
 * The start screen. A device's first visit sees the landing page instead,
 * once; after that the app opens straight here.
 */
function StartPage() {
  const [showLanding, setShowLanding] = useState(() => !hasSeenLanding());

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
      <StartScreen />
    </div>
  );
}

/** What the results page is handed when a run ends. Kept in the browser's history entry, so a refresh keeps it. */
interface ResultsState {
  results: CompleteGameResponse;
  mode: GameMode;
  /** What the game was started with, so "play again" starts another like it */
  options?: GameOptions;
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
        const state: ResultsState = { results, mode: gameMode, options };
        navigate('/results', { replace: true, state });
      }}
      // The daily challenge has a page of its own to go back to. Placement left
      // unfinished counts as skipped, and the run it was a prelude to begins.
      onLeave={() => {
        if (gameMode === 'placement') markPlaced(userId);
        navigate(gameMode === 'daily' ? '/daily' : gameMode === 'placement' ? '/play/endless' : '/', { replace: true });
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
  const placedBand = state?.results?.placement?.band;

  // Placement is done with, whatever it found. A guest's level lives on the
  // device (the server has already saved an account's).
  useEffect(() => {
    if (mode !== 'placement' || !state?.results) return;
    markPlaced(userId);
    if (!userId && placedBand) setGuestBand(placedBand);
  }, [mode, userId, placedBand, state?.results]);

  // Opened directly, with no run behind it
  if (!state?.results) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="app">
      <GameResults
        results={state.results}
        mode={mode}
        // The daily challenge is one go a day, and placement is done once: no "play again"
        onPlayAgain={mode === 'daily' || mode === 'placement'
          ? undefined
          : () => navigate(`/play/${mode}`, { replace: true, state: { options: state.options } satisfies PlayState })}
        onPlayAgainIntent={() => prepareGame(mode, userId)}
        onContinue={mode === 'placement' ? () => navigate('/play/endless', { replace: true }) : undefined}
        onLeaderboard={mode === 'daily' ? () => navigate('/daily', { replace: true }) : undefined}
        onDone={() => navigate('/', { replace: true })}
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

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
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
            <Route path="placement" element={<Placement />} />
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

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

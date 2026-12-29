import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import './App.css';
import type { CompleteGameResponse } from './types/index';
import { useAuth } from './hooks/useAuth';
import { GAME_MODES, type GameMode } from './hooks/useGame';
import { hasSeenLanding, markLandingSeen } from './services/firstUse';
import { prepareGame } from './services/gameStart';

import AuthProvider from './components/AuthProvider';
import AppLayout from './components/AppLayout';
import LandingPage from './components/LandingPage';
import StartScreen from './components/StartScreen';
import GameScreen from './components/GameScreen';
import GameResults from './components/GameResults';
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
}

/** /play/:mode - a run. Leaving this page does not end the run; it can be carried on. */
function PlayPage() {
  const navigate = useNavigate();
  const { mode } = useParams();

  if (!GAME_MODES.includes(mode as GameMode)) {
    return <Navigate to="/" replace />;
  }

  const gameMode = mode as GameMode;

  return (
    <GameScreen
      // A different mode is a different game, not the same screen updated
      key={gameMode}
      mode={gameMode}
      // The results replace the game in the browser's history, so "back" from
      // them goes to the start screen rather than into a new game
      onFinished={(results) => {
        const state: ResultsState = { results, mode: gameMode };
        navigate('/results', { replace: true, state });
      }}
      onLeave={() => navigate('/', { replace: true })}
    />
  );
}

/** /results - the results of the run that just ended. */
function ResultsPage() {
  const navigate = useNavigate();
  const userId = useAuth().user?.id;
  const state = useLocation().state as ResultsState | null;

  // Opened directly, with no run behind it
  if (!state?.results) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="app">
      <GameResults
        results={state.results}
        onPlayAgain={() => navigate(`/play/${state.mode ?? 'endless'}`, { replace: true })}
        onPlayAgainIntent={() => prepareGame(state.mode ?? 'endless', userId)}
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

import { useState, useEffect } from 'react';
import './App.css';
import type { CompleteGameResponse } from './types/index';
import { useAuth } from './hooks/useAuth';
import type { GameMode } from './hooks/useGameEngine';
import { hasSeenLanding, markLandingSeen } from './services/firstUse';

// Components
import LandingPage from './components/LandingPage';
import Login from './components/Login';
import SignUp from './components/SignUp';
import Profile from './components/Profile';
import Menu from './components/Menu';
import Settings from './components/Settings';
import GameHistory from './components/GameHistory';
import WordLookup from './components/WordLookup';
import Help from './components/Help';
import About from './components/About';
import DifficultySelection from './components/DifficultySelection';
import GameResults from './components/GameResults';
import StartScreen from './components/StartScreen';
import GameScreen from './components/GameScreen';

type GameState =
  | 'start' | 'difficulty-selection' | 'playing' | 'results'
  | 'history' | 'profile' | 'settings' | 'word-lookup' | 'help' | 'about';

function App() {
  // Use auth hook
  const auth = useAuth();

  // Navigation state
  const [gameState, setGameState] = useState<GameState>('start');
  const [gameMode, setGameMode] = useState<GameMode>(null);
  const [showMenu, setShowMenu] = useState(false);
  // The landing page greets a device once; after that the app opens on the start screen
  const [showLanding, setShowLanding] = useState(() => !hasSeenLanding());

  // Game results
  const [gameResults, setGameResults] = useState<CompleteGameResponse | null>(null);
  const [timerEnabled, setTimerEnabled] = useState(true);

  // Track navigation history
  useEffect(() => {
    // Push initial state
    if (!window.history.state) {
      window.history.replaceState({ gameState: 'start' }, '', window.location.href);
    }

    // Handle browser back/forward buttons
    const handlePopState = (event: PopStateEvent) => {
      if (event.state) {
        setGameState(event.state.gameState || 'start');
        setShowMenu(false); // Close menu on navigation
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Update browser history when game state changes
  const updateGameState = (newState: GameState) => {
    setGameState(newState);
    window.history.pushState({ gameState: newState }, '', window.location.href);
  };

  // Handle mode selection from start screen
  const handleSelectMode = async (mode: GameMode) => {
    setGameMode(mode);

    if (mode === 'endless') {
      // Start game immediately for endless mode
      updateGameState('playing');
    } else {
      // For other modes, go to difficulty selection
      updateGameState('difficulty-selection');
    }
  };

  // Handle difficulty selection (for non-endless modes)
  const handleSelectDifficulty = async (_selectedDifficulty: string, useTimer: boolean) => {
    setTimerEnabled(useTimer);
    updateGameState('playing');
    // Note: difficulty is passed to GameScreen via gameMode
  };

  // Handle menu click
  const handleMenuClick = () => {
    setShowMenu((prev) => !prev);
  };

  // Handle game completion
  const handleGameComplete = (results: CompleteGameResponse) => {
    setGameResults(results);
    updateGameState('results');
  };

  // Reset game to start screen
  const resetGame = () => {
    updateGameState('start');
    setGameMode(null);
    setGameResults(null);
  };

  // Handle logout
  const handleLogout = () => {
    auth.handleLogout();
    resetGame();
  };

  const goBack = () => window.history.back();

  // Render different states

  // First visit on this device: the landing page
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

  // The player asked to log in or sign up
  if (auth.authState === 'login') {
    return (
      <Login
        onLoginSuccess={auth.handleLoginSuccess}
        onSwitchToSignUp={auth.switchToSignup}
        onSkip={auth.handleContinueAsGuest}
      />
    );
  }

  if (auth.authState === 'signup') {
    return (
      <SignUp
        onSignUpSuccess={auth.handleSignUpSuccess}
        onSwitchToLogin={auth.switchToLogin}
        onSkip={auth.handleContinueAsGuest}
      />
    );
  }

  // The menu is the same on every page that has one
  const menu = (
    <Menu
      isOpen={showMenu}
      onClose={() => setShowMenu(false)}
      user={auth.user}
      isGuest={auth.isGuest}
      onProfile={() => updateGameState('profile')}
      onSettings={() => updateGameState('settings')}
      onHistory={() => updateGameState('history')}
      onWordLookup={() => updateGameState('word-lookup')}
      onHelp={() => updateGameState('help')}
      onAbout={() => updateGameState('about')}
      onLogout={handleLogout}
      onLogin={auth.switchToLogin}
    />
  );

  if (gameState === 'difficulty-selection') {
    return (
      <div className="app">
        <DifficultySelection onSelectDifficulty={handleSelectDifficulty} />
      </div>
    );
  }

  if (gameState === 'playing') {
    return (
      <GameScreen
        mode={gameMode}
        userId={auth.user?.id}
        user={auth.user}
        isGuest={auth.isGuest}
        useTimer={timerEnabled}
        onGameComplete={handleGameComplete}
        onExit={resetGame}
      />
    );
  }

  if (gameState === 'results' && gameResults) {
    return (
      <div className="app">
        <GameResults
          results={gameResults}
          onPlayAgain={resetGame}
          timerEnabled={timerEnabled}
        />
      </div>
    );
  }

  if (gameState === 'history' && auth.user) {
    return (
      <>
        <GameHistory onBack={goBack} onMenuClick={handleMenuClick} userId={auth.user.id} />
        {menu}
      </>
    );
  }

  if (gameState === 'word-lookup') {
    return (
      <>
        <WordLookup onBack={goBack} onMenuClick={handleMenuClick} />
        {menu}
      </>
    );
  }

  if (gameState === 'profile' && auth.user) {
    return (
      <>
        <Profile
          user={auth.user}
          onBack={goBack}
          onMenuClick={handleMenuClick}
          onLogout={handleLogout}
          onUpdateProfile={auth.handleUpdateProfile}
        />
        {menu}
      </>
    );
  }

  if (gameState === 'settings') {
    return (
      <>
        <Settings user={auth.user} onBack={goBack} onMenuClick={handleMenuClick} />
        {menu}
      </>
    );
  }

  if (gameState === 'help') {
    return (
      <>
        <Help onBack={goBack} onMenuClick={handleMenuClick} />
        {menu}
      </>
    );
  }

  if (gameState === 'about') {
    return (
      <>
        <About onBack={goBack} onMenuClick={handleMenuClick} />
        {menu}
      </>
    );
  }

  // The start screen, and the fallback for any state that no longer applies
  // (a page that needs an account after logging out, results with no game)
  return (
    <div className="app">
      <StartScreen onSelectMode={handleSelectMode} onMenuClick={handleMenuClick} />
      {menu}
    </div>
  );
}

export default App;

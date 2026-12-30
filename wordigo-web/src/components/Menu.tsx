import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useFeatures } from '../hooks/useFeatures';
import { useAdminLevel } from '../hooks/useAdminLevel';
import './Menu.css';

interface MenuProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Every page the menu leads to, in order. Defined once, here. */
const MENU_ITEMS: Array<{ label: string; path: string; needsAccount?: boolean; needsPayments?: boolean; needsAdmin?: boolean }> = [
  // The start screen: the way back to it from any page
  { label: 'home', path: '/' },
  { label: 'themed runs', path: '/themes' },
  { label: 'pro·file', path: '/profile', needsAccount: true },
  { label: 'lex·i·con', path: '/lexicon' },
  { label: 'prog·ress', path: '/progress' },
  { label: 'lead·er·boards', path: '/leaderboards' },
  { label: 'game his·to·ry', path: '/history', needsAccount: true },
  { label: 'class·es', path: '/classes', needsAccount: true },
  // Only when there is something to buy
  { label: 'sub·scrip·tion', path: '/plan', needsAccount: true, needsPayments: true },
  { label: 'word look·up', path: '/lookup' },
  { label: 'set·tings', path: '/settings' },
  { label: 'help & tu·to·ri·al', path: '/help' },
  { label: 'a·bout de·find·able', path: '/about' },
  // Only for an admin, of any level
  { label: 'ad·min', path: '/admin', needsAdmin: true },
];

const Menu: React.FC<MenuProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const { user, isGuest, logOut } = useAuth();
  const features = useFeatures();
  // Asked only once the menu is opened
  const isAdmin = useAdminLevel(isOpen).level !== null;

  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isAnimating, setIsAnimating] = useState(false);

  useEffect(() => {
    if (isOpen) {
      // Render closed first, then open on the next frames, so it slides down
      let second = 0;
      const first = requestAnimationFrame(() => {
        setShouldRender(true);
        second = requestAnimationFrame(() => setIsAnimating(true));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }

    // Wait for the slide-up to finish before removing the panel
    const closing = requestAnimationFrame(() => setIsAnimating(false));
    const timer = setTimeout(() => setShouldRender(false), 300); // Matches the transition
    return () => {
      cancelAnimationFrame(closing);
      clearTimeout(timer);
    };
  }, [isOpen]);

  // Esc closes the menu
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!shouldRender) return null;

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  return (
    <div className={`menu-panel ${isAnimating ? 'is-open' : ''}`}>
      <div className="menu-header">
        <h2 className="menu-title">me·nu</h2>
        <button className="menu-close" onClick={onClose} aria-label="Close menu">
          ✕
        </button>
      </div>

      <div className="menu-content">
        {user && (
          <div className="menu-user-section">
            <div className="menu-user-avatar">
              {user.profilePicture ? (
                <img src={user.profilePicture} alt="" />
              ) : (
                <div className="menu-user-initials">
                  {user.username.charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            <div className="menu-user-info">
              <div className="menu-user-name">{user.name || user.username}</div>
              <div className="menu-user-email">@{user.username}</div>
            </div>
          </div>
        )}

        {isGuest && (
          <div className="menu-guest-section">
            <div className="menu-guest-text">Playing as Guest</div>
            <button className="menu-guest-login" onClick={() => go('/login')}>
              Log in or sign up to save progress
            </button>
          </div>
        )}

        <nav className="menu-nav" aria-label="Pages">
          {MENU_ITEMS.filter(item => (!item.needsAccount || user) && (!item.needsPayments || features.payments) && (!item.needsAdmin || isAdmin)).map(item => (
            <button key={item.path} className="menu-item" onClick={() => go(item.path)}>
              <span className="menu-item-text">{item.label}</span>
            </button>
          ))}
        </nav>

        {user && (
          <div className="menu-footer">
            <button
              className="menu-logout"
              onClick={() => {
                logOut();
                go('/');
              }}
            >
              Log Out
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default Menu;

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMenu } from '../hooks/useMenu';
import './PageHeader.css';

interface PageHeaderProps {
  /** The page's name, set like a headword: "set·tings" */
  title: string;
}

/**
 * The bar across the top of every page but the game: back, the page's name,
 * and the menu.
 */
const PageHeader: React.FC<PageHeaderProps> = ({ title }) => {
  const navigate = useNavigate();
  const { toggleMenu } = useMenu();

  // Back goes where the player came from. Someone who arrived straight at
  // this page (a link, a refresh in a new tab) has nowhere to go back to, so
  // they go to the start screen.
  const goBack = () => {
    const cameFromInside = typeof window.history.state?.idx === 'number' && window.history.state.idx > 0;
    if (cameFromInside) navigate(-1);
    else navigate('/');
  };

  return (
    <header className="page-header">
      <div className="header-left">
        <button className="back-button" onClick={goBack} aria-label="Back">
          ←
        </button>
      </div>

      <h1 className="page-title">{title}</h1>

      <div className="header-right">
        <button className="menu-button" onClick={toggleMenu} aria-label="Menu">
          <div className="hamburger-line"></div>
          <div className="hamburger-line"></div>
          <div className="hamburger-line"></div>
        </button>
      </div>
    </header>
  );
};

export default PageHeader;

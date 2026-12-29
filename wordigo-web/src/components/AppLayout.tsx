import { useCallback, useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { MenuContext } from '../hooks/useMenu';
import Menu from './Menu';

/**
 * The frame around every page that has the menu: the page itself, and the one
 * menu panel they all share. Going to another page closes the menu.
 */
export default function AppLayout() {
  const location = useLocation();
  // Remember which page the menu was opened on: on any other page it is closed
  const [openOn, setOpenOn] = useState<string | null>(null);
  const isOpen = openOn === location.key;

  const toggleMenu = useCallback(() => {
    setOpenOn(current => (current === location.key ? null : location.key));
  }, [location.key]);

  const close = useCallback(() => setOpenOn(null), []);
  const controls = useMemo(() => ({ toggleMenu }), [toggleMenu]);

  return (
    <MenuContext.Provider value={controls}>
      <Outlet />
      <Menu isOpen={isOpen} onClose={close} />
    </MenuContext.Provider>
  );
}

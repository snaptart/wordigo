import { createContext, useContext } from 'react';

/** Opens and closes the one menu, which AppLayout owns. */
export interface MenuControls {
  toggleMenu: () => void;
}

export const MenuContext = createContext<MenuControls>({ toggleMenu: () => undefined });

export function useMenu(): MenuControls {
  return useContext(MenuContext);
}

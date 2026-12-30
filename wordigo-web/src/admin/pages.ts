import type { ComponentType } from 'react';
import Overview from './Overview';
import Usage from './Usage';
import Review from './Review';
import Inspector from './Inspector';

/**
 * Every admin page, in the order the navigation shows them. Defined once,
 * here: the navigation and the routes are both made from this list.
 *
 * `level` is the lowest admin level that may open the page (the names are
 * the server's: wordigo-backend/src/admin/levels.ts). A page above the
 * admin's level is not listed and its address leads back to the overview.
 * That is tidiness; the page's endpoints are what refuse.
 *
 * Adding a page: see "Adding an admin page" in wordigo-backend/README.md.
 */
export interface AdminPage {
  /** Under /admin. '' is the page /admin itself opens on. */
  path: string;
  label: string;
  level: string;
  Component: ComponentType;
}

export const ADMIN_PAGES: AdminPage[] = [
  { path: '', label: 'overview', level: 'viewer', Component: Overview },
  { path: 'usage', label: 'usage', level: 'viewer', Component: Usage },
  // Reading these needs the viewer level; the controls that decide a word are shown to an editor
  { path: 'words', label: 'word review', level: 'viewer', Component: Review },
  { path: 'lookup', label: 'word inspector', level: 'viewer', Component: Inspector },
];

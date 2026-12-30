import { useMemo } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { getSession, statusOf } from './adminApi';
import { ADMIN_PAGES } from './pages';
import { AdminContext, levelAllows, useAdminData } from './admin';
import { Load } from './ui';
import './admin.css';

/**
 * The admin section: its frame, its navigation and its pages.
 *
 * Loaded only when an admin opens /admin (see App.tsx), so players do not
 * download it. The pages come from the list in pages.ts.
 */
export default function AdminApp() {
  const session = useAdminData(getSession);

  const admin = useMemo(() => {
    const data = session.data;
    if (!data) return null;
    return { session: data, can: (needed: string) => levelAllows(data.levels, data.level, needed) };
  }, [session.data]);

  // The level was taken away since the page was opened: there is no admin here any more
  if (session.error !== undefined && statusOf(session.error) === 404) {
    return <Navigate to="/" replace />;
  }

  if (!admin) {
    return (
      <div className="admin">
        <main className="admin-main"><Load from={session}>{() => null}</Load></main>
      </div>
    );
  }

  const pages = ADMIN_PAGES.filter(page => admin.can(page.level));

  return (
    <AdminContext.Provider value={admin}>
      <div className="admin">
        <header className="admin-header">
          <span className="admin-title">de·find·able <span className="admin-title-tag">admin</span></span>
          <nav className="admin-nav" aria-label="Admin pages">
            {pages.map(page => (
              // The whole address, not one relative to the page being shown: under a "/*" route
              // a relative link is worked out from wherever the admin already is
              <NavLink key={page.path} to={page.path ? `/admin/${page.path}` : '/admin'} end={page.path === ''} className="admin-nav-link">
                {page.label}
              </NavLink>
            ))}
          </nav>
          <span className="admin-who">
            {admin.session.username} · {admin.session.level}
          </span>
          <Link to="/" className="admin-nav-link admin-leave">back to the game</Link>
        </header>

        <main className="admin-main">
          <Routes>
            {pages.map(page => (
              page.path === ''
                ? <Route key="index" index element={<page.Component />} />
                : <Route key={page.path} path={page.path} element={<page.Component />} />
            ))}
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </main>
      </div>
    </AdminContext.Provider>
  );
}

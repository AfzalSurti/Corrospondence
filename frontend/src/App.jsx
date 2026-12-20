// Page layout, login state and the list of pages (routes).
import { createContext, useContext, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router';
import { api } from './api.js';
import { LoginPage } from './pages/LoginPage.jsx';
import { ProjectListPage } from './pages/ProjectListPage.jsx';
import { ProjectFormPage } from './pages/ProjectFormPage.jsx';
import { ProjectPage } from './pages/ProjectPage.jsx';
import { AdminUsersPage } from './pages/AdminUsersPage.jsx';
import { AdminActivityPage } from './pages/AdminActivityPage.jsx';
import { AccountPage } from './pages/AccountPage.jsx';
import { ClausesPage } from './pages/ClausesPage.jsx';
import { ChangesPage } from './pages/ChangesPage.jsx';
import { LettersPage } from './pages/LettersPage.jsx';
import { IncomingPage } from './pages/IncomingPage.jsx';
import { LetterPage } from './pages/LetterPage.jsx';
import { AdminAiUsagePage } from './pages/AdminAiUsagePage.jsx';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function App() {
  const [user, setUser] = useState(undefined); // undefined = still checking, null = logged out

  useEffect(() => {
    api('/me').then(setUser).catch(() => setUser(null));
  }, []);

  if (user === undefined) return <p className="center muted">Loading…</p>;

  return (
    <AuthContext.Provider value={{ user, setUser }}>
      {user ? (
        <Layout>
          <Routes>
            <Route path="/" element={<ProjectListPage />} />
            <Route path="/projects/new" element={<ProjectFormPage />} />
            <Route path="/projects/:projectId" element={<ProjectPage />} />
            <Route path="/projects/:projectId/edit" element={<ProjectFormPage />} />
            <Route path="/projects/:projectId/clauses" element={<ClausesPage />} />
            <Route path="/projects/:projectId/changes" element={<ChangesPage />} />
            <Route path="/projects/:projectId/letters" element={<LettersPage />} />
            <Route path="/projects/:projectId/letters/:letterId" element={<LetterPage />} />
            <Route path="/projects/:projectId/incoming/new" element={<IncomingPage key="new" />} />
            <Route path="/projects/:projectId/incoming/:incomingId" element={<IncomingPage />} />
            <Route path="/account" element={<AccountPage />} />
            {user.role === 'admin' && <Route path="/admin/users" element={<AdminUsersPage />} />}
            {user.role === 'admin' && <Route path="/admin/activity" element={<AdminActivityPage />} />}
            {user.role === 'admin' && <Route path="/admin/ai-usage" element={<AdminAiUsagePage />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      ) : (
        <Routes>
          <Route path="*" element={<LoginPage />} />
        </Routes>
      )}
    </AuthContext.Provider>
  );
}

function Layout({ children }) {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();

  async function logout() {
    await api('/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    navigate('/');
  }

  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">AE Correspondence</Link>
        <nav>
          <NavLink to="/" end>Projects</NavLink>
          {user.role === 'admin' && <NavLink to="/admin/users">Users</NavLink>}
          {user.role === 'admin' && <NavLink to="/admin/activity">Activity</NavLink>}
          {user.role === 'admin' && <NavLink to="/admin/ai-usage">AI usage</NavLink>}
        </nav>
        <div className="who">
          <NavLink to="/account">{user.name}{user.role === 'admin' ? ' (admin)' : ''}</NavLink>
          <button className="link" onClick={logout}>Log out</button>
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}

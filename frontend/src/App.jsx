// Page layout, login state and the list of pages (routes).
import { createContext, useContext, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router';
import { api, projectName } from './api.js';
import { DialogProvider, Icon, Loading, Stone, stoneText } from './components/ui.jsx';
import { ProjectNav } from './components/ProjectNav.jsx';
import { ProjectContext, useLoadProject } from './hooks.js';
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

  if (user === undefined) return <Loading />;

  return (
    <AuthContext.Provider value={{ user, setUser }}>
      {user ? (
        <DialogProvider><Layout>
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
        </Layout></DialogProvider>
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
  const { pathname } = useLocation();
  const match = useMatch('/projects/:projectId/*');
  const projectId = match && match.params.projectId !== 'new' ? match.params.projectId : null;
  const projectState = useLoadProject(projectId);
  const [project] = projectState;
  const [open, setOpen] = useState(false); // side bar on phones

  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  async function logout() {
    await api('/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    navigate('/');
  }

  return (
    <ProjectContext.Provider value={projectState}>
      <div className="shell">
        <a className="skip" href="#main">Skip to the page</a>
        <header className="topbar">
          <button className="icon-button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name={open ? 'close' : 'menu'} />
          </button>
          <Link to="/" className="brand">AE Correspondence</Link>
        </header>
        {open && <div className="scrim" onClick={() => setOpen(false)} />}
        <aside className={`sidebar ${open ? 'open' : ''}`}>
          <Link to="/" className="brand">AE Correspondence</Link>
          <nav aria-label="Main">
            <NavLink to="/" end><Icon name="folder" />Projects</NavLink>
          </nav>
          {projectId && (
            <div className="side-project">
              <div className="side-project-name">
                <Stone text={stoneText(project)} size={34} />
                <span>{projectName(project) || 'Loading…'}</span>
              </div>
              <ProjectNav projectId={projectId} counts={project?.counts} />
            </div>
          )}
          {user.role === 'admin' && (
            <nav aria-label="Admin" className="side-admin">
              <span className="side-label">Admin</span>
              <NavLink to="/admin/users"><Icon name="users" />People</NavLink>
              <NavLink to="/admin/activity"><Icon name="clock" />Activity</NavLink>
              <NavLink to="/admin/ai-usage"><Icon name="chart" />AI usage</NavLink>
            </nav>
          )}
          <div className="side-foot">
            <NavLink to="/account"><Icon name="user" /><span>{user.name}<small>{user.role === 'admin' ? 'Admin' : 'My account'}</small></span></NavLink>
            <button className="icon-button" onClick={logout} aria-label="Log out" title="Log out"><Icon name="logout" /></button>
          </div>
        </aside>
        {projectId && <div className="phone-nav"><ProjectNav projectId={projectId} counts={project?.counts} /></div>}
        <main id="main">{children}</main>
      </div>
    </ProjectContext.Provider>
  );
}

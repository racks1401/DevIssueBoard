import { useEffect, useState } from 'react';
import { api, getStoredToken, setStoredToken } from './api/client';
import type { ProjectSummary, User } from './api/types';
import { BoardPage } from './pages/BoardPage';
import { LoginPage } from './pages/LoginPage';
import { ProjectsPage } from './pages/ProjectsPage';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [selectedProject, setSelectedProject] = useState<ProjectSummary | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    setSelectedProject(null);
  }

  if (checkingAuth) {
    return (
      <div className="app-shell">
        <div className="auth-container">Loading workspace...</div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {user && (
        <header className="topbar">
          <div className="topbar-brand">
            <span className="brand-mark">DI</span>
            <span>DevIssueBoard</span>
          </div>
          <div className="topbar-right">
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {user.name} ({user.email})
            </span>
            <button type="button" className="btn btn-sm" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        </header>
      )}

      {!user ? (
        <LoginPage onAuthenticated={setUser} />
      ) : !selectedProject ? (
        <ProjectsPage onSelectProject={setSelectedProject} />
      ) : (
        <BoardPage
          project={selectedProject}
          onBackToProjects={() => setSelectedProject(null)}
        />
      )}
    </div>
  );
}

export default App;

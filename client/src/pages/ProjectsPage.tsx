import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import type { ProjectSummary } from '../api/types';

interface ProjectsPageProps {
  onSelectProject: (project: ProjectSummary) => void;
}

export function ProjectsPage({ onSelectProject }: ProjectsPageProps) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [projectKey, setProjectKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  async function loadProjects() {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listProjects();
      setProjects(data.projects);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProjects();
  }, []);

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const { project } = await api.createProject({
        projectKey: projectKey.toUpperCase(),
        name,
        description
      });
      setProjects((prev) => [project, ...prev]);
      setProjectKey('');
      setName('');
      setDescription('');
      setShowCreate(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="page-container">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Engineering Projects</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            Select a workspace to manage sprints, backlog, and Kanban issues.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreate((prev) => !prev)}
        >
          {showCreate ? 'Cancel' : '+ New Project'}
        </button>
      </div>

      {error && (
        <div className="alert-error" style={{ marginTop: 14 }}>
          {error}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateProject}
          className="project-card"
          style={{ marginTop: 16, maxWidth: 520 }}
        >
          <strong>Create Project</strong>
          <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 10 }}>
            <div>
              <label className="form-label">Project Key</label>
              <input
                className="input"
                value={projectKey}
                onChange={(e) => setProjectKey(e.target.value.toUpperCase())}
                required
                pattern="[A-Z]{2,8}"
                placeholder="ENG"
              />
            </div>
            <div>
              <label className="form-label">Name</label>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Core Platform"
              />
            </div>
          </div>
          <div>
            <label className="form-label">Description</label>
            <input
              className="input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Backend services and sprint board"
            />
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p style={{ marginTop: 20 }}>Loading projects...</p>
      ) : projects.length === 0 ? (
        <div className="project-card" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            You are not a member of any projects yet. Create one to get started.
          </p>
        </div>
      ) : (
        <div className="projects-grid">
          {projects.map((proj) => (
            <div key={proj.id} className="project-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="project-key">{proj.projectKey}</span>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{proj.role}</span>
              </div>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>{proj.name}</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                  {proj.description || 'No description provided'}
                </p>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 'auto',
                  paddingTop: 8,
                  borderTop: '1px solid var(--surface-muted)'
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {proj.issueCount ?? 0} issues • {proj.memberCount ?? 1} members
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onSelectProject(proj)}
                >
                  Open Board
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

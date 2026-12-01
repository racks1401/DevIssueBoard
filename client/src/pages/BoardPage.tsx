import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import {
  ISSUE_STATUSES,
  type Issue,
  type IssuePriority,
  type IssueStatus,
  type IssueType,
  type Label,
  type ProjectMember,
  type ProjectRole,
  type ProjectSummary,
  type Sprint
} from '../api/types';
import { IssueCard } from '../components/IssueCard';
import { IssueModal } from '../components/IssueModal';

interface BoardPageProps {
  project: ProjectSummary;
  onBackToProjects: () => void;
}

export function BoardPage({ project, onBackToProjects }: BoardPageProps) {
  const [projectInfo, setProjectInfo] = useState<ProjectSummary>(project);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);

  const [viewMode, setViewMode] = useState<'board' | 'backlog'>('board');
  const [sprintFilter, setSprintFilter] = useState<string>('active');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [labelFilter, setLabelFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeIssueKey, setActiveIssueKey] = useState<string | null | undefined>(undefined);
  const [showSprintForm, setShowSprintForm] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  const [sprintName, setSprintName] = useState('');
  const [sprintGoal, setSprintGoal] = useState('');
  const [sprintStart, setSprintStart] = useState('');
  const [sprintEnd, setSprintEnd] = useState('');
  const [sprintStatus, setSprintStatus] = useState<'planned' | 'active'>('planned');

  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<ProjectRole>('member');
  const [labelName, setLabelName] = useState('');
  const [labelColor, setLabelColor] = useState('#2563EB');

  const canEdit = projectInfo.role === 'admin' || projectInfo.role === 'member';
  const isAdmin = projectInfo.role === 'admin';

  const activeSprint = useMemo(
    () => sprints.find((s) => s.status === 'active') ?? null,
    [sprints]
  );

  const loadMetadataAndSprints = useCallback(async () => {
    const [projRes, sprintsRes] = await Promise.all([
      api.getProject(project.id),
      api.listSprints(project.id)
    ]);
    setProjectInfo(projRes.project);
    setMembers(projRes.members);
    setLabels(projRes.labels);
    setSprints(sprintsRes.sprints);
    return sprintsRes.sprints;
  }, [project.id]);

  const loadIssues = useCallback(
    async (sprintList: Sprint[]) => {
      const filters: Parameters<typeof api.listIssues>[1] = {};

      if (viewMode === 'backlog') {
        filters.sprintId = 'backlog';
      } else if (sprintFilter === 'active') {
        const currentActive = sprintList.find((s) => s.status === 'active');
        if (currentActive) {
          filters.sprintId = currentActive.id;
        }
      } else if (sprintFilter === 'backlog') {
        filters.sprintId = 'backlog';
      } else if (sprintFilter !== 'all') {
        filters.sprintId = Number(sprintFilter);
      }

      if (assigneeFilter === 'unassigned') {
        filters.assigneeId = 'unassigned';
      } else if (assigneeFilter) {
        filters.assigneeId = Number(assigneeFilter);
      }
      if (priorityFilter) filters.priority = priorityFilter as IssuePriority;
      if (typeFilter) filters.issueType = typeFilter as IssueType;
      if (labelFilter) filters.labelId = Number(labelFilter);
      if (searchQuery.trim()) filters.q = searchQuery.trim();

      const res = await api.listIssues(project.id, filters);
      setIssues(res.issues);
    },
    [
      project.id,
      viewMode,
      sprintFilter,
      assigneeFilter,
      priorityFilter,
      typeFilter,
      labelFilter,
      searchQuery
    ]
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sprintList = await loadMetadataAndSprints();
      await loadIssues(sprintList);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load board');
    } finally {
      setLoading(false);
    }
  }, [loadMetadataAndSprints, loadIssues]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  async function handleStatusChange(issueKey: string, nextStatus: IssueStatus) {
    setError(null);
    try {
      await api.updateIssue(project.id, issueKey, { status: nextStatus });
      await loadIssues(sprints);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update status');
    }
  }

  async function handleAssignSprint(issueKey: string, targetSprintId: string) {
    setError(null);
    try {
      await api.assignIssueToSprint(
        project.id,
        targetSprintId === '' ? 'backlog' : Number(targetSprintId),
        issueKey
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to move issue');
    }
  }

  async function handleCreateSprint(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createSprint(project.id, {
        name: sprintName,
        goal: sprintGoal,
        startDate: sprintStart,
        endDate: sprintEnd,
        status: sprintStatus
      });
      setSprintName('');
      setSprintGoal('');
      setSprintStart('');
      setSprintEnd('');
      setShowSprintForm(false);
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create sprint');
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.addMember(project.id, { email: memberEmail, role: memberRole });
      setMemberEmail('');
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add member');
    }
  }

  async function handleCreateLabel(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createLabel(project.id, { name: labelName, color: labelColor });
      setLabelName('');
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create label');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div className="board-toolbar">
        <div className="toolbar-group">
          <button type="button" className="btn btn-sm" onClick={onBackToProjects}>
            ← Projects
          </button>
          <span className="project-key">{projectInfo.projectKey}</span>
          <strong>{projectInfo.name}</strong>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>({projectInfo.role})</span>
        </div>

        <div className="toolbar-group">
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'board' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('board')}
            >
              Kanban Board
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'backlog' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('backlog')}
            >
              Backlog
            </button>
          </div>

          {viewMode === 'board' && (
            <select
              aria-label="Sprint Filter"
              className="select"
              style={{ width: 'auto' }}
              value={sprintFilter}
              onChange={(e) => setSprintFilter(e.target.value)}
            >
              <option value="active">
                Active Sprint {activeSprint ? `(${activeSprint.name})` : '(None)'}
              </option>
              <option value="all">All Issues</option>
              <option value="backlog">Backlog Only</option>
              {sprints.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.name} [{sp.status}]
                </option>
              ))}
            </select>
          )}

          {canEdit && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowSprintForm((v) => !v)}
              >
                + Sprint
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowSettingsModal(true)}
              >
                Team & Labels
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setActiveIssueKey(null)}
              >
                + New Issue
              </button>
            </>
          )}
        </div>
      </div>

      <div className="filter-bar">
        <input
          className="input"
          placeholder="Search key or title..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <select
          className="select"
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
        >
          <option value="">All Assignees</option>
          <option value="unassigned">Unassigned</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
        >
          <option value="">All Priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select
          className="select"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="">All Types</option>
          <option value="bug">Bug</option>
          <option value="feature">Feature</option>
          <option value="task">Task</option>
        </select>
        <select
          className="select"
          value={labelFilter}
          onChange={(e) => setLabelFilter(e.target.value)}
        >
          <option value="">All Labels</option>
          {labels.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        {(assigneeFilter || priorityFilter || typeFilter || labelFilter || searchQuery) && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setAssigneeFilter('');
              setPriorityFilter('');
              setTypeFilter('');
              setLabelFilter('');
              setSearchQuery('');
            }}
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <div className="alert-error" style={{ margin: '12px 20px 0' }}>
          {error}
        </div>
      )}

      {showSprintForm && (
        <form
          onSubmit={handleCreateSprint}
          style={{
            background: 'var(--surface)',
            borderBottom: '1px solid var(--border)',
            padding: '12px 20px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'end'
          }}
        >
          <div>
            <label className="form-label">Sprint Name</label>
            <input
              className="input"
              required
              value={sprintName}
              onChange={(e) => setSprintName(e.target.value)}
              placeholder="Sprint 3"
            />
          </div>
          <div>
            <label className="form-label">Goal</label>
            <input
              className="input"
              value={sprintGoal}
              onChange={(e) => setSprintGoal(e.target.value)}
              placeholder="Ship auth and board polish"
            />
          </div>
          <div>
            <label className="form-label">Start Date</label>
            <input
              type="date"
              className="input"
              required
              value={sprintStart}
              onChange={(e) => setSprintStart(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label">End Date</label>
            <input
              type="date"
              className="input"
              required
              value={sprintEnd}
              onChange={(e) => setSprintEnd(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label">Status</label>
            <select
              className="select"
              value={sprintStatus}
              onChange={(e) => setSprintStatus(e.target.value as 'planned' | 'active')}
            >
              <option value="planned">Planned</option>
              <option value="active">Active</option>
            </select>
          </div>
          <button type="submit" className="btn btn-primary">
            Create Sprint
          </button>
        </form>
      )}

      {loading ? (
        <div className="page-container">Loading board...</div>
      ) : viewMode === 'board' ? (
        <div className="kanban-wrapper">
          <div className="kanban-board">
            {ISSUE_STATUSES.map((col) => {
              const colIssues = issues.filter((i) => i.status === col.key);
              const colPoints = colIssues.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
              return (
                <section key={col.key} className="kanban-column" data-testid={`column-${col.key}`}>
                  <div className="column-header">
                    <span>{col.label}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {colIssues.length} • {colPoints} pts
                    </span>
                  </div>
                  <div className="column-cards">
                    {colIssues.map((issue) => (
                      <IssueCard
                        key={issue.id}
                        issue={issue}
                        canEdit={canEdit}
                        onOpen={(key) => setActiveIssueKey(key)}
                        onStatusChange={handleStatusChange}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="page-container">
          <table className="backlog-table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Title</th>
                <th>Type</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Points</th>
                <th>Assignee</th>
                <th>Move to Sprint</th>
              </tr>
            </thead>
            <tbody>
              {issues.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ color: 'var(--text-muted)' }}>
                    No backlog issues match the current filters.
                  </td>
                </tr>
              )}
              {issues.map((issue) => (
                <tr key={issue.id}>
                  <td className="issue-key">{issue.issueKey}</td>
                  <td>
                    <span className="issue-title" onClick={() => setActiveIssueKey(issue.issueKey)}>
                      {issue.title}
                    </span>
                  </td>
                  <td>
                    <span className={`badge badge-${issue.issueType}`}>{issue.issueType}</span>
                  </td>
                  <td>
                    <span className={`badge priority-${issue.priority}`}>{issue.priority}</span>
                  </td>
                  <td>{issue.status}</td>
                  <td>{issue.storyPoints ?? '—'}</td>
                  <td>{issue.assigneeName ?? 'Unassigned'}</td>
                  <td>
                    {canEdit ? (
                      <select
                        className="select"
                        value={issue.sprintId ?? ''}
                        onChange={(e) => handleAssignSprint(issue.issueKey, e.target.value)}
                      >
                        <option value="">Backlog</option>
                        {sprints.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            {sp.name} ({sp.status})
                          </option>
                        ))}
                      </select>
                    ) : (
                      issue.sprintName ?? 'Backlog'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeIssueKey !== undefined && (
        <IssueModal
          projectId={project.id}
          issueKey={activeIssueKey}
          members={members}
          labels={labels}
          sprints={sprints}
          canEdit={canEdit}
          defaultSprintId={
            sprintFilter === 'active'
              ? activeSprint?.id ?? null
              : sprintFilter !== 'all' && sprintFilter !== 'backlog'
                ? Number(sprintFilter)
                : null
          }
          onClose={() => setActiveIssueKey(undefined)}
          onSaved={() => void refreshAll()}
        />
      )}

      {showSettingsModal && (
        <div className="modal-backdrop" onClick={() => setShowSettingsModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Project Team & Labels</strong>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowSettingsModal(false)}
              >
                Close
              </button>
            </div>

            <div className="modal-grid">
              <div>
                <h4 style={{ marginTop: 0 }}>Members ({members.length})</h4>
                {members.map((m) => (
                  <div key={m.id} className="timeline-item">
                    <strong>{m.name}</strong> ({m.email}) — <code>{m.role}</code>
                  </div>
                ))}

                {isAdmin && (
                  <form onSubmit={handleAddMember} style={{ marginTop: 14 }}>
                    <label className="form-label">Add Member by Email</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        type="email"
                        className="input"
                        required
                        value={memberEmail}
                        onChange={(e) => setMemberEmail(e.target.value)}
                        placeholder="user@acme.dev"
                      />
                      <select
                        className="select"
                        style={{ width: 120 }}
                        value={memberRole}
                        onChange={(e) => setMemberRole(e.target.value as ProjectRole)}
                      >
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button type="submit" className="btn btn-primary">
                        Add
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div>
                <h4 style={{ marginTop: 0 }}>Labels ({labels.length})</h4>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                  {labels.map((l) => (
                    <span
                      key={l.id}
                      className="label-chip"
                      style={{ backgroundColor: `${l.color}20`, color: l.color }}
                    >
                      {l.name}
                    </span>
                  ))}
                </div>
                {canEdit && (
                  <form onSubmit={handleCreateLabel}>
                    <label className="form-label">New Label</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input"
                        required
                        value={labelName}
                        onChange={(e) => setLabelName(e.target.value)}
                        placeholder="backend"
                      />
                      <input
                        type="color"
                        value={labelColor}
                        onChange={(e) => setLabelColor(e.target.value)}
                        style={{ width: 42, height: 34, padding: 2 }}
                      />
                      <button type="submit" className="btn btn-primary">
                        Create
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

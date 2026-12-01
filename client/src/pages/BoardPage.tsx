import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import {
  ISSUE_STATUSES,
  type Issue,
  type IssuePriority,
  type IssueStatus,
  type IssueType,
  type Label,
  type ProjectMember,
  type ProjectSummary,
  type ProjectWorkflowConfig,
  type SavedView,
  type Sprint
} from '../api/types';
import { AnalyticsPanel } from '../components/AnalyticsPanel';
import { IssueCard } from '../components/IssueCard';
import { IssueModal } from '../components/IssueModal';
import { ProjectSettingsModal } from '../components/ProjectSettingsModal';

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
  const [workflowConfig, setWorkflowConfig] = useState<ProjectWorkflowConfig | null>(null);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);

  const [viewMode, setViewMode] = useState<'board' | 'backlog' | 'analytics'>('board');
  const [sprintFilter, setSprintFilter] = useState<string>('active');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [labelFilter, setLabelFilter] = useState<string>('');
  const [structuredQuery, setStructuredQuery] = useState<string>('');

  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<string>('');
  const [bulkSprint, setBulkSprint] = useState<string>('');
  const [bulkAssignee, setBulkAssignee] = useState<string>('');

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeIssueKey, setActiveIssueKey] = useState<string | null | undefined>(undefined);
  const [showSprintForm, setShowSprintForm] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showCompleteDialog, setShowCompleteDialog] = useState(false);

  const [sprintName, setSprintName] = useState('');
  const [sprintGoal, setSprintGoal] = useState('');
  const [sprintStart, setSprintStart] = useState('');
  const [sprintEnd, setSprintEnd] = useState('');
  const [sprintStatus, setSprintStatus] = useState<'planned' | 'active'>('planned');

  const [rolloverTarget, setRolloverTarget] = useState<'backlog' | 'sprint'>('backlog');
  const [targetSprintId, setTargetSprintId] = useState<string>('');
  const [viewName, setViewName] = useState('');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const canEdit = projectInfo.role === 'admin' || projectInfo.role === 'member';
  const isAdmin = projectInfo.role === 'admin';

  const activeSprint = useMemo(
    () => sprints.find((s) => s.status === 'active') ?? null,
    [sprints]
  );

  const plannedSprints = useMemo(
    () => sprints.filter((s) => s.status === 'planned'),
    [sprints]
  );

  const wipMap = useMemo(() => {
    const m = new Map<IssueStatus, number>();
    for (const limit of workflowConfig?.wipLimits ?? []) {
      m.set(limit.status, limit.maxItems);
    }
    return m;
  }, [workflowConfig]);

  const loadMetadataAndSprints = useCallback(async () => {
    const [projRes, sprintsRes, wfRes, viewsRes] = await Promise.all([
      api.getProject(project.id),
      api.listSprints(project.id),
      api.getWorkflowConfig(project.id),
      api.listSavedViews(project.id)
    ]);
    setProjectInfo(projRes.project);
    setMembers(projRes.members);
    setLabels(projRes.labels);
    setSprints(sprintsRes.sprints);
    setWorkflowConfig(wfRes);
    setSavedViews(viewsRes.views);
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
      if (structuredQuery.trim()) filters.query = structuredQuery.trim();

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
      structuredQuery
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

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if (e.key === 'Escape') {
        setActiveIssueKey(undefined);
        setShowSettingsModal(false);
        setShowCompleteDialog(false);
        setShowSprintForm(false);
        return;
      }

      if (isTyping) return;

      if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'c' && canEdit && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setActiveIssueKey(null);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canEdit]);

  function toggleSelect(issueKey: string) {
    setSelectedKeys((prev) =>
      prev.includes(issueKey) ? prev.filter((k) => k !== issueKey) : [...prev, issueKey]
    );
  }

  async function handleStatusChange(issueKey: string, nextStatus: IssueStatus) {
    setError(null);
    try {
      await api.updateIssue(project.id, issueKey, { status: nextStatus });
      await loadIssues(sprints);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update status');
    }
  }

  async function handleBulkApply() {
    if (selectedKeys.length === 0) return;
    setError(null);
    const updates: Parameters<typeof api.bulkUpdateIssues>[1]['updates'] = {};
    if (bulkStatus) updates.status = bulkStatus as IssueStatus;
    if (bulkSprint === 'backlog') updates.sprintId = null;
    else if (bulkSprint) updates.sprintId = Number(bulkSprint);
    if (bulkAssignee === 'unassigned') updates.assigneeId = null;
    else if (bulkAssignee) updates.assigneeId = Number(bulkAssignee);

    if (Object.keys(updates).length === 0) return;
    try {
      await api.bulkUpdateIssues(project.id, { issueKeys: selectedKeys, updates });
      setSelectedKeys([]);
      setBulkStatus('');
      setBulkSprint('');
      setBulkAssignee('');
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Bulk update failed');
    }
  }

  async function handleAssignSprint(issueKey: string, target: string) {
    setError(null);
    try {
      await api.assignIssueToSprint(
        project.id,
        target === '' ? 'backlog' : Number(target),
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

  async function handleCompleteSprint(e: FormEvent) {
    e.preventDefault();
    if (!activeSprint) return;
    setError(null);
    try {
      await api.completeSprint(project.id, activeSprint.id, {
        rolloverTarget,
        targetSprintId: rolloverTarget === 'sprint' && targetSprintId ? Number(targetSprintId) : null
      });
      setShowCompleteDialog(false);
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to complete sprint');
    }
  }

  async function handleSaveView() {
    if (!viewName.trim()) return;
    setError(null);
    try {
      await api.createSavedView(project.id, {
        name: viewName.trim(),
        queryString: structuredQuery,
        filters: {
          sprintFilter,
          assigneeFilter,
          priorityFilter,
          typeFilter,
          labelFilter
        }
      });
      setViewName('');
      await loadMetadataAndSprints();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save view');
    }
  }

  function applySavedView(view: SavedView) {
    setStructuredQuery(view.queryString);
    setSprintFilter(String(view.filters.sprintFilter ?? 'active'));
    setAssigneeFilter(String(view.filters.assigneeFilter ?? ''));
    setPriorityFilter(String(view.filters.priorityFilter ?? ''));
    setTypeFilter(String(view.filters.typeFilter ?? ''));
    setLabelFilter(String(view.filters.labelFilter ?? ''));
  }

  async function handleDeleteView(viewId: number) {
    try {
      await api.deleteSavedView(project.id, viewId);
      await loadMetadataAndSprints();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete view');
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
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'analytics' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('analytics')}
            >
              Analytics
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

          {canEdit && activeSprint && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setRolloverTarget('backlog');
                setTargetSprintId(plannedSprints[0] ? String(plannedSprints[0].id) : '');
                setShowCompleteDialog(true);
              }}
            >
              Complete Sprint
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowSprintForm((v) => !v)}
            >
              + Sprint
            </button>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowSettingsModal(true)}
          >
            Settings & Policy
          </button>

          {canEdit && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setActiveIssueKey(null)}
            >
              + New Issue
            </button>
          )}
        </div>
      </div>

      {viewMode !== 'analytics' && (
        <div className="filter-bar">
          <input
            ref={searchInputRef}
            className="input"
            style={{ minWidth: 260 }}
            placeholder='Search or filter (e.g. status:todo priority:high "auth") [/]'
            value={structuredQuery}
            onChange={(e) => setStructuredQuery(e.target.value)}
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
            <option value="epic">Epic</option>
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

          <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 'auto' }}>
            {savedViews.map((v) => (
              <span key={v.id} className="label-chip" style={{ display: 'inline-flex', gap: 4 }}>
                <button
                  type="button"
                  style={{ border: 'none', background: 'transparent', padding: 0 }}
                  onClick={() => applySavedView(v)}
                >
                  {v.name}
                </button>
                <button
                  type="button"
                  className="chip-remove"
                  onClick={() => void handleDeleteView(v.id)}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              className="input"
              style={{ width: 120 }}
              placeholder="View name"
              value={viewName}
              onChange={(e) => setViewName(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!viewName.trim()}
              onClick={() => void handleSaveView()}
            >
              Save View
            </button>
          </div>
        </div>
      )}

      {selectedKeys.length > 0 && canEdit && (
        <div className="bulk-bar" data-testid="bulk-action-bar">
          <strong>{selectedKeys.length} selected</strong>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={bulkStatus}
            onChange={(e) => setBulkStatus(e.target.value)}
          >
            <option value="">Set Status...</option>
            {ISSUE_STATUSES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={bulkSprint}
            onChange={(e) => setBulkSprint(e.target.value)}
          >
            <option value="">Set Sprint...</option>
            <option value="backlog">Move to Backlog</option>
            {sprints.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={bulkAssignee}
            onChange={(e) => setBulkAssignee(e.target.value)}
          >
            <option value="">Set Assignee...</option>
            <option value="unassigned">Unassigned</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleBulkApply()}>
            Apply Bulk Update
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setSelectedKeys([])}>
            Clear Selection
          </button>
        </div>
      )}

      {error && (
        <div className="alert-error" style={{ margin: '12px 20px 0' }} role="alert">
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

      {viewMode === 'analytics' ? (
        <AnalyticsPanel projectId={project.id} sprints={sprints} />
      ) : loading ? (
        <div className="page-container">Loading board...</div>
      ) : viewMode === 'board' ? (
        <div className="kanban-wrapper">
          <div className="kanban-board">
            {ISSUE_STATUSES.map((col) => {
              const colIssues = issues.filter((i) => i.status === col.key);
              const colPoints = colIssues.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
              const wipCap = wipMap.get(col.key);
              return (
                <section key={col.key} className="kanban-column" data-testid={`column-${col.key}`}>
                  <div className="column-header">
                    <span>{col.label}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {colIssues.length}
                      {wipCap ? `/${wipCap}` : ''} • {colPoints} pts
                    </span>
                  </div>
                  <div className="column-cards">
                    {colIssues.map((issue) => (
                      <IssueCard
                        key={issue.id}
                        issue={issue}
                        canEdit={canEdit}
                        selected={selectedKeys.includes(issue.issueKey)}
                        onToggleSelect={toggleSelect}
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
          allIssues={issues}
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
        <ProjectSettingsModal
          projectId={project.id}
          members={members}
          labels={labels}
          isAdmin={isAdmin}
          canEdit={canEdit}
          onClose={() => setShowSettingsModal(false)}
          onUpdated={() => void refreshAll()}
        />
      )}

      {showCompleteDialog && activeSprint && (
        <div className="modal-backdrop" onClick={() => setShowCompleteDialog(false)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <strong>Complete {activeSprint.name}</strong>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowCompleteDialog(false)}
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCompleteSprint}>
              <p style={{ fontSize: 13, marginTop: 0 }}>
                Completed issues ({activeSprint.completedIssueCount},{' '}
                {activeSprint.completedPoints} pts) will be frozen in the sprint snapshot. Choose
                where to move unfinished issues (
                {activeSprint.issueCount - activeSprint.completedIssueCount}):
              </p>
              <div className="form-group">
                <label className="form-label">Rollover Target</label>
                <select
                  className="select"
                  value={rolloverTarget}
                  onChange={(e) => setRolloverTarget(e.target.value as 'backlog' | 'sprint')}
                >
                  <option value="backlog">Backlog</option>
                  <option value="sprint" disabled={plannedSprints.length === 0}>
                    Planned Sprint {plannedSprints.length === 0 ? '(None available)' : ''}
                  </option>
                </select>
              </div>
              {rolloverTarget === 'sprint' && (
                <div className="form-group">
                  <label className="form-label">Target Planned Sprint</label>
                  <select
                    className="select"
                    value={targetSprintId}
                    onChange={(e) => setTargetSprintId(e.target.value)}
                    required
                  >
                    {plannedSprints.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} ({sp.startDate} → {sp.endDate})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button type="submit" className="btn btn-primary">
                Complete Sprint & Roll Over
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

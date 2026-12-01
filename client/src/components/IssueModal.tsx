import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import {
  ISSUE_STATUSES,
  type ActivityLog,
  type Issue,
  type IssueComment,
  type IssuePriority,
  type IssueStatus,
  type IssueType,
  type Label,
  type ProjectMember,
  type Sprint
} from '../api/types';

interface IssueModalProps {
  projectId: number;
  issueKey: string | null;
  allIssues: Issue[];
  members: ProjectMember[];
  labels: Label[];
  sprints: Sprint[];
  canEdit: boolean;
  defaultSprintId?: number | null;
  onClose: () => void;
  onSaved: () => void;
}

export function IssueModal({
  projectId,
  issueKey,
  allIssues,
  members,
  labels,
  sprints,
  canEdit,
  defaultSprintId = null,
  onClose,
  onSaved
}: IssueModalProps) {
  const isCreate = issueKey === null;

  const [loading, setLoading] = useState(!isCreate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [issueType, setIssueType] = useState<IssueType>('task');
  const [status, setStatus] = useState<IssueStatus>('todo');
  const [priority, setPriority] = useState<IssuePriority>('medium');
  const [storyPoints, setStoryPoints] = useState<string>('');
  const [sprintId, setSprintId] = useState<string>(defaultSprintId ? String(defaultSprintId) : '');
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [parentIssueId, setParentIssueId] = useState<string>('');
  const [selectedLabelIds, setSelectedLabelIds] = useState<number[]>([]);

  const [issue, setIssue] = useState<Issue | null>(null);
  const [subtasks, setSubtasks] = useState<Issue[]>([]);
  const [comments, setComments] = useState<IssueComment[]>([]);
  const [activity, setActivity] = useState<ActivityLog[]>([]);
  const [commentBody, setCommentBody] = useState('');

  const [depRelation, setDepRelation] = useState<'blocks' | 'blocked_by'>('blocks');
  const [depTargetKey, setDepTargetKey] = useState('');

  async function loadIssueDetail(key: string) {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getIssue(projectId, key);
      setIssue(data.issue);
      setSubtasks(data.subtasks);
      setTitle(data.issue.title);
      setDescription(data.issue.description);
      setIssueType(data.issue.issueType);
      setStatus(data.issue.status);
      setPriority(data.issue.priority);
      setStoryPoints(data.issue.storyPoints !== null ? String(data.issue.storyPoints) : '');
      setSprintId(data.issue.sprintId !== null ? String(data.issue.sprintId) : '');
      setAssigneeId(data.issue.assigneeId !== null ? String(data.issue.assigneeId) : '');
      setParentIssueId(
        data.issue.parentIssueId !== null ? String(data.issue.parentIssueId) : ''
      );
      setSelectedLabelIds(data.issue.labels.map((l) => l.id));
      setComments(data.comments);
      setActivity(data.activity);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load issue');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (issueKey) {
      void loadIssueDetail(issueKey);
    }
  }, [projectId, issueKey]);

  function toggleLabel(labelId: number) {
    if (!canEdit) return;
    setSelectedLabelIds((prev) =>
      prev.includes(labelId) ? prev.filter((id) => id !== labelId) : [...prev, labelId]
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const parsedPoints = storyPoints.trim() === '' ? null : Number(storyPoints);
      const payload = {
        title,
        description,
        issueType,
        status,
        priority,
        storyPoints: parsedPoints,
        sprintId: sprintId ? Number(sprintId) : null,
        assigneeId: assigneeId ? Number(assigneeId) : null,
        parentIssueId: parentIssueId ? Number(parentIssueId) : null,
        labelIds: selectedLabelIds
      };
      if (isCreate) {
        await api.createIssue(projectId, payload);
      } else {
        await api.updateIssue(projectId, issueKey, payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save issue');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!issueKey) return;
    setSaving(true);
    setError(null);
    try {
      await api.deleteIssue(projectId, issueKey);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete issue');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!issueKey || !commentBody.trim()) return;
    try {
      const { comment } = await api.addComment(projectId, issueKey, commentBody);
      setComments((prev) => [...prev, comment]);
      setCommentBody('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to post comment');
    }
  }

  async function handleAddDependency() {
    if (!issueKey || !depTargetKey.trim()) return;
    setError(null);
    try {
      await api.addDependency(projectId, issueKey, depTargetKey.trim().toUpperCase(), depRelation);
      setDepTargetKey('');
      await loadIssueDetail(issueKey);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add dependency');
    }
  }

  async function handleRemoveDependency(targetKey: string, relation: 'blocks' | 'blocked_by') {
    if (!issueKey) return;
    setError(null);
    try {
      await api.removeDependency(projectId, issueKey, targetKey, relation);
      await loadIssueDetail(issueKey);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove dependency');
    }
  }

  const candidateParents = allIssues.filter((i) => i.issueKey !== issueKey);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <strong>{isCreate ? 'Create Issue' : issue?.issueKey ?? issueKey}</strong>
            {issue && (
              <span style={{ marginLeft: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                Reported by {issue.reporterName}
              </span>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="alert-error">{error}</div>}

        {loading ? (
          <p>Loading issue details...</p>
        ) : (
          <form onSubmit={handleSave}>
            <div className="modal-grid">
              <div>
                <div className="form-group">
                  <label className="form-label">Title</label>
                  <input
                    className="input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    disabled={!canEdit}
                    placeholder="Concise issue summary"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Description</label>
                  <textarea
                    className="textarea"
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={!canEdit}
                    placeholder="Context, reproduction steps, or acceptance criteria..."
                  />
                </div>

                {!isCreate && issue && (
                  <>
                    <div style={{ marginTop: 14 }}>
                      <strong style={{ fontSize: 13 }}>Dependencies</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {issue.blockedBy.map((b) => (
                          <span key={`by-${b.id}`} className="blocker-badge">
                            Blocked by {b.issueKey} ({b.status})
                            {canEdit && (
                              <button
                                type="button"
                                className="chip-remove"
                                onClick={() => void handleRemoveDependency(b.issueKey, 'blocked_by')}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                        {issue.blocks.map((b) => (
                          <span key={`bl-${b.id}`} className="label-chip">
                            Blocks {b.issueKey} ({b.status})
                            {canEdit && (
                              <button
                                type="button"
                                className="chip-remove"
                                onClick={() => void handleRemoveDependency(b.issueKey, 'blocks')}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                        {issue.blockedBy.length === 0 && issue.blocks.length === 0 && (
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            No dependencies linked.
                          </span>
                        )}
                      </div>

                      {canEdit && (
                        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                          <select
                            className="select"
                            style={{ width: 130 }}
                            value={depRelation}
                            onChange={(e) =>
                              setDepRelation(e.target.value as 'blocks' | 'blocked_by')
                            }
                          >
                            <option value="blocks">Blocks</option>
                            <option value="blocked_by">Blocked by</option>
                          </select>
                          <input
                            className="input"
                            placeholder="Target key (e.g. ENG-2)"
                            value={depTargetKey}
                            onChange={(e) => setDepTargetKey(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleAddDependency()}
                          >
                            Link
                          </button>
                        </div>
                      )}
                    </div>

                    {subtasks.length > 0 && (
                      <div style={{ marginTop: 14 }}>
                        <strong style={{ fontSize: 13 }}>
                          Subtasks ({issue.rollup.completedSubtaskCount}/
                          {issue.rollup.subtaskCount} done • {issue.rollup.completionPercent}% •{' '}
                          {issue.rollup.rolledUpPoints} pts)
                        </strong>
                        <div style={{ marginTop: 6 }}>
                          {subtasks.map((st) => (
                            <div key={st.id} className="timeline-item">
                              <code>{st.issueKey}</code> {st.title} — <strong>{st.status}</strong> (
                              {st.storyPoints ?? 0} pts)
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div style={{ marginTop: 16 }}>
                      <strong style={{ fontSize: 13 }}>Comments ({comments.length})</strong>
                      <div style={{ marginTop: 8 }}>
                        {comments.length === 0 && (
                          <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            No comments yet.
                          </p>
                        )}
                        {comments.map((c) => (
                          <div key={c.id} className="comment-box">
                            <div
                              style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}
                            >
                              <strong>{c.authorName}</strong> • {c.createdAt}
                            </div>
                            <div>{c.body}</div>
                          </div>
                        ))}
                      </div>
                      {canEdit && (
                        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                          <input
                            className="input"
                            value={commentBody}
                            onChange={(e) => setCommentBody(e.target.value)}
                            placeholder="Write a comment..."
                          />
                          <button
                            type="button"
                            className="btn"
                            onClick={handleAddComment}
                            disabled={!commentBody.trim()}
                          >
                            Post
                          </button>
                        </div>
                      )}
                    </div>

                    <div style={{ marginTop: 16 }}>
                      <strong style={{ fontSize: 13 }}>Activity Diff History</strong>
                      <div style={{ marginTop: 6 }}>
                        {activity.map((entry) => (
                          <div key={entry.id} className="timeline-item">
                            <strong>{entry.actorName}</strong> updated{' '}
                            <code>{entry.fieldName}</code>{' '}
                            {entry.oldValue !== null && (
                              <span className="diff-old">{entry.oldValue}</span>
                            )}
                            {entry.oldValue !== null && ' → '}
                            <span className="diff-new">{entry.newValue ?? 'none'}</span>
                            <span style={{ color: 'var(--text-muted)', marginLeft: 6 }}>
                              ({entry.createdAt})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div>
                <div className="form-group">
                  <label className="form-label">Type</label>
                  <select
                    className="select"
                    value={issueType}
                    onChange={(e) => setIssueType(e.target.value as IssueType)}
                    disabled={!canEdit}
                  >
                    <option value="task">Task</option>
                    <option value="bug">Bug</option>
                    <option value="feature">Feature</option>
                    <option value="epic">Epic</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Parent Epic</label>
                  <select
                    className="select"
                    value={parentIssueId}
                    onChange={(e) => setParentIssueId(e.target.value)}
                    disabled={!canEdit}
                  >
                    <option value="">None</option>
                    {candidateParents.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.issueKey} — {p.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Status</label>
                  <select
                    className="select"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as IssueStatus)}
                    disabled={!canEdit}
                  >
                    {ISSUE_STATUSES.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Priority</label>
                  <select
                    className="select"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as IssuePriority)}
                    disabled={!canEdit}
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Story Points</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className="input"
                    value={storyPoints}
                    onChange={(e) => setStoryPoints(e.target.value)}
                    disabled={!canEdit}
                    placeholder="e.g. 3"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Sprint</label>
                  <select
                    className="select"
                    value={sprintId}
                    onChange={(e) => setSprintId(e.target.value)}
                    disabled={!canEdit}
                  >
                    <option value="">Backlog (No Sprint)</option>
                    {sprints.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} ({sp.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Assignee</label>
                  <select
                    className="select"
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    disabled={!canEdit}
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Labels</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {labels.length === 0 && (
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        No labels yet
                      </span>
                    )}
                    {labels.map((label) => {
                      const active = selectedLabelIds.includes(label.id);
                      return (
                        <button
                          key={label.id}
                          type="button"
                          onClick={() => toggleLabel(label.id)}
                          className="label-chip"
                          style={{
                            backgroundColor: active ? label.color : `${label.color}15`,
                            color: active ? '#fff' : label.color
                          }}
                        >
                          {label.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {canEdit && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
                    <button type="submit" className="btn btn-primary" disabled={saving}>
                      {saving ? 'Saving...' : isCreate ? 'Create Issue' : 'Save Changes'}
                    </button>
                    {!isCreate && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={handleDelete}
                        disabled={saving}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

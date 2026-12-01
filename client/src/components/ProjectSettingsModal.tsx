import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import {
  ISSUE_STATUSES,
  type ImportReport,
  type IssueStatus,
  type Label,
  type ProjectMember,
  type ProjectRole,
  type WipLimit,
  type WorkflowRule
} from '../api/types';

interface ProjectSettingsModalProps {
  projectId: number;
  members: ProjectMember[];
  labels: Label[];
  isAdmin: boolean;
  canEdit: boolean;
  onClose: () => void;
  onUpdated: () => void;
}

export function ProjectSettingsModal({
  projectId,
  members,
  labels,
  isAdmin,
  canEdit,
  onClose,
  onUpdated
}: ProjectSettingsModalProps) {
  const [tab, setTab] = useState<'team' | 'workflow' | 'import_export'>('team');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<ProjectRole>('member');
  const [labelName, setLabelName] = useState('');
  const [labelColor, setLabelColor] = useState('#2563EB');

  const [wipMap, setWipMap] = useState<Record<string, string>>({});
  const [transitionsText, setTransitionsText] = useState('');
  const [hasCustomTransitions, setHasCustomTransitions] = useState(false);

  const [ioFormat, setIoFormat] = useState<'json' | 'csv'>('json');
  const [ioPayload, setIoPayload] = useState('');
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  useEffect(() => {
    api
      .getWorkflowConfig(projectId)
      .then((cfg) => {
        const nextWip: Record<string, string> = {};
        for (const l of cfg.wipLimits) {
          nextWip[l.status] = String(l.maxItems);
        }
        setWipMap(nextWip);
        setHasCustomTransitions(cfg.hasCustomTransitions);
        setTransitionsText(
          cfg.transitions.map((t) => `${t.fromStatus}->${t.toStatus}`).join('\n')
        );
      })
      .catch(() => {
        // Ignore if not readable
      });
  }, [projectId]);

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.addMember(projectId, { email: memberEmail, role: memberRole });
      setMemberEmail('');
      setNotice('Member added.');
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add member');
    }
  }

  async function handleCreateLabel(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createLabel(projectId, { name: labelName, color: labelColor });
      setLabelName('');
      setNotice('Label created.');
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create label');
    }
  }

  async function handleSaveWorkflow(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const wipLimits: WipLimit[] = [];
      for (const s of ISSUE_STATUSES) {
        const raw = wipMap[s.key]?.trim();
        if (raw) {
          const val = Number(raw);
          if (!Number.isInteger(val) || val < 1) {
            setError(`WIP limit for ${s.label} must be a positive integer`);
            return;
          }
          wipLimits.push({ status: s.key, maxItems: val });
        }
      }

      const transitions: WorkflowRule[] = [];
      const lines = transitionsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const [from, to] = line.split('->').map((x) => x.trim() as IssueStatus);
        if (!from || !to) {
          setError(`Invalid transition line '${line}'. Use format: todo->in_progress`);
          return;
        }
        transitions.push({ fromStatus: from, toStatus: to });
      }

      const saved = await api.updateWorkflowConfig(projectId, { transitions, wipLimits });
      setHasCustomTransitions(saved.hasCustomTransitions);
      setNotice('Workflow rules and WIP limits saved.');
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save workflow');
    }
  }

  async function handleExport() {
    setError(null);
    try {
      const res = await api.exportProject(projectId, ioFormat);
      setIoPayload(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
      setNotice(`Exported project as ${ioFormat.toUpperCase()}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Export failed');
    }
  }

  async function handleImport(dryRun: boolean) {
    setError(null);
    setNotice(null);
    try {
      const report = await api.importProject(projectId, {
        format: ioFormat,
        payload: ioPayload,
        dryRun
      });
      setImportReport(report);
      if (!dryRun) {
        setNotice(`Imported ${report.createdKeys.length} issues.`);
        onUpdated();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Import failed');
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${tab === 'team' ? 'btn-primary' : ''}`}
              onClick={() => setTab('team')}
            >
              Team & Labels
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tab === 'workflow' ? 'btn-primary' : ''}`}
              onClick={() => setTab('workflow')}
            >
              Workflow & WIP
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tab === 'import_export' ? 'btn-primary' : ''}`}
              onClick={() => setTab('import_export')}
            >
              Import / Export
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="alert-error">{error}</div>}
        {notice && (
          <div
            style={{
              background: '#dcfce7',
              color: '#166534',
              padding: '8px 12px',
              borderRadius: 6,
              fontSize: 13,
              marginBottom: 12
            }}
          >
            {notice}
          </div>
        )}

        {tab === 'team' && (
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
        )}

        {tab === 'workflow' && (
          <form onSubmit={handleSaveWorkflow}>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 0 }}>
              {hasCustomTransitions
                ? 'Custom transition matrix is active.'
                : 'No custom transition rules set (all transitions allowed by default).'}
            </p>
            <div className="modal-grid">
              <div>
                <label className="form-label">
                  Allowed Transitions (one per line: <code>from-&gt;to</code>, leave empty for
                  permissive default)
                </label>
                <textarea
                  className="textarea"
                  rows={8}
                  disabled={!isAdmin}
                  value={transitionsText}
                  onChange={(e) => setTransitionsText(e.target.value)}
                  placeholder={'backlog->todo\ntodo->in_progress\nin_progress->in_review\nin_review->done'}
                />
              </div>
              <div>
                <label className="form-label">Column WIP Caps (blank = unlimited)</label>
                {ISSUE_STATUSES.map((s) => (
                  <div key={s.key} className="form-group">
                    <label className="form-label">{s.label}</label>
                    <input
                      type="number"
                      min={1}
                      className="input"
                      disabled={!isAdmin}
                      value={wipMap[s.key] ?? ''}
                      onChange={(e) => setWipMap((prev) => ({ ...prev, [s.key]: e.target.value }))}
                      placeholder="Unlimited"
                    />
                  </div>
                ))}
              </div>
            </div>
            {isAdmin && (
              <button type="submit" className="btn btn-primary" style={{ marginTop: 10 }}>
                Save Workflow Policy
              </button>
            )}
          </form>
        )}

        {tab === 'import_export' && (
          <div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center' }}>
              <select
                className="select"
                style={{ width: 120 }}
                value={ioFormat}
                onChange={(e) => setIoFormat(e.target.value as 'json' | 'csv')}
              >
                <option value="json">JSON</option>
                <option value="csv">CSV</option>
              </select>
              <button type="button" className="btn" onClick={() => void handleExport()}>
                Export Project
              </button>
              {canEdit && (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={!ioPayload.trim()}
                    onClick={() => void handleImport(true)}
                  >
                    Dry-Run Import
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!ioPayload.trim()}
                    onClick={() => void handleImport(false)}
                  >
                    Import Issues
                  </button>
                </>
              )}
            </div>
            <textarea
              className="textarea"
              rows={10}
              value={ioPayload}
              onChange={(e) => setIoPayload(e.target.value)}
              placeholder="Exported JSON/CSV appears here, or paste payload to import..."
            />
            {importReport && (
              <div style={{ marginTop: 10, fontSize: 12 }}>
                <strong>{importReport.dryRun ? 'Dry-Run Report:' : 'Import Result:'}</strong>{' '}
                {importReport.issuesToCreate} issues, {importReport.labelsToCreate.length} new
                labels, {importReport.dependenciesToCreate} dependencies.
                {importReport.errors.length > 0 && (
                  <ul style={{ color: 'var(--danger)' }}>
                    {importReport.errors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

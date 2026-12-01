import { useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { ProjectAnalyticsReport, Sprint, SprintBurndownReport } from '../api/types';

interface AnalyticsPanelProps {
  projectId: number;
  sprints: Sprint[];
}

export function AnalyticsPanel({ projectId, sprints }: AnalyticsPanelProps) {
  const [selectedSprintId, setSelectedSprintId] = useState<number | null>(
    () => sprints.find((s) => s.status === 'active')?.id ?? sprints[0]?.id ?? null
  );
  const [burndown, setBurndown] = useState<SprintBurndownReport | null>(null);
  const [velocity, setVelocity] = useState<ProjectAnalyticsReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedSprintId && sprints.length > 0) {
      setSelectedSprintId(sprints.find((s) => s.status === 'active')?.id ?? sprints[0].id);
    }
  }, [sprints, selectedSprintId]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setError(null);
      try {
        const [vel, bd] = await Promise.all([
          api.getProjectAnalytics(projectId),
          selectedSprintId ? api.getSprintAnalytics(projectId, selectedSprintId) : Promise.resolve(null)
        ]);
        if (!cancelled) {
          setVelocity(vel);
          setBurndown(bd);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load analytics');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [projectId, selectedSprintId]);

  const maxPoints = Math.max(
    1,
    ...(burndown?.days.map((d) => Math.max(d.remainingPoints, d.idealRemainingPoints, d.totalScopePoints)) ?? [1])
  );
  const svgW = 680;
  const svgH = 220;
  const pad = 28;

  function toPointsAttr(values: number[]): string {
    if (values.length === 0) return '';
    return values
      .map((val, idx) => {
        const x =
          values.length === 1
            ? pad
            : pad + (idx / (values.length - 1)) * (svgW - pad * 2);
        const y = svgH - pad - (val / maxPoints) * (svgH - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }

  return (
    <div className="page-container" data-testid="analytics-panel">
      {error && <div className="alert-error">{error}</div>}

      <div className="analytics-grid">
        <div className="stat-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Rolling 3-Sprint Velocity</div>
          <div className="stat-value" data-testid="rolling-velocity">
            {velocity?.rollingVelocity3 ?? 0} pts
          </div>
        </div>
        <div className="stat-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Completed Sprints</div>
          <div className="stat-value">{velocity?.completedSprintCount ?? 0}</div>
        </div>
        <div className="stat-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Burndown Sprint</div>
          <select
            className="select"
            style={{ marginTop: 6 }}
            value={selectedSprintId ?? ''}
            onChange={(e) => setSelectedSprintId(e.target.value ? Number(e.target.value) : null)}
          >
            {sprints.length === 0 && <option value="">No sprints</option>}
            {sprints.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name} ({sp.status})
              </option>
            ))}
          </select>
        </div>
      </div>

      {burndown && (
        <div className="chart-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
            <strong>
              Daily Burndown — {burndown.sprint.name} ({burndown.sprint.startDate} to{' '}
              {burndown.sprint.endDate})
            </strong>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Blue: Actual Remaining • Dashed Gray: Ideal
            </span>
          </div>

          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            style={{ width: '100%', maxWidth: 720, height: 'auto', display: 'block' }}
            role="img"
            aria-label="Sprint burndown chart"
          >
            <line
              x1={pad}
              y1={svgH - pad}
              x2={svgW - pad}
              y2={svgH - pad}
              stroke="#cbd5e1"
              strokeWidth="1"
            />
            <line x1={pad} y1={pad} x2={pad} y2={svgH - pad} stroke="#cbd5e1" strokeWidth="1" />
            <polyline
              fill="none"
              stroke="#94a3b8"
              strokeWidth="2"
              strokeDasharray="5,5"
              points={toPointsAttr(burndown.days.map((d) => d.idealRemainingPoints))}
            />
            <polyline
              fill="none"
              stroke="#2563eb"
              strokeWidth="2.5"
              points={toPointsAttr(burndown.days.map((d) => d.remainingPoints))}
            />
          </svg>

          <table className="backlog-table" style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Total Scope (pts)</th>
                <th>Completed (pts)</th>
                <th>Actual Remaining</th>
                <th>Ideal Remaining</th>
              </tr>
            </thead>
            <tbody>
              {burndown.days.map((day) => (
                <tr key={day.date}>
                  <td>{day.date}</td>
                  <td>{day.totalScopePoints}</td>
                  <td>{day.completedPoints}</td>
                  <td>{day.remainingPoints}</td>
                  <td>{day.idealRemainingPoints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {velocity && (
        <div className="chart-card">
          <strong style={{ display: 'block', marginBottom: 10 }}>Sprint Velocity History</strong>
          <table className="backlog-table">
            <thead>
              <tr>
                <th>Sprint</th>
                <th>Dates</th>
                <th>Completed Issues</th>
                <th>Incomplete Issues</th>
                <th>Completed Points</th>
                <th>Rollover Target</th>
              </tr>
            </thead>
            <tbody>
              {velocity.sprints.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                    No completed sprints yet. Complete an active sprint to record velocity snapshots.
                  </td>
                </tr>
              )}
              {velocity.sprints.map((s) => (
                <tr key={s.sprintId}>
                  <td>{s.sprintName}</td>
                  <td>
                    {s.startDate} → {s.endDate}
                  </td>
                  <td>{s.completedIssues}</td>
                  <td>{s.incompleteIssues}</td>
                  <td>
                    <strong>{s.completedPoints}</strong> pts
                  </td>
                  <td>{s.rolloverTarget}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

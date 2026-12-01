import type { DbClient } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';

export interface DailyBurndownPoint {
  date: string;
  totalScopePoints: number;
  completedPoints: number;
  remainingPoints: number;
  idealRemainingPoints: number;
}

export interface SprintBurndownReport {
  sprint: {
    id: number;
    name: string;
    startDate: string;
    endDate: string;
    status: string;
  };
  days: DailyBurndownPoint[];
}

export interface VelocitySprintEntry {
  sprintId: number;
  sprintName: string;
  startDate: string;
  endDate: string;
  completedIssues: number;
  incompleteIssues: number;
  completedPoints: number;
  incompletePoints: number;
  rolloverTarget: string;
  completedAt: string;
}

export interface ProjectAnalyticsReport {
  rollingVelocity3: number;
  completedSprintCount: number;
  sprints: VelocitySprintEntry[];
}

function enumerateDates(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  for (let cur = new Date(start); cur <= end; cur.setUTCDate(cur.getUTCDate() + 1)) {
    dates.push(cur.toISOString().slice(0, 10));
  }
  return dates;
}

function normalizeTimestamp(ts: string): string {
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS'
  return ts.includes('T') ? ts.replace('T', ' ').slice(0, 19) : ts.slice(0, 19);
}

interface CandidateIssueRow {
  id: number;
  status: string;
  story_points: number | null;
  sprint_id: number | null;
  created_at: string;
}

interface ActivityEntry {
  issue_id: number;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

function reconstructFieldAtEndOfDay(
  currentValue: string | null,
  logs: ActivityEntry[],
  cutoffTimestamp: string
): string | null {
  if (logs.length === 0) {
    return currentValue;
  }
  // Base value before any logged change is the first log's old_value
  let value = logs[0].old_value;
  for (const log of logs) {
    if (normalizeTimestamp(log.created_at) <= cutoffTimestamp) {
      value = log.new_value;
    } else {
      break;
    }
  }
  return value;
}

export function getSprintBurndown(
  db: DbClient,
  projectId: number,
  sprintId: number
): SprintBurndownReport {
  const sprint = db
    .prepare(
      'SELECT id, name, start_date AS startDate, end_date AS endDate, status FROM sprints WHERE id = ? AND project_id = ?'
    )
    .get(sprintId, projectId) as
    | { id: number; name: string; startDate: string; endDate: string; status: string }
    | undefined;

  if (!sprint) {
    throw new HttpError(404, 'Sprint not found');
  }

  const dates = enumerateDates(sprint.startDate, sprint.endDate);
  const targetSprintStr = String(sprintId);

  const candidates = db
    .prepare(
      `SELECT DISTINCT i.id, i.status, i.story_points, i.sprint_id, i.created_at
       FROM issues i
       WHERE i.project_id = ?
         AND (
           i.sprint_id = ?
           OR EXISTS (
             SELECT 1 FROM activity_logs al
             WHERE al.issue_id = i.id
               AND al.field_name = 'sprint_id'
               AND (al.old_value = ? OR al.new_value = ?)
           )
         )`
    )
    .all(projectId, sprintId, targetSprintStr, targetSprintStr) as unknown as CandidateIssueRow[];

  const candidateIds = candidates.map((c) => c.id);
  const logsByIssueField = new Map<string, ActivityEntry[]>();

  if (candidateIds.length > 0) {
    const placeholders = candidateIds.map(() => '?').join(', ');
    const logs = db
      .prepare(
        `SELECT issue_id, field_name, old_value, new_value, created_at
         FROM activity_logs
         WHERE issue_id IN (${placeholders})
           AND field_name IN ('sprint_id', 'status', 'story_points')
         ORDER BY created_at ASC, id ASC`
      )
      .all(...candidateIds) as unknown as ActivityEntry[];

    for (const log of logs) {
      const key = `${log.issue_id}:${log.field_name}`;
      const list = logsByIssueField.get(key) ?? [];
      list.push(log);
      logsByIssueField.set(key, list);
    }
  }

  const rawPointsPerDay = dates.map((date) => {
    const cutoff = `${date} 23:59:59`;
    let totalScopePoints = 0;
    let completedPoints = 0;

    for (const issue of candidates) {
      if (normalizeTimestamp(issue.created_at) > cutoff) {
        continue;
      }

      const sprintLogs = logsByIssueField.get(`${issue.id}:sprint_id`) ?? [];
      const sprintAtDate = reconstructFieldAtEndOfDay(
        issue.sprint_id !== null ? String(issue.sprint_id) : null,
        sprintLogs,
        cutoff
      );

      if (sprintAtDate !== targetSprintStr) {
        continue;
      }

      const pointsLogs = logsByIssueField.get(`${issue.id}:story_points`) ?? [];
      const pointsStr = reconstructFieldAtEndOfDay(
        issue.story_points !== null ? String(issue.story_points) : null,
        pointsLogs,
        cutoff
      );
      const points = pointsStr !== null ? Number(pointsStr) : 0;

      const statusLogs = logsByIssueField.get(`${issue.id}:status`) ?? [];
      const statusAtDate = reconstructFieldAtEndOfDay(issue.status, statusLogs, cutoff);

      totalScopePoints += points;
      if (statusAtDate === 'done') {
        completedPoints += points;
      }
    }

    return {
      date,
      totalScopePoints,
      completedPoints,
      remainingPoints: Math.max(0, totalScopePoints - completedPoints)
    };
  });

  const initialScope =
    rawPointsPerDay.find((d) => d.totalScopePoints > 0)?.totalScopePoints ?? 0;
  const totalDays = Math.max(1, rawPointsPerDay.length - 1);

  const days: DailyBurndownPoint[] = rawPointsPerDay.map((d, idx) => ({
    ...d,
    idealRemainingPoints:
      rawPointsPerDay.length <= 1
        ? 0
        : Math.round((initialScope * (1 - idx / totalDays)) * 10) / 10
  }));

  return { sprint, days };
}

export function getProjectVelocityAnalytics(
  db: DbClient,
  projectId: number
): ProjectAnalyticsReport {
  const snapshots = db
    .prepare(
      `SELECT ss.sprint_id AS sprintId, s.name AS sprintName,
              s.start_date AS startDate, s.end_date AS endDate,
              ss.completed_issues AS completedIssues,
              ss.incomplete_issues AS incompleteIssues,
              ss.completed_points AS completedPoints,
              ss.incomplete_points AS incompletePoints,
              ss.rollover_target AS rolloverTarget,
              ss.completed_at AS completedAt
       FROM sprint_snapshots ss
       JOIN sprints s ON s.id = ss.sprint_id
       WHERE ss.project_id = ?
       ORDER BY s.end_date ASC, ss.id ASC`
    )
    .all(projectId) as unknown as VelocitySprintEntry[];

  const recentThree = snapshots.slice(-3);
  const rollingVelocity3 =
    recentThree.length === 0
      ? 0
      : Math.round(
          (recentThree.reduce((sum, s) => sum + s.completedPoints, 0) / recentThree.length) * 10
        ) / 10;

  return {
    rollingVelocity3,
    completedSprintCount: snapshots.length,
    sprints: snapshots
  };
}

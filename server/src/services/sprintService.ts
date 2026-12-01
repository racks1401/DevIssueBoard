import type { DbClient } from '../db/connection.js';
import { withTransaction } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';
import { getHydratedIssueById, type IssueRecord } from './issueService.js';

export type SprintStatus = 'planned' | 'active' | 'completed';

export interface SprintRecord {
  id: number;
  projectId: number;
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
  status: SprintStatus;
  createdAt: string;
  issueCount: number;
  completedIssueCount: number;
  totalPoints: number;
  completedPoints: number;
}

export interface CreateSprintInput {
  name: string;
  goal?: string;
  startDate: string;
  endDate: string;
  status?: SprintStatus;
}

export interface UpdateSprintInput {
  name?: string;
  goal?: string;
  startDate?: string;
  endDate?: string;
  status?: SprintStatus;
}

function validateDateRange(startDate: string, endDate: string): void {
  if (startDate > endDate) {
    throw new HttpError(400, 'Sprint startDate must be on or before endDate', {
      startDate,
      endDate
    });
  }
}

function ensureNoOtherActiveSprint(db: DbClient, projectId: number, excludeSprintId?: number): void {
  const existing = excludeSprintId
    ? (db
        .prepare("SELECT id, name FROM sprints WHERE project_id = ? AND status = 'active' AND id != ?")
        .get(projectId, excludeSprintId) as { id: number; name: string } | undefined)
    : (db
        .prepare("SELECT id, name FROM sprints WHERE project_id = ? AND status = 'active'")
        .get(projectId) as { id: number; name: string } | undefined);

  if (existing) {
    throw new HttpError(409, 'Project already has an active sprint', {
      activeSprintId: existing.id,
      activeSprintName: existing.name
    });
  }
}

export function getSprintById(db: DbClient, projectId: number, sprintId: number): SprintRecord {
  const row = db
    .prepare(
      `SELECT s.id, s.project_id AS projectId, s.name, s.goal, s.start_date AS startDate,
              s.end_date AS endDate, s.status, s.created_at AS createdAt,
              COUNT(i.id) AS issueCount,
              SUM(CASE WHEN i.status = 'done' THEN 1 ELSE 0 END) AS completedIssueCount,
              COALESCE(SUM(COALESCE(i.story_points, 0)), 0) AS totalPoints,
              COALESCE(SUM(CASE WHEN i.status = 'done' THEN COALESCE(i.story_points, 0) ELSE 0 END), 0) AS completedPoints
       FROM sprints s
       LEFT JOIN issues i ON i.sprint_id = s.id
       WHERE s.id = ? AND s.project_id = ?
       GROUP BY s.id`
    )
    .get(sprintId, projectId) as SprintRecord | undefined;

  if (!row) {
    throw new HttpError(404, 'Sprint not found');
  }
  return {
    ...row,
    completedIssueCount: row.completedIssueCount ?? 0
  };
}

export function listSprints(db: DbClient, projectId: number): SprintRecord[] {
  const rows = db
    .prepare(
      `SELECT s.id, s.project_id AS projectId, s.name, s.goal, s.start_date AS startDate,
              s.end_date AS endDate, s.status, s.created_at AS createdAt,
              COUNT(i.id) AS issueCount,
              SUM(CASE WHEN i.status = 'done' THEN 1 ELSE 0 END) AS completedIssueCount,
              COALESCE(SUM(COALESCE(i.story_points, 0)), 0) AS totalPoints,
              COALESCE(SUM(CASE WHEN i.status = 'done' THEN COALESCE(i.story_points, 0) ELSE 0 END), 0) AS completedPoints
       FROM sprints s
       LEFT JOIN issues i ON i.sprint_id = s.id
       WHERE s.project_id = ?
       GROUP BY s.id
       ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, s.start_date ASC, s.id ASC`
    )
    .all(projectId) as unknown as SprintRecord[];

  return rows.map((row) => ({
    ...row,
    completedIssueCount: row.completedIssueCount ?? 0
  }));
}

export function createSprint(db: DbClient, projectId: number, input: CreateSprintInput): SprintRecord {
  validateDateRange(input.startDate, input.endDate);
  const status: SprintStatus = input.status ?? 'planned';

  return withTransaction(db, () => {
    if (status === 'active') {
      ensureNoOtherActiveSprint(db, projectId);
    }

    const result = db
      .prepare(
        `INSERT INTO sprints (project_id, name, goal, start_date, end_date, status)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(projectId, input.name.trim(), input.goal ?? '', input.startDate, input.endDate, status);

    return getSprintById(db, projectId, Number(result.lastInsertRowid));
  });
}

export function updateSprint(
  db: DbClient,
  projectId: number,
  sprintId: number,
  patch: UpdateSprintInput
): SprintRecord {
  return withTransaction(db, () => {
    const existing = db
      .prepare('SELECT * FROM sprints WHERE id = ? AND project_id = ?')
      .get(sprintId, projectId) as
      | {
          id: number;
          name: string;
          goal: string;
          start_date: string;
          end_date: string;
          status: SprintStatus;
        }
      | undefined;

    if (!existing) {
      throw new HttpError(404, 'Sprint not found');
    }

    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    const nextGoal = patch.goal !== undefined ? patch.goal : existing.goal;
    const nextStartDate = patch.startDate !== undefined ? patch.startDate : existing.start_date;
    const nextEndDate = patch.endDate !== undefined ? patch.endDate : existing.end_date;
    const nextStatus = patch.status !== undefined ? patch.status : existing.status;

    validateDateRange(nextStartDate, nextEndDate);
    if (nextStatus === 'active' && existing.status !== 'active') {
      ensureNoOtherActiveSprint(db, projectId, sprintId);
    }

    db.prepare(
      `UPDATE sprints
       SET name = ?, goal = ?, start_date = ?, end_date = ?, status = ?
       WHERE id = ? AND project_id = ?`
    ).run(nextName, nextGoal, nextStartDate, nextEndDate, nextStatus, sprintId, projectId);

    return getSprintById(db, projectId, sprintId);
  });
}

export interface SprintSnapshotRecord {
  id: number;
  sprintId: number;
  projectId: number;
  completedIssues: number;
  incompleteIssues: number;
  completedPoints: number;
  incompletePoints: number;
  rolloverTarget: 'backlog' | 'sprint';
  targetSprintId: number | null;
  completedAt: string;
}

export interface CompleteSprintResult {
  sprint: SprintRecord;
  snapshot: SprintSnapshotRecord;
  rolledOverIssueKeys: string[];
}

export function completeSprintAndRollover(
  db: DbClient,
  projectId: number,
  sprintId: number,
  actorId: number,
  options: { rolloverTarget: 'backlog' | 'sprint'; targetSprintId?: number | null }
): CompleteSprintResult {
  return withTransaction(db, () => {
    const sprint = db
      .prepare('SELECT id, status FROM sprints WHERE id = ? AND project_id = ?')
      .get(sprintId, projectId) as { id: number; status: SprintStatus } | undefined;

    if (!sprint) {
      throw new HttpError(404, 'Sprint not found');
    }
    if (sprint.status !== 'active') {
      throw new HttpError(409, 'Only an active sprint can be completed', {
        currentStatus: sprint.status
      });
    }

    let destinationSprintId: number | null = null;
    if (options.rolloverTarget === 'sprint') {
      if (!options.targetSprintId) {
        throw new HttpError(400, 'targetSprintId is required when rolloverTarget is sprint');
      }
      if (options.targetSprintId === sprintId) {
        throw new HttpError(400, 'Cannot roll over issues into the sprint being completed');
      }
      const targetSprint = db
        .prepare('SELECT id, status FROM sprints WHERE id = ? AND project_id = ?')
        .get(options.targetSprintId, projectId) as
        | { id: number; status: SprintStatus }
        | undefined;
      if (!targetSprint) {
        throw new HttpError(404, 'Target rollover sprint not found in this project');
      }
      if (targetSprint.status !== 'planned') {
        throw new HttpError(409, 'Target rollover sprint must be in planned status', {
          targetStatus: targetSprint.status
        });
      }
      destinationSprintId = targetSprint.id;
    }

    const sprintIssues = db
      .prepare(
        'SELECT id, issue_key AS issueKey, status, story_points AS storyPoints FROM issues WHERE project_id = ? AND sprint_id = ? ORDER BY id ASC'
      )
      .all(projectId, sprintId) as unknown as Array<{
      id: number;
      issueKey: string;
      status: string;
      storyPoints: number | null;
    }>;

    let completedIssues = 0;
    let incompleteIssues = 0;
    let completedPoints = 0;
    let incompletePoints = 0;
    const rolledOverIssueKeys: string[] = [];

    const moveIssueStmt = db.prepare(
      "UPDATE issues SET sprint_id = ?, updated_at = datetime('now') WHERE id = ?"
    );
    const logStmt = db.prepare(
      'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
    );

    for (const issue of sprintIssues) {
      const pts = issue.storyPoints ?? 0;
      if (issue.status === 'done') {
        completedIssues += 1;
        completedPoints += pts;
      } else {
        incompleteIssues += 1;
        incompletePoints += pts;
        moveIssueStmt.run(destinationSprintId, issue.id);
        logStmt.run(
          issue.id,
          actorId,
          'sprint_id',
          String(sprintId),
          destinationSprintId !== null ? String(destinationSprintId) : null
        );
        rolledOverIssueKeys.push(issue.issueKey);
      }
    }

    const snapResult = db
      .prepare(
        `INSERT INTO sprint_snapshots (
          sprint_id, project_id, completed_issues, incomplete_issues,
          completed_points, incomplete_points, rollover_target, target_sprint_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sprintId,
        projectId,
        completedIssues,
        incompleteIssues,
        completedPoints,
        incompletePoints,
        options.rolloverTarget,
        destinationSprintId
      );

    db.prepare("UPDATE sprints SET status = 'completed' WHERE id = ?").run(sprintId);

    const snapshot = db
      .prepare(
        `SELECT id, sprint_id AS sprintId, project_id AS projectId,
                completed_issues AS completedIssues, incomplete_issues AS incompleteIssues,
                completed_points AS completedPoints, incomplete_points AS incompletePoints,
                rollover_target AS rolloverTarget, target_sprint_id AS targetSprintId,
                completed_at AS completedAt
         FROM sprint_snapshots WHERE id = ?`
      )
      .get(Number(snapResult.lastInsertRowid)) as unknown as SprintSnapshotRecord;

    return {
      sprint: getSprintById(db, projectId, sprintId),
      snapshot,
      rolledOverIssueKeys
    };
  });
}

export function assignIssueToSprint(
  db: DbClient,
  projectId: number,
  sprintId: number | null,
  issueKey: string,
  actorId: number
): IssueRecord {
  return withTransaction(db, () => {
    if (sprintId !== null) {
      const sprint = db
        .prepare('SELECT id FROM sprints WHERE id = ? AND project_id = ?')
        .get(sprintId, projectId);
      if (!sprint) {
        throw new HttpError(404, 'Sprint not found');
      }
    }

    const issue = db
      .prepare('SELECT id, sprint_id FROM issues WHERE project_id = ? AND issue_key = ?')
      .get(projectId, issueKey.toUpperCase()) as { id: number; sprint_id: number | null } | undefined;

    if (!issue) {
      throw new HttpError(404, `Issue ${issueKey} not found`);
    }

    if (issue.sprint_id !== sprintId) {
      db.prepare("UPDATE issues SET sprint_id = ?, updated_at = datetime('now') WHERE id = ?").run(
        sprintId,
        issue.id
      );
      db.prepare(
        'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
      ).run(
        issue.id,
        actorId,
        'sprint_id',
        issue.sprint_id !== null ? String(issue.sprint_id) : null,
        sprintId !== null ? String(sprintId) : null
      );
    }

    return getHydratedIssueById(db, issue.id);
  });
}

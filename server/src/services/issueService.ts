import type { DbClient } from '../db/connection.js';
import { withTransaction } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';
import { validateStatusChange, type DependencyRef } from './workflowService.js';
import { buildStructuredQuerySql } from './queryParser.js';

export type IssueType = 'bug' | 'feature' | 'task' | 'epic';
export type IssueStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';
export type IssuePriority = 'low' | 'medium' | 'high' | 'urgent';

export interface LabelRecord {
  id: number;
  projectId: number;
  name: string;
  color: string;
}

export interface EpicRollup {
  subtaskCount: number;
  completedSubtaskCount: number;
  completionPercent: number;
  rolledUpPoints: number;
}

export interface IssueRecord {
  id: number;
  projectId: number;
  issueKey: string;
  title: string;
  description: string;
  issueType: IssueType;
  status: IssueStatus;
  priority: IssuePriority;
  storyPoints: number | null;
  sprintId: number | null;
  sprintName: string | null;
  assigneeId: number | null;
  assigneeName: string | null;
  reporterId: number;
  reporterName: string;
  parentIssueId: number | null;
  parentIssueKey: string | null;
  positionOrder: number;
  createdAt: string;
  updatedAt: string;
  labels: LabelRecord[];
  blocks: DependencyRef[];
  blockedBy: DependencyRef[];
  rollup: EpicRollup;
}

export interface CommentRecord {
  id: number;
  issueId: number;
  authorId: number;
  authorName: string;
  authorEmail: string;
  body: string;
  createdAt: string;
}

export interface ActivityLogRecord {
  id: number;
  issueId: number;
  actorId: number;
  actorName: string;
  fieldName: string;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
}

export interface CreateIssueInput {
  title: string;
  description?: string;
  issueType?: IssueType;
  status?: IssueStatus;
  priority?: IssuePriority;
  storyPoints?: number | null;
  sprintId?: number | null;
  assigneeId?: number | null;
  parentIssueId?: number | null;
  labelIds?: number[];
}

export interface UpdateIssueInput {
  title?: string;
  description?: string;
  issueType?: IssueType;
  status?: IssueStatus;
  priority?: IssuePriority;
  storyPoints?: number | null;
  sprintId?: number | null;
  assigneeId?: number | null;
  parentIssueId?: number | null;
  positionOrder?: number;
  labelIds?: number[];
}

export interface IssueFilterParams {
  sprintId?: number | 'backlog';
  status?: IssueStatus;
  priority?: IssuePriority;
  issueType?: IssueType;
  assigneeId?: number | 'unassigned';
  labelId?: number;
  q?: string;
  query?: string;
  currentUserId?: number;
}

interface RawIssueRow {
  id: number;
  project_id: number;
  issue_key: string;
  title: string;
  description: string;
  issue_type: IssueType;
  status: IssueStatus;
  priority: IssuePriority;
  story_points: number | null;
  sprint_id: number | null;
  sprint_name: string | null;
  assignee_id: number | null;
  assignee_name: string | null;
  reporter_id: number;
  reporter_name: string;
  parent_issue_id: number | null;
  parent_issue_key: string | null;
  position_order: number;
  created_at: string;
  updated_at: string;
}

function assertProjectMember(db: DbClient, projectId: number, userId: number): void {
  const row = db
    .prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?')
    .get(projectId, userId);
  if (!row) {
    throw new HttpError(400, 'Assignee must be a member of this project', { assigneeId: userId });
  }
}

function assertProjectSprint(db: DbClient, projectId: number, sprintId: number): void {
  const row = db
    .prepare('SELECT 1 FROM sprints WHERE id = ? AND project_id = ?')
    .get(sprintId, projectId);
  if (!row) {
    throw new HttpError(400, 'Sprint does not belong to this project', { sprintId });
  }
}

function assertProjectLabels(db: DbClient, projectId: number, labelIds: number[]): void {
  if (labelIds.length === 0) return;
  const uniqueIds = [...new Set(labelIds)];
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT id FROM labels WHERE project_id = ? AND id IN (${placeholders})`)
    .all(projectId, ...uniqueIds) as { id: number }[];
  if (rows.length !== uniqueIds.length) {
    throw new HttpError(400, 'One or more labels do not belong to this project', { labelIds });
  }
}

function assertValidParentIssue(
  db: DbClient,
  projectId: number,
  childIssueId: number | null,
  parentIssueId: number
): void {
  const parentRow = db
    .prepare('SELECT id, parent_issue_id FROM issues WHERE id = ? AND project_id = ?')
    .get(parentIssueId, projectId) as { id: number; parent_issue_id: number | null } | undefined;

  if (!parentRow) {
    throw new HttpError(400, 'Parent issue does not belong to this project', { parentIssueId });
  }

  if (childIssueId !== null && parentIssueId === childIssueId) {
    throw new HttpError(409, 'An issue cannot be its own parent', { reason: 'PARENT_CYCLE' });
  }

  // Walk upward from parentIssueId to detect circular parent chains
  if (childIssueId !== null) {
    const visited = new Set<number>([childIssueId]);
    let cursor: number | null = parentIssueId;
    const parentStmt = db.prepare('SELECT parent_issue_id AS parentId FROM issues WHERE id = ?');
    while (cursor !== null) {
      if (visited.has(cursor)) {
        throw new HttpError(409, 'Parent assignment would create a circular hierarchy', {
          reason: 'PARENT_CYCLE'
        });
      }
      visited.add(cursor);
      const next = parentStmt.get(cursor) as { parentId: number | null } | undefined;
      cursor = next?.parentId ?? null;
    }
  }
}

function fetchLabelsForIssues(db: DbClient, issueIds: number[]): Map<number, LabelRecord[]> {
  const map = new Map<number, LabelRecord[]>();
  if (issueIds.length === 0) return map;

  const placeholders = issueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT il.issue_id AS issueId, l.id, l.project_id AS projectId, l.name, l.color
       FROM issue_labels il
       JOIN labels l ON l.id = il.label_id
       WHERE il.issue_id IN (${placeholders})
       ORDER BY l.name ASC`
    )
    .all(...issueIds) as unknown as Array<LabelRecord & { issueId: number }>;

  for (const row of rows) {
    const existing = map.get(row.issueId) ?? [];
    existing.push({
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      color: row.color
    });
    map.set(row.issueId, existing);
  }
  return map;
}

function fetchDependenciesForIssues(
  db: DbClient,
  issueIds: number[]
): { blocksMap: Map<number, DependencyRef[]>; blockedByMap: Map<number, DependencyRef[]> } {
  const blocksMap = new Map<number, DependencyRef[]>();
  const blockedByMap = new Map<number, DependencyRef[]>();
  if (issueIds.length === 0) return { blocksMap, blockedByMap };

  const placeholders = issueIds.map(() => '?').join(', ');

  const blockingRows = db
    .prepare(
      `SELECT d.blocker_issue_id AS sourceId, i.id, i.issue_key AS issueKey, i.title, i.status
       FROM issue_dependencies d
       JOIN issues i ON i.id = d.blocked_issue_id
       WHERE d.blocker_issue_id IN (${placeholders})
       ORDER BY i.id ASC`
    )
    .all(...issueIds) as unknown as Array<DependencyRef & { sourceId: number }>;

  for (const row of blockingRows) {
    const list = blocksMap.get(row.sourceId) ?? [];
    list.push({ id: row.id, issueKey: row.issueKey, title: row.title, status: row.status });
    blocksMap.set(row.sourceId, list);
  }

  const blockedByRows = db
    .prepare(
      `SELECT d.blocked_issue_id AS sourceId, i.id, i.issue_key AS issueKey, i.title, i.status
       FROM issue_dependencies d
       JOIN issues i ON i.id = d.blocker_issue_id
       WHERE d.blocked_issue_id IN (${placeholders})
       ORDER BY i.id ASC`
    )
    .all(...issueIds) as unknown as Array<DependencyRef & { sourceId: number }>;

  for (const row of blockedByRows) {
    const list = blockedByMap.get(row.sourceId) ?? [];
    list.push({ id: row.id, issueKey: row.issueKey, title: row.title, status: row.status });
    blockedByMap.set(row.sourceId, list);
  }

  return { blocksMap, blockedByMap };
}

function fetchRollupsForIssues(db: DbClient, issueIds: number[]): Map<number, EpicRollup> {
  const map = new Map<number, EpicRollup>();
  if (issueIds.length === 0) return map;

  const placeholders = issueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT parent_issue_id AS parentId,
              COUNT(*) AS subtaskCount,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS completedSubtaskCount,
              COALESCE(SUM(COALESCE(story_points, 0)), 0) AS rolledUpPoints
       FROM issues
       WHERE parent_issue_id IN (${placeholders})
       GROUP BY parent_issue_id`
    )
    .all(...issueIds) as unknown as Array<{
    parentId: number;
    subtaskCount: number;
    completedSubtaskCount: number;
    rolledUpPoints: number;
  }>;

  for (const row of rows) {
    const completed = row.completedSubtaskCount ?? 0;
    map.set(row.parentId, {
      subtaskCount: row.subtaskCount,
      completedSubtaskCount: completed,
      completionPercent:
        row.subtaskCount > 0 ? Math.round((completed / row.subtaskCount) * 100) : 0,
      rolledUpPoints: row.rolledUpPoints ?? 0
    });
  }
  return map;
}

const EMPTY_ROLLUP: EpicRollup = {
  subtaskCount: 0,
  completedSubtaskCount: 0,
  completionPercent: 0,
  rolledUpPoints: 0
};

function mapRawIssue(
  row: RawIssueRow,
  labels: LabelRecord[],
  blocks: DependencyRef[],
  blockedBy: DependencyRef[],
  rollup: EpicRollup
): IssueRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    issueKey: row.issue_key,
    title: row.title,
    description: row.description,
    issueType: row.issue_type,
    status: row.status,
    priority: row.priority,
    storyPoints: row.story_points,
    sprintId: row.sprint_id,
    sprintName: row.sprint_name,
    assigneeId: row.assignee_id,
    assigneeName: row.assignee_name,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name,
    parentIssueId: row.parent_issue_id,
    parentIssueKey: row.parent_issue_key,
    positionOrder: row.position_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    labels,
    blocks,
    blockedBy,
    rollup
  };
}

export function hydrateIssueRows(db: DbClient, rows: RawIssueRow[]): IssueRecord[] {
  const issueIds = rows.map((r) => r.id);
  const labelsMap = fetchLabelsForIssues(db, issueIds);
  const { blocksMap, blockedByMap } = fetchDependenciesForIssues(db, issueIds);
  const rollupMap = fetchRollupsForIssues(db, issueIds);
  return rows.map((row) =>
    mapRawIssue(
      row,
      labelsMap.get(row.id) ?? [],
      blocksMap.get(row.id) ?? [],
      blockedByMap.get(row.id) ?? [],
      rollupMap.get(row.id) ?? EMPTY_ROLLUP
    )
  );
}

export function getHydratedIssueById(db: DbClient, issueId: number): IssueRecord {
  const row = db
    .prepare(
      `SELECT i.*, s.name AS sprint_name, a.name AS assignee_name,
              r.name AS reporter_name, p.issue_key AS parent_issue_key
       FROM issues i
       LEFT JOIN sprints s ON s.id = i.sprint_id
       LEFT JOIN users a ON a.id = i.assignee_id
       JOIN users r ON r.id = i.reporter_id
       LEFT JOIN issues p ON p.id = i.parent_issue_id
       WHERE i.id = ?`
    )
    .get(issueId) as RawIssueRow | undefined;

  if (!row) {
    throw new HttpError(404, 'Issue not found');
  }
  return hydrateIssueRows(db, [row])[0];
}

export function createIssue(
  db: DbClient,
  projectId: number,
  reporterId: number,
  input: CreateIssueInput
): IssueRecord {
  return withTransaction(db, () => {
    if (input.assigneeId !== undefined && input.assigneeId !== null) {
      assertProjectMember(db, projectId, input.assigneeId);
    }
    if (input.sprintId !== undefined && input.sprintId !== null) {
      assertProjectSprint(db, projectId, input.sprintId);
    }
    if (input.parentIssueId !== undefined && input.parentIssueId !== null) {
      assertValidParentIssue(db, projectId, null, input.parentIssueId);
    }
    const labelIds = input.labelIds ? [...new Set(input.labelIds)] : [];
    assertProjectLabels(db, projectId, labelIds);

    const targetStatus: IssueStatus = input.status ?? 'backlog';
    const targetSprintId = input.sprintId ?? null;

    validateStatusChange(db, {
      projectId,
      issueId: null,
      fromStatus: null,
      toStatus: targetStatus,
      sprintId: targetSprintId
    });

    const project = db
      .prepare('SELECT id, project_key, next_issue_seq FROM projects WHERE id = ?')
      .get(projectId) as { id: number; project_key: string; next_issue_seq: number } | undefined;

    if (!project) {
      throw new HttpError(404, 'Project not found');
    }

    const seq = project.next_issue_seq;
    const issueKey = `${project.project_key}-${seq}`;
    db.prepare('UPDATE projects SET next_issue_seq = next_issue_seq + 1 WHERE id = ?').run(projectId);

    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(position_order), -1) AS maxOrder FROM issues WHERE project_id = ? AND status = ?')
      .get(projectId, targetStatus) as { maxOrder: number };

    const result = db
      .prepare(
        `INSERT INTO issues (
          project_id, issue_key, title, description, issue_type, status, priority,
          story_points, sprint_id, assignee_id, reporter_id, parent_issue_id, position_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        issueKey,
        input.title.trim(),
        input.description ?? '',
        input.issueType ?? 'task',
        targetStatus,
        input.priority ?? 'medium',
        input.storyPoints ?? null,
        targetSprintId,
        input.assigneeId ?? null,
        reporterId,
        input.parentIssueId ?? null,
        maxOrderRow.maxOrder + 1
      );

    const issueId = Number(result.lastInsertRowid);

    const insertLabelStmt = db.prepare('INSERT INTO issue_labels (issue_id, label_id) VALUES (?, ?)');
    for (const labelId of labelIds) {
      insertLabelStmt.run(issueId, labelId);
    }

    db.prepare(
      'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
    ).run(issueId, reporterId, 'created', null, issueKey);

    return getHydratedIssueById(db, issueId);
  });
}

export function listIssues(db: DbClient, projectId: number, filters: IssueFilterParams = {}): IssueRecord[] {
  const conditions: string[] = ['i.project_id = ?'];
  const params: Array<string | number> = [projectId];

  if (filters.sprintId === 'backlog') {
    conditions.push('i.sprint_id IS NULL');
  } else if (typeof filters.sprintId === 'number') {
    conditions.push('i.sprint_id = ?');
    params.push(filters.sprintId);
  }

  if (filters.status) {
    conditions.push('i.status = ?');
    params.push(filters.status);
  }

  if (filters.priority) {
    conditions.push('i.priority = ?');
    params.push(filters.priority);
  }

  if (filters.issueType) {
    conditions.push('i.issue_type = ?');
    params.push(filters.issueType);
  }

  if (filters.assigneeId === 'unassigned') {
    conditions.push('i.assignee_id IS NULL');
  } else if (typeof filters.assigneeId === 'number') {
    conditions.push('i.assignee_id = ?');
    params.push(filters.assigneeId);
  }

  if (typeof filters.labelId === 'number') {
    conditions.push(
      'EXISTS (SELECT 1 FROM issue_labels il WHERE il.issue_id = i.id AND il.label_id = ?)'
    );
    params.push(filters.labelId);
  }

  if (filters.q && filters.q.trim()) {
    const like = `%${filters.q.trim()}%`;
    conditions.push('(i.issue_key LIKE ? OR i.title LIKE ? OR i.description LIKE ?)');
    params.push(like, like, like);
  }

  if (filters.query && filters.query.trim()) {
    const parsed = buildStructuredQuerySql(filters.query, filters.currentUserId ?? 0);
    conditions.push(...parsed.conditions);
    params.push(...parsed.params);
  }

  const sql = `
    SELECT i.*, s.name AS sprint_name, a.name AS assignee_name,
           r.name AS reporter_name, p.issue_key AS parent_issue_key
    FROM issues i
    LEFT JOIN sprints s ON s.id = i.sprint_id
    LEFT JOIN users a ON a.id = i.assignee_id
    JOIN users r ON r.id = i.reporter_id
    LEFT JOIN issues p ON p.id = i.parent_issue_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY i.position_order ASC, i.id ASC
  `;

  const rows = db.prepare(sql).all(...params) as unknown as RawIssueRow[];
  return hydrateIssueRows(db, rows);
}

export function getIssueDetailByKey(
  db: DbClient,
  projectId: number,
  issueKey: string
): {
  issue: IssueRecord;
  comments: CommentRecord[];
  activity: ActivityLogRecord[];
  subtasks: IssueRecord[];
} {
  const row = db
    .prepare('SELECT id FROM issues WHERE project_id = ? AND issue_key = ?')
    .get(projectId, issueKey.toUpperCase()) as { id: number } | undefined;

  if (!row) {
    throw new HttpError(404, `Issue ${issueKey} not found`);
  }

  const issue = getHydratedIssueById(db, row.id);
  const comments = db
    .prepare(
      `SELECT c.id, c.issue_id AS issueId, c.author_id AS authorId,
              u.name AS authorName, u.email AS authorEmail, c.body, c.created_at AS createdAt
       FROM comments c
       JOIN users u ON u.id = c.author_id
       WHERE c.issue_id = ?
       ORDER BY c.created_at ASC, c.id ASC`
    )
    .all(row.id) as unknown as CommentRecord[];

  const activity = db
    .prepare(
      `SELECT al.id, al.issue_id AS issueId, al.actor_id AS actorId,
              u.name AS actorName, al.field_name AS fieldName,
              al.old_value AS oldValue, al.new_value AS newValue, al.created_at AS createdAt
       FROM activity_logs al
       JOIN users u ON u.id = al.actor_id
       WHERE al.issue_id = ?
       ORDER BY al.created_at ASC, al.id ASC`
    )
    .all(row.id) as unknown as ActivityLogRecord[];

  const subtaskRows = db
    .prepare(
      `SELECT i.*, s.name AS sprint_name, a.name AS assignee_name,
              r.name AS reporter_name, p.issue_key AS parent_issue_key
       FROM issues i
       LEFT JOIN sprints s ON s.id = i.sprint_id
       LEFT JOIN users a ON a.id = i.assignee_id
       JOIN users r ON r.id = i.reporter_id
       LEFT JOIN issues p ON p.id = i.parent_issue_id
       WHERE i.parent_issue_id = ?
       ORDER BY i.id ASC`
    )
    .all(row.id) as unknown as RawIssueRow[];

  return {
    issue,
    comments,
    activity,
    subtasks: hydrateIssueRows(db, subtaskRows)
  };
}

function toAuditValue(val: string | number | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  return String(val);
}

export function updateIssueInTransaction(
  db: DbClient,
  projectId: number,
  issueKey: string,
  actorId: number,
  patch: UpdateIssueInput
): IssueRecord {
  const existing = db
    .prepare('SELECT * FROM issues WHERE project_id = ? AND issue_key = ?')
    .get(projectId, issueKey.toUpperCase()) as RawIssueRow | undefined;

  if (!existing) {
    throw new HttpError(404, `Issue ${issueKey} not found`);
  }

  if (patch.assigneeId !== undefined && patch.assigneeId !== null) {
    assertProjectMember(db, projectId, patch.assigneeId);
  }
  if (patch.sprintId !== undefined && patch.sprintId !== null) {
    assertProjectSprint(db, projectId, patch.sprintId);
  }
  if (patch.parentIssueId !== undefined && patch.parentIssueId !== null) {
    assertValidParentIssue(db, projectId, existing.id, patch.parentIssueId);
  }
  if (patch.labelIds !== undefined) {
    assertProjectLabels(db, projectId, patch.labelIds);
  }

  const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
  const nextDescription = patch.description !== undefined ? patch.description : existing.description;
  const nextIssueType = patch.issueType !== undefined ? patch.issueType : existing.issue_type;
  const nextStatus = patch.status !== undefined ? patch.status : existing.status;
  const nextPriority = patch.priority !== undefined ? patch.priority : existing.priority;
  const nextStoryPoints = patch.storyPoints !== undefined ? patch.storyPoints : existing.story_points;
  const nextSprintId = patch.sprintId !== undefined ? patch.sprintId : existing.sprint_id;
  const nextAssigneeId = patch.assigneeId !== undefined ? patch.assigneeId : existing.assignee_id;
  const nextParentIssueId =
    patch.parentIssueId !== undefined ? patch.parentIssueId : existing.parent_issue_id;
  const nextPositionOrder =
    patch.positionOrder !== undefined ? patch.positionOrder : existing.position_order;

  // Enforce centralized transition rules, blocker rules, and column WIP caps
  validateStatusChange(db, {
    projectId,
    issueId: existing.id,
    fromStatus: existing.status,
    toStatus: nextStatus,
    sprintId: nextSprintId
  });

  // Also check WIP cap if moving an issue into a different sprint without changing status
  if (nextStatus === existing.status && nextSprintId !== existing.sprint_id) {
    validateStatusChange(db, {
      projectId,
      issueId: existing.id,
      fromStatus: null,
      toStatus: nextStatus,
      sprintId: nextSprintId
    });
  }

  db.prepare(
    `UPDATE issues
     SET title = ?, description = ?, issue_type = ?, status = ?, priority = ?,
         story_points = ?, sprint_id = ?, assignee_id = ?, parent_issue_id = ?, position_order = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    nextTitle,
    nextDescription,
    nextIssueType,
    nextStatus,
    nextPriority,
    nextStoryPoints,
    nextSprintId,
    nextAssigneeId,
    nextParentIssueId,
    nextPositionOrder,
    existing.id
  );

  const logStmt = db.prepare(
    'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
  );

  const trackedChanges: Array<[string, string | number | null, string | number | null]> = [
    ['status', existing.status, nextStatus],
    ['priority', existing.priority, nextPriority],
    ['assignee_id', existing.assignee_id, nextAssigneeId],
    ['sprint_id', existing.sprint_id, nextSprintId],
    ['story_points', existing.story_points, nextStoryPoints],
    ['issue_type', existing.issue_type, nextIssueType],
    ['parent_issue_id', existing.parent_issue_id, nextParentIssueId],
    ['title', existing.title, nextTitle]
  ];

  for (const [field, oldVal, newVal] of trackedChanges) {
    const oldStr = toAuditValue(oldVal);
    const newStr = toAuditValue(newVal);
    if (oldStr !== newStr) {
      logStmt.run(existing.id, actorId, field, oldStr, newStr);
    }
  }

  if (patch.labelIds !== undefined) {
    const uniqueLabelIds = [...new Set(patch.labelIds)];
    db.prepare('DELETE FROM issue_labels WHERE issue_id = ?').run(existing.id);
    const insertLabelStmt = db.prepare('INSERT INTO issue_labels (issue_id, label_id) VALUES (?, ?)');
    for (const labelId of uniqueLabelIds) {
      insertLabelStmt.run(existing.id, labelId);
    }
  }

  return getHydratedIssueById(db, existing.id);
}

export function updateIssueByKey(
  db: DbClient,
  projectId: number,
  issueKey: string,
  actorId: number,
  patch: UpdateIssueInput
): IssueRecord {
  return withTransaction(db, () =>
    updateIssueInTransaction(db, projectId, issueKey, actorId, patch)
  );
}

export interface BulkIssueUpdates {
  status?: IssueStatus;
  priority?: IssuePriority;
  sprintId?: number | null;
  assigneeId?: number | null;
  addLabelIds?: number[];
  removeLabelIds?: number[];
}

export function bulkUpdateIssues(
  db: DbClient,
  projectId: number,
  actorId: number,
  issueKeys: string[],
  updates: BulkIssueUpdates
): IssueRecord[] {
  const uniqueKeys = [...new Set(issueKeys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (uniqueKeys.length === 0) {
    throw new HttpError(400, 'At least one issueKey is required for bulk update');
  }

  return withTransaction(db, () => {
    if (updates.addLabelIds && updates.addLabelIds.length > 0) {
      assertProjectLabels(db, projectId, updates.addLabelIds);
    }
    if (updates.removeLabelIds && updates.removeLabelIds.length > 0) {
      assertProjectLabels(db, projectId, updates.removeLabelIds);
    }

    const updatedIssues: IssueRecord[] = [];
    for (const key of uniqueKeys) {
      const existing = db
        .prepare('SELECT id FROM issues WHERE project_id = ? AND issue_key = ?')
        .get(projectId, key) as { id: number } | undefined;

      if (!existing) {
        throw new HttpError(404, `Issue ${key} not found in this project`);
      }

      let nextLabelIds: number[] | undefined;
      if (
        (updates.addLabelIds && updates.addLabelIds.length > 0) ||
        (updates.removeLabelIds && updates.removeLabelIds.length > 0)
      ) {
        const currentRows = db
          .prepare('SELECT label_id AS labelId FROM issue_labels WHERE issue_id = ?')
          .all(existing.id) as Array<{ labelId: number }>;
        const set = new Set(currentRows.map((r) => r.labelId));
        for (const id of updates.addLabelIds ?? []) set.add(id);
        for (const id of updates.removeLabelIds ?? []) set.delete(id);
        nextLabelIds = [...set];
      }

      const patch: UpdateIssueInput = {};
      if (updates.status !== undefined) patch.status = updates.status;
      if (updates.priority !== undefined) patch.priority = updates.priority;
      if (updates.sprintId !== undefined) patch.sprintId = updates.sprintId;
      if (updates.assigneeId !== undefined) patch.assigneeId = updates.assigneeId;
      if (nextLabelIds !== undefined) patch.labelIds = nextLabelIds;

      updatedIssues.push(updateIssueInTransaction(db, projectId, key, actorId, patch));
    }

    return updatedIssues;
  });
}

export function deleteIssueByKey(db: DbClient, projectId: number, issueKey: string): void {
  const result = db
    .prepare('DELETE FROM issues WHERE project_id = ? AND issue_key = ?')
    .run(projectId, issueKey.toUpperCase());

  if (result.changes === 0) {
    throw new HttpError(404, `Issue ${issueKey} not found`);
  }
}

export function addIssueComment(
  db: DbClient,
  projectId: number,
  issueKey: string,
  authorId: number,
  body: string
): CommentRecord {
  const issue = db
    .prepare('SELECT id FROM issues WHERE project_id = ? AND issue_key = ?')
    .get(projectId, issueKey.toUpperCase()) as { id: number } | undefined;

  if (!issue) {
    throw new HttpError(404, `Issue ${issueKey} not found`);
  }

  const result = db
    .prepare('INSERT INTO comments (issue_id, author_id, body) VALUES (?, ?, ?)')
    .run(issue.id, authorId, body.trim());

  return db
    .prepare(
      `SELECT c.id, c.issue_id AS issueId, c.author_id AS authorId,
              u.name AS authorName, u.email AS authorEmail, c.body, c.created_at AS createdAt
       FROM comments c
       JOIN users u ON u.id = c.author_id
       WHERE c.id = ?`
    )
    .get(Number(result.lastInsertRowid)) as unknown as CommentRecord;
}

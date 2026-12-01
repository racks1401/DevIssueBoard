import type { DbClient } from '../db/connection.js';
import { withTransaction } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';
import type { IssueStatus } from './issueService.js';

export interface DependencyRef {
  id: number;
  issueKey: string;
  title: string;
  status: IssueStatus;
}

export interface WorkflowRule {
  fromStatus: IssueStatus;
  toStatus: IssueStatus;
}

export interface WipLimit {
  status: IssueStatus;
  maxItems: number;
}

export interface ProjectWorkflowConfig {
  hasCustomTransitions: boolean;
  transitions: WorkflowRule[];
  wipLimits: WipLimit[];
}

export function getProjectWorkflowConfig(
  db: DbClient,
  projectId: number
): ProjectWorkflowConfig {
  const transitions = db
    .prepare(
      `SELECT from_status AS fromStatus, to_status AS toStatus
       FROM project_workflow_rules
       WHERE project_id = ?
       ORDER BY from_status ASC, to_status ASC`
    )
    .all(projectId) as unknown as WorkflowRule[];

  const wipLimits = db
    .prepare(
      `SELECT status, max_items AS maxItems
       FROM project_wip_limits
       WHERE project_id = ?
       ORDER BY status ASC`
    )
    .all(projectId) as unknown as WipLimit[];

  return {
    hasCustomTransitions: transitions.length > 0,
    transitions,
    wipLimits
  };
}

export function updateProjectWorkflowConfig(
  db: DbClient,
  projectId: number,
  input: {
    transitions?: WorkflowRule[];
    wipLimits?: WipLimit[];
  }
): ProjectWorkflowConfig {
  return withTransaction(db, () => {
    if (input.transitions !== undefined) {
      db.prepare('DELETE FROM project_workflow_rules WHERE project_id = ?').run(projectId);
      const insertRule = db.prepare(
        'INSERT OR IGNORE INTO project_workflow_rules (project_id, from_status, to_status) VALUES (?, ?, ?)'
      );
      for (const rule of input.transitions) {
        if (rule.fromStatus !== rule.toStatus) {
          insertRule.run(projectId, rule.fromStatus, rule.toStatus);
        }
      }
    }

    if (input.wipLimits !== undefined) {
      db.prepare('DELETE FROM project_wip_limits WHERE project_id = ?').run(projectId);
      const insertWip = db.prepare(
        'INSERT INTO project_wip_limits (project_id, status, max_items) VALUES (?, ?, ?)'
      );
      for (const limit of input.wipLimits) {
        insertWip.run(projectId, limit.status, limit.maxItems);
      }
    }

    return getProjectWorkflowConfig(db, projectId);
  });
}

export function validateStatusChange(
  db: DbClient,
  params: {
    projectId: number;
    issueId: number | null;
    fromStatus: IssueStatus | null;
    toStatus: IssueStatus;
    sprintId: number | null;
  }
): void {
  const { projectId, issueId, fromStatus, toStatus, sprintId } = params;

  if (fromStatus !== null && fromStatus === toStatus) {
    return;
  }

  // 1. Check configurable transition matrix if the project defines custom rules
  if (fromStatus !== null) {
    const ruleCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM project_workflow_rules WHERE project_id = ?')
      .get(projectId) as { cnt: number };

    if (ruleCount.cnt > 0) {
      const allowed = db
        .prepare(
          'SELECT 1 FROM project_workflow_rules WHERE project_id = ? AND from_status = ? AND to_status = ?'
        )
        .get(projectId, fromStatus, toStatus);

      if (!allowed) {
        const allowedRows = db
          .prepare(
            'SELECT to_status AS toStatus FROM project_workflow_rules WHERE project_id = ? AND from_status = ?'
          )
          .all(projectId, fromStatus) as Array<{ toStatus: IssueStatus }>;
        throw new HttpError(
          409,
          `Transition from '${fromStatus}' to '${toStatus}' is not allowed by project workflow rules`,
          {
            reason: 'INVALID_TRANSITION',
            fromStatus,
            toStatus,
            allowedTargets: allowedRows.map((r) => r.toStatus)
          }
        );
      }
    }
  }

  // 2. Check open blockers before allowing transition to 'done'
  if (toStatus === 'done' && issueId !== null) {
    const openBlockers = db
      .prepare(
        `SELECT i.id, i.issue_key AS issueKey, i.title, i.status
         FROM issue_dependencies d
         JOIN issues i ON i.id = d.blocker_issue_id
         WHERE d.blocked_issue_id = ? AND i.status != 'done'
         ORDER BY i.id ASC`
      )
      .all(issueId) as unknown as DependencyRef[];

    if (openBlockers.length > 0) {
      const blockerKeys = openBlockers.map((b) => b.issueKey).join(', ');
      throw new HttpError(
        409,
        `Cannot mark issue as done while open blockers exist: ${blockerKeys}`,
        {
          reason: 'OPEN_BLOCKERS',
          blockers: openBlockers
        }
      );
    }
  }

  // 3. Check column WIP limit (excluding the issue itself)
  const wipRow = db
    .prepare('SELECT max_items AS maxItems FROM project_wip_limits WHERE project_id = ? AND status = ?')
    .get(projectId, toStatus) as { maxItems: number } | undefined;

  if (wipRow) {
    const countRow =
      sprintId === null
        ? (db
            .prepare(
              'SELECT COUNT(*) AS cnt FROM issues WHERE project_id = ? AND sprint_id IS NULL AND status = ? AND id != ?'
            )
            .get(projectId, toStatus, issueId ?? -1) as { cnt: number })
        : (db
            .prepare(
              'SELECT COUNT(*) AS cnt FROM issues WHERE project_id = ? AND sprint_id = ? AND status = ? AND id != ?'
            )
            .get(projectId, sprintId, toStatus, issueId ?? -1) as { cnt: number });

    if (countRow.cnt >= wipRow.maxItems) {
      throw new HttpError(
        409,
        `WIP limit of ${wipRow.maxItems} reached for column '${toStatus}'`,
        {
          reason: 'WIP_LIMIT_EXCEEDED',
          status: toStatus,
          limit: wipRow.maxItems,
          currentCount: countRow.cnt
        }
      );
    }
  }
}

function findCyclePathDfs(
  db: DbClient,
  startIssueId: number,
  targetIssueId: number
): number[] | null {
  const visited = new Set<number>();
  const path: number[] = [startIssueId];

  const getNeighborsStmt = db.prepare(
    'SELECT blocked_issue_id AS nextId FROM issue_dependencies WHERE blocker_issue_id = ?'
  );

  function dfs(currentId: number): boolean {
    if (currentId === targetIssueId) {
      return true;
    }
    visited.add(currentId);
    const neighbors = getNeighborsStmt.all(currentId) as Array<{ nextId: number }>;
    for (const { nextId } of neighbors) {
      if (nextId === targetIssueId) {
        path.push(nextId);
        return true;
      }
      if (!visited.has(nextId)) {
        path.push(nextId);
        if (dfs(nextId)) {
          return true;
        }
        path.pop();
      }
    }
    return false;
  }

  return dfs(startIssueId) ? path : null;
}

export function addIssueDependency(
  db: DbClient,
  projectId: number,
  sourceKey: string,
  targetKey: string,
  relation: 'blocks' | 'blocked_by',
  actorId: number
): { blockerKey: string; blockedKey: string } {
  const normalizedSource = sourceKey.toUpperCase();
  const normalizedTarget = targetKey.toUpperCase();
  const blockerKey = relation === 'blocks' ? normalizedSource : normalizedTarget;
  const blockedKey = relation === 'blocks' ? normalizedTarget : normalizedSource;

  return withTransaction(db, () => {
    const blocker = db
      .prepare('SELECT id, issue_key AS issueKey FROM issues WHERE project_id = ? AND issue_key = ?')
      .get(projectId, blockerKey) as { id: number; issueKey: string } | undefined;

    if (!blocker) {
      throw new HttpError(404, `Issue ${blockerKey} not found in this project`);
    }

    const blocked = db
      .prepare('SELECT id, issue_key AS issueKey FROM issues WHERE project_id = ? AND issue_key = ?')
      .get(projectId, blockedKey) as { id: number; issueKey: string } | undefined;

    if (!blocked) {
      throw new HttpError(404, `Issue ${blockedKey} not found in this project`);
    }

    if (blocker.id === blocked.id) {
      throw new HttpError(409, 'An issue cannot depend on itself', {
        reason: 'SELF_DEPENDENCY',
        issueKey: blocker.issueKey
      });
    }

    const existing = db
      .prepare(
        'SELECT 1 FROM issue_dependencies WHERE blocker_issue_id = ? AND blocked_issue_id = ?'
      )
      .get(blocker.id, blocked.id);

    if (existing) {
      throw new HttpError(
        409,
        `Dependency ${blocker.issueKey} -> ${blocked.issueKey} already exists`,
        { reason: 'DUPLICATE_DEPENDENCY' }
      );
    }

    // Adding edge (blocker -> blocked) creates a cycle iff blocker is reachable from blocked
    const cycleIds = findCyclePathDfs(db, blocked.id, blocker.id);
    if (cycleIds) {
      const keyStmt = db.prepare('SELECT issue_key AS issueKey FROM issues WHERE id = ?');
      const cycleKeys = [
        blocker.issueKey,
        ...cycleIds.map((id) => (keyStmt.get(id) as { issueKey: string }).issueKey)
      ];
      throw new HttpError(
        409,
        `Dependency creates a cycle: ${cycleKeys.join(' -> ')}`,
        {
          reason: 'DEPENDENCY_CYCLE',
          cycle: cycleKeys
        }
      );
    }

    db.prepare(
      'INSERT INTO issue_dependencies (blocker_issue_id, blocked_issue_id) VALUES (?, ?)'
    ).run(blocker.id, blocked.id);

    const logStmt = db.prepare(
      'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
    );
    logStmt.run(blocker.id, actorId, 'blocks', null, blocked.issueKey);
    logStmt.run(blocked.id, actorId, 'blocked_by', null, blocker.issueKey);

    return { blockerKey: blocker.issueKey, blockedKey: blocked.issueKey };
  });
}

export function removeIssueDependency(
  db: DbClient,
  projectId: number,
  sourceKey: string,
  targetKey: string,
  relation: 'blocks' | 'blocked_by',
  actorId: number
): void {
  const normalizedSource = sourceKey.toUpperCase();
  const normalizedTarget = targetKey.toUpperCase();
  const blockerKey = relation === 'blocks' ? normalizedSource : normalizedTarget;
  const blockedKey = relation === 'blocks' ? normalizedTarget : normalizedSource;

  withTransaction(db, () => {
    const blocker = db
      .prepare('SELECT id, issue_key AS issueKey FROM issues WHERE project_id = ? AND issue_key = ?')
      .get(projectId, blockerKey) as { id: number; issueKey: string } | undefined;
    const blocked = db
      .prepare('SELECT id, issue_key AS issueKey FROM issues WHERE project_id = ? AND issue_key = ?')
      .get(projectId, blockedKey) as { id: number; issueKey: string } | undefined;

    if (!blocker || !blocked) {
      throw new HttpError(404, 'One or both issues were not found in this project');
    }

    const result = db
      .prepare(
        'DELETE FROM issue_dependencies WHERE blocker_issue_id = ? AND blocked_issue_id = ?'
      )
      .run(blocker.id, blocked.id);

    if (result.changes === 0) {
      throw new HttpError(404, 'Dependency relation not found');
    }

    const logStmt = db.prepare(
      'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
    );
    logStmt.run(blocker.id, actorId, 'blocks', blocked.issueKey, null);
    logStmt.run(blocked.id, actorId, 'blocked_by', blocker.issueKey, null);
  });
}

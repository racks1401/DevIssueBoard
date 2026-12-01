import type { DbClient } from '../db/connection.js';
import { withTransaction } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';
import {
  listIssues,
  type IssuePriority,
  type IssueStatus,
  type IssueType
} from './issueService.js';

export interface ExportIssueEntry {
  issueKey: string;
  title: string;
  description: string;
  issueType: IssueType;
  status: IssueStatus;
  priority: IssuePriority;
  storyPoints: number | null;
  parentIssueKey: string | null;
  labels: string[];
  blocks: string[];
}

export interface ProjectExportBundle {
  version: 2;
  projectKey: string;
  labels: Array<{ name: string; color: string }>;
  issues: ExportIssueEntry[];
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csvText[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

export function exportProjectData(
  db: DbClient,
  projectId: number,
  format: 'json' | 'csv'
): { contentType: string; body: string; bundle: ProjectExportBundle } {
  const project = db
    .prepare('SELECT project_key AS projectKey FROM projects WHERE id = ?')
    .get(projectId) as { projectKey: string } | undefined;
  if (!project) {
    throw new HttpError(404, 'Project not found');
  }

  const labels = db
    .prepare('SELECT name, color FROM labels WHERE project_id = ? ORDER BY name ASC')
    .all(projectId) as Array<{ name: string; color: string }>;

  const issues = listIssues(db, projectId);
  const exportedIssues: ExportIssueEntry[] = issues.map((i) => ({
    issueKey: i.issueKey,
    title: i.title,
    description: i.description,
    issueType: i.issueType,
    status: i.status,
    priority: i.priority,
    storyPoints: i.storyPoints,
    parentIssueKey: i.parentIssueKey,
    labels: i.labels.map((l) => l.name),
    blocks: i.blocks.map((b) => b.issueKey)
  }));

  const bundle: ProjectExportBundle = {
    version: 2,
    projectKey: project.projectKey,
    labels,
    issues: exportedIssues
  };

  if (format === 'json') {
    return {
      contentType: 'application/json',
      body: JSON.stringify(bundle, null, 2),
      bundle
    };
  }

  const header = [
    'issueKey',
    'title',
    'description',
    'issueType',
    'status',
    'priority',
    'storyPoints',
    'parentIssueKey',
    'labels',
    'blocks'
  ];
  const lines = [header.join(',')];
  for (const item of exportedIssues) {
    lines.push(
      [
        escapeCsvCell(item.issueKey),
        escapeCsvCell(item.title),
        escapeCsvCell(item.description),
        escapeCsvCell(item.issueType),
        escapeCsvCell(item.status),
        escapeCsvCell(item.priority),
        escapeCsvCell(item.storyPoints),
        escapeCsvCell(item.parentIssueKey),
        escapeCsvCell(item.labels.join(';')),
        escapeCsvCell(item.blocks.join(';'))
      ].join(',')
    );
  }

  return {
    contentType: 'text/csv',
    body: lines.join('\n'),
    bundle
  };
}

const VALID_TYPES = new Set<IssueType>(['bug', 'feature', 'task', 'epic']);
const VALID_STATUSES = new Set<IssueStatus>(['backlog', 'todo', 'in_progress', 'in_review', 'done']);
const VALID_PRIORITIES = new Set<IssuePriority>(['low', 'medium', 'high', 'urgent']);

export interface ImportReport {
  dryRun: boolean;
  valid: boolean;
  issuesToCreate: number;
  labelsToCreate: string[];
  dependenciesToCreate: number;
  errors: string[];
  createdKeys: string[];
}

export function importProjectData(
  db: DbClient,
  projectId: number,
  actorId: number,
  input: {
    format: 'json' | 'csv';
    payload: string;
    dryRun?: boolean;
  }
): ImportReport {
  const project = db
    .prepare('SELECT id, project_key AS projectKey, next_issue_seq AS nextSeq FROM projects WHERE id = ?')
    .get(projectId) as { id: number; projectKey: string; nextSeq: number } | undefined;

  if (!project) {
    throw new HttpError(404, 'Project not found');
  }

  let parsedIssues: ExportIssueEntry[] = [];
  let parsedLabels: Array<{ name: string; color: string }> = [];

  if (input.format === 'json') {
    let raw: Partial<ProjectExportBundle>;
    try {
      raw = JSON.parse(input.payload) as Partial<ProjectExportBundle>;
    } catch {
      throw new HttpError(400, 'Invalid JSON import payload');
    }
    if (!Array.isArray(raw.issues)) {
      throw new HttpError(400, 'JSON import payload must include an issues array');
    }
    parsedLabels = Array.isArray(raw.labels) ? raw.labels : [];
    parsedIssues = raw.issues.map((item) => ({
      issueKey: String(item.issueKey ?? '').trim().toUpperCase(),
      title: String(item.title ?? '').trim(),
      description: String(item.description ?? ''),
      issueType: (item.issueType ?? 'task') as IssueType,
      status: (item.status ?? 'backlog') as IssueStatus,
      priority: (item.priority ?? 'medium') as IssuePriority,
      storyPoints:
        item.storyPoints === null || item.storyPoints === undefined
          ? null
          : Number(item.storyPoints),
      parentIssueKey: item.parentIssueKey ? String(item.parentIssueKey).trim().toUpperCase() : null,
      labels: Array.isArray(item.labels) ? item.labels.map(String) : [],
      blocks: Array.isArray(item.blocks) ? item.blocks.map((k) => String(k).trim().toUpperCase()) : []
    }));
  } else {
    const rows = parseCsvRows(input.payload);
    if (rows.length < 2) {
      throw new HttpError(400, 'CSV import must contain a header row and at least one issue row');
    }
    const header = rows[0].map((h) => h.trim());
    const idx = (col: string) => header.indexOf(col);
    if (idx('title') === -1) {
      throw new HttpError(400, 'CSV import must include a "title" column');
    }
    for (let r = 1; r < rows.length; r += 1) {
      const cells = rows[r];
      const get = (col: string) => {
        const i = idx(col);
        return i >= 0 ? (cells[i] ?? '').trim() : '';
      };
      const spRaw = get('storyPoints');
      parsedIssues.push({
        issueKey: get('issueKey').toUpperCase(),
        title: get('title'),
        description: get('description'),
        issueType: (get('issueType') || 'task') as IssueType,
        status: (get('status') || 'backlog') as IssueStatus,
        priority: (get('priority') || 'medium') as IssuePriority,
        storyPoints: spRaw === '' ? null : Number(spRaw),
        parentIssueKey: get('parentIssueKey') ? get('parentIssueKey').toUpperCase() : null,
        labels: get('labels')
          ? get('labels').split(';').map((s) => s.trim()).filter(Boolean)
          : [],
        blocks: get('blocks')
          ? get('blocks').split(';').map((s) => s.trim().toUpperCase()).filter(Boolean)
          : []
      });
    }
  }

  const errors: string[] = [];
  const existingKeysRows = db
    .prepare('SELECT issue_key AS issueKey FROM issues')
    .all() as Array<{ issueKey: string }>;
  const existingGlobalKeys = new Set(existingKeysRows.map((r) => r.issueKey.toUpperCase()));
  const batchKeys = new Set<string>();

  for (let i = 0; i < parsedIssues.length; i += 1) {
    const item = parsedIssues[i];
    const rowLabel = `Row ${i + 1}${item.issueKey ? ` (${item.issueKey})` : ''}`;
    if (!item.title || item.title.length < 2) {
      errors.push(`${rowLabel}: title must be at least 2 characters`);
    }
    if (!VALID_TYPES.has(item.issueType)) {
      errors.push(`${rowLabel}: invalid issueType '${item.issueType}'`);
    }
    if (!VALID_STATUSES.has(item.status)) {
      errors.push(`${rowLabel}: invalid status '${item.status}'`);
    }
    if (!VALID_PRIORITIES.has(item.priority)) {
      errors.push(`${rowLabel}: invalid priority '${item.priority}'`);
    }
    if (
      item.storyPoints !== null &&
      (!Number.isInteger(item.storyPoints) || item.storyPoints < 0 || item.storyPoints > 100)
    ) {
      errors.push(`${rowLabel}: storyPoints must be an integer between 0 and 100`);
    }
    if (item.issueKey) {
      if (existingGlobalKeys.has(item.issueKey)) {
        errors.push(`${rowLabel}: duplicate issueKey '${item.issueKey}' already exists`);
      }
      if (batchKeys.has(item.issueKey)) {
        errors.push(`${rowLabel}: duplicate issueKey '${item.issueKey}' inside import batch`);
      }
      batchKeys.add(item.issueKey);
    }
  }

  const existingLabels = db
    .prepare('SELECT id, name FROM labels WHERE project_id = ?')
    .all(projectId) as Array<{ id: number; name: string }>;
  const knownLabelNames = new Set(existingLabels.map((l) => l.name.toLowerCase()));
  const labelsToCreate: string[] = [];

  for (const lbl of parsedLabels) {
    if (lbl.name && !knownLabelNames.has(lbl.name.toLowerCase())) {
      knownLabelNames.add(lbl.name.toLowerCase());
      labelsToCreate.push(lbl.name);
    }
  }
  for (const item of parsedIssues) {
    for (const lblName of item.labels) {
      if (!knownLabelNames.has(lblName.toLowerCase())) {
        knownLabelNames.add(lblName.toLowerCase());
        labelsToCreate.push(lblName);
      }
    }
  }

  const dependenciesCount = parsedIssues.reduce((sum, item) => sum + item.blocks.length, 0);

  if (input.dryRun) {
    return {
      dryRun: true,
      valid: errors.length === 0,
      issuesToCreate: parsedIssues.length,
      labelsToCreate,
      dependenciesToCreate: dependenciesCount,
      errors,
      createdKeys: []
    };
  }

  if (errors.length > 0) {
    throw new HttpError(400, 'Import validation failed', { errors });
  }

  const createdKeys = withTransaction(db, () => {
    const labelColorMap = new Map<string, string>();
    for (const lbl of parsedLabels) {
      if (lbl.name) labelColorMap.set(lbl.name.toLowerCase(), lbl.color || '#64748B');
    }

    const labelIdMap = new Map<string, number>();
    for (const l of existingLabels) {
      labelIdMap.set(l.name.toLowerCase(), l.id);
    }

    const insertLabel = db.prepare('INSERT INTO labels (project_id, name, color) VALUES (?, ?, ?)');
    for (const name of labelsToCreate) {
      const color = labelColorMap.get(name.toLowerCase()) ?? '#64748B';
      const res = insertLabel.run(projectId, name, color);
      labelIdMap.set(name.toLowerCase(), Number(res.lastInsertRowid));
    }

    let nextSeq = project.nextSeq;
    const keyToId = new Map<string, number>();
    const existingProjectIssues = db
      .prepare('SELECT id, issue_key AS issueKey FROM issues WHERE project_id = ?')
      .all(projectId) as Array<{ id: number; issueKey: string }>;
    for (const ex of existingProjectIssues) {
      keyToId.set(ex.issueKey.toUpperCase(), ex.id);
    }

    const insertIssue = db.prepare(
      `INSERT INTO issues (
        project_id, issue_key, title, description, issue_type, status, priority,
        story_points, reporter_id, position_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertIssueLabel = db.prepare(
      'INSERT OR IGNORE INTO issue_labels (issue_id, label_id) VALUES (?, ?)'
    );
    const insertActivity = db.prepare(
      'INSERT INTO activity_logs (issue_id, actor_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)'
    );

    const created: string[] = [];
    const issueResolvedKeys: string[] = [];

    for (let i = 0; i < parsedIssues.length; i += 1) {
      const item = parsedIssues[i];
      let finalKey = item.issueKey;
      if (!finalKey) {
        finalKey = `${project.projectKey}-${nextSeq}`;
        nextSeq += 1;
      } else {
        const match = finalKey.match(new RegExp(`^${project.projectKey}-(\\d+)$`));
        if (match) {
          const num = Number(match[1]);
          if (num >= nextSeq) nextSeq = num + 1;
        }
      }

      const res = insertIssue.run(
        projectId,
        finalKey,
        item.title,
        item.description,
        item.issueType,
        item.status,
        item.priority,
        item.storyPoints,
        actorId,
        i
      );
      const issueId = Number(res.lastInsertRowid);
      keyToId.set(finalKey, issueId);
      issueResolvedKeys.push(finalKey);
      created.push(finalKey);

      for (const lblName of item.labels) {
        const lid = labelIdMap.get(lblName.toLowerCase());
        if (lid) insertIssueLabel.run(issueId, lid);
      }
      insertActivity.run(issueId, actorId, 'created', null, finalKey);
    }

    db.prepare('UPDATE projects SET next_issue_seq = ? WHERE id = ?').run(nextSeq, projectId);

    const updateParentStmt = db.prepare('UPDATE issues SET parent_issue_id = ? WHERE id = ?');
    const insertDepStmt = db.prepare(
      'INSERT OR IGNORE INTO issue_dependencies (blocker_issue_id, blocked_issue_id) VALUES (?, ?)'
    );

    for (let i = 0; i < parsedIssues.length; i += 1) {
      const item = parsedIssues[i];
      const selfId = keyToId.get(issueResolvedKeys[i])!;
      if (item.parentIssueKey) {
        const parentId = keyToId.get(item.parentIssueKey);
        if (!parentId || parentId === selfId) {
          throw new HttpError(400, `Cannot resolve parentIssueKey '${item.parentIssueKey}'`);
        }
        updateParentStmt.run(parentId, selfId);
      }
      for (const blockedKey of item.blocks) {
        const blockedId = keyToId.get(blockedKey);
        if (!blockedId || blockedId === selfId) {
          throw new HttpError(400, `Cannot resolve dependency key '${blockedKey}'`);
        }
        insertDepStmt.run(selfId, blockedId);
      }
    }

    return created;
  });

  return {
    dryRun: false,
    valid: true,
    issuesToCreate: createdKeys.length,
    labelsToCreate,
    dependenciesToCreate: dependenciesCount,
    errors: [],
    createdKeys
  };
}

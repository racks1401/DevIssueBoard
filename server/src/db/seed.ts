import { pathToFileURL } from 'node:url';
import { createDatabase, withTransaction, type DbClient } from './connection.js';
import { hashPassword } from '../middleware/auth.js';
import { addIssueComment, createIssue, updateIssueByKey } from '../services/issueService.js';
import { createSprint } from '../services/sprintService.js';

export function seedDatabase(db: DbClient): void {
  const existingUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  if (existingUsers.count > 0) {
    return;
  }

  const passwordHash = hashPassword('password123');

  const users = withTransaction(db, () => {
    const insertUser = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)');
    const aliceId = Number(insertUser.run('Alice Chen', 'alice@acme.dev', passwordHash).lastInsertRowid);
    const bobId = Number(insertUser.run('Bob Patel', 'bob@acme.dev', passwordHash).lastInsertRowid);
    const carolId = Number(insertUser.run('Carol Diaz', 'carol@acme.dev', passwordHash).lastInsertRowid);
    const daveId = Number(insertUser.run('Dave Kim', 'dave@acme.dev', passwordHash).lastInsertRowid);

    const insertProject = db.prepare(
      'INSERT INTO projects (project_key, name, description, created_by) VALUES (?, ?, ?, ?)'
    );
    const engId = Number(
      insertProject.run('ENG', 'Core Engineering', 'Primary backend API and board workflow', aliceId)
        .lastInsertRowid
    );
    const coreId = Number(
      insertProject.run('CORE', 'Platform Infra', 'Storage engine, CI, and developer tooling', bobId)
        .lastInsertRowid
    );

    const insertMember = db.prepare(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
    );
    insertMember.run(engId, aliceId, 'admin');
    insertMember.run(engId, bobId, 'member');
    insertMember.run(engId, carolId, 'member');
    insertMember.run(engId, daveId, 'viewer');

    insertMember.run(coreId, bobId, 'admin');
    insertMember.run(coreId, aliceId, 'member');
    insertMember.run(coreId, daveId, 'member');

    const insertLabel = db.prepare('INSERT INTO labels (project_id, name, color) VALUES (?, ?, ?)');
    const engBackend = Number(insertLabel.run(engId, 'backend', '#2563EB').lastInsertRowid);
    const engFrontend = Number(insertLabel.run(engId, 'frontend', '#7C3AED').lastInsertRowid);
    const engSecurity = Number(insertLabel.run(engId, 'security', '#DC2626').lastInsertRowid);
    const corePerf = Number(insertLabel.run(coreId, 'performance', '#D97706').lastInsertRowid);

    return {
      aliceId,
      bobId,
      carolId,
      daveId,
      engId,
      coreId,
      engBackend,
      engFrontend,
      engSecurity,
      corePerf
    };
  });

  const engSprint1 = createSprint(db, users.engId, {
    name: 'Sprint 14',
    goal: 'Ship JWT auth, issue audit logs, and board filters',
    startDate: '2026-11-23',
    endDate: '2026-12-06',
    status: 'active'
  });

  const engSprint2 = createSprint(db, users.engId, {
    name: 'Sprint 15',
    goal: 'Workflow governance and sprint analytics',
    startDate: '2026-12-07',
    endDate: '2026-12-20',
    status: 'planned'
  });

  const coreSprint1 = createSprint(db, users.coreId, {
    name: 'Infra Q4-S1',
    goal: 'SQLite WAL tuning and zero-downtime migrations',
    startDate: '2026-11-25',
    endDate: '2026-12-09',
    status: 'active'
  });

  const engIssuesData = [
    {
      title: 'Implement scrypt password hashing',
      issueType: 'feature' as const,
      status: 'done' as const,
      priority: 'high' as const,
      storyPoints: 5,
      sprintId: engSprint1.id,
      assigneeId: users.aliceId,
      labelIds: [users.engBackend, users.engSecurity]
    },
    {
      title: 'Add project membership 403 guardrails',
      issueType: 'feature' as const,
      status: 'done' as const,
      priority: 'urgent' as const,
      storyPoints: 3,
      sprintId: engSprint1.id,
      assigneeId: users.bobId,
      labelIds: [users.engBackend, users.engSecurity]
    },
    {
      title: 'Build 5-column Kanban board layout',
      issueType: 'feature' as const,
      status: 'in_review' as const,
      priority: 'high' as const,
      storyPoints: 8,
      sprintId: engSprint1.id,
      assigneeId: users.carolId,
      labelIds: [users.engFrontend]
    },
    {
      title: 'Fix auth timeout on token refresh',
      issueType: 'bug' as const,
      status: 'in_progress' as const,
      priority: 'urgent' as const,
      storyPoints: 5,
      sprintId: engSprint1.id,
      assigneeId: users.aliceId,
      labelIds: [users.engBackend, users.engSecurity]
    },
    {
      title: 'Add multi-filter query bar',
      issueType: 'task' as const,
      status: 'in_progress' as const,
      priority: 'medium' as const,
      storyPoints: 3,
      sprintId: engSprint1.id,
      assigneeId: users.carolId,
      labelIds: [users.engFrontend]
    },
    {
      title: 'Write issue detail modal with activity feed',
      issueType: 'feature' as const,
      status: 'todo' as const,
      priority: 'high' as const,
      storyPoints: 5,
      sprintId: engSprint1.id,
      assigneeId: users.bobId,
      labelIds: [users.engFrontend]
    },
    {
      title: 'Validate sprint date ordering on create',
      issueType: 'bug' as const,
      status: 'todo' as const,
      priority: 'medium' as const,
      storyPoints: 2,
      sprintId: engSprint1.id,
      assigneeId: users.bobId,
      labelIds: [users.engBackend]
    },
    {
      title: 'Prevent duplicate project labels',
      issueType: 'task' as const,
      status: 'todo' as const,
      priority: 'low' as const,
      storyPoints: 1,
      sprintId: engSprint1.id,
      assigneeId: users.aliceId,
      labelIds: [users.engBackend]
    },
    {
      title: 'Support dependency blocker graph',
      issueType: 'feature' as const,
      status: 'backlog' as const,
      priority: 'high' as const,
      storyPoints: 8,
      sprintId: engSprint2.id,
      assigneeId: users.aliceId,
      labelIds: [users.engBackend]
    },
    {
      title: 'Enforce column WIP caps on board moves',
      issueType: 'feature' as const,
      status: 'backlog' as const,
      priority: 'medium' as const,
      storyPoints: 5,
      sprintId: engSprint2.id,
      assigneeId: users.bobId,
      labelIds: [users.engBackend, users.engFrontend]
    },
    {
      title: 'Implement sprint burndown analytics panel',
      issueType: 'feature' as const,
      status: 'backlog' as const,
      priority: 'medium' as const,
      storyPoints: 5,
      sprintId: null,
      assigneeId: users.carolId,
      labelIds: [users.engFrontend]
    },
    {
      title: 'Audit SQLite foreign key cascade behavior',
      issueType: 'task' as const,
      status: 'backlog' as const,
      priority: 'low' as const,
      storyPoints: 2,
      sprintId: null,
      assigneeId: null,
      labelIds: [users.engBackend]
    },
    {
      title: 'Normalize 400 Zod validation payloads',
      issueType: 'bug' as const,
      status: 'backlog' as const,
      priority: 'medium' as const,
      storyPoints: 2,
      sprintId: null,
      assigneeId: users.bobId,
      labelIds: [users.engBackend]
    },
    {
      title: 'Keyboard navigation in issue modal',
      issueType: 'task' as const,
      status: 'backlog' as const,
      priority: 'low' as const,
      storyPoints: 3,
      sprintId: null,
      assigneeId: null,
      labelIds: [users.engFrontend]
    }
  ];

  const createdEngKeys: string[] = [];
  for (const item of engIssuesData) {
    const created = createIssue(db, users.engId, users.aliceId, item);
    createdEngKeys.push(created.issueKey);
  }

  updateIssueByKey(db, users.engId, createdEngKeys[3], users.aliceId, {
    priority: 'urgent',
    storyPoints: 5
  });
  addIssueComment(
    db,
    users.engId,
    createdEngKeys[3],
    users.bobId,
    'Reproduced timeout when bearer token expires mid-request.'
  );
  addIssueComment(
    db,
    users.engId,
    createdEngKeys[2],
    users.aliceId,
    'Columns scroll cleanly at 1280px and 390px viewports.'
  );

  const coreIssuesData = [
    {
      title: 'Enable WAL mode and busy_timeout pragma',
      issueType: 'task' as const,
      status: 'done' as const,
      priority: 'high' as const,
      storyPoints: 3,
      sprintId: coreSprint1.id,
      assigneeId: users.bobId,
      labelIds: [users.corePerf]
    },
    {
      title: 'Add composite indexes for issue filtering',
      issueType: 'feature' as const,
      status: 'in_progress' as const,
      priority: 'high' as const,
      storyPoints: 5,
      sprintId: coreSprint1.id,
      assigneeId: users.aliceId,
      labelIds: [users.corePerf]
    },
    {
      title: 'Fix Windows path resolution for SQL migrations',
      issueType: 'bug' as const,
      status: 'in_review' as const,
      priority: 'urgent' as const,
      storyPoints: 3,
      sprintId: coreSprint1.id,
      assigneeId: users.daveId,
      labelIds: []
    },
    {
      title: 'Document offline zip packaging script',
      issueType: 'task' as const,
      status: 'todo' as const,
      priority: 'low' as const,
      storyPoints: 1,
      sprintId: coreSprint1.id,
      assigneeId: users.bobId,
      labelIds: []
    },
    {
      title: 'Prepare PostgreSQL 16 adapter interface',
      issueType: 'feature' as const,
      status: 'backlog' as const,
      priority: 'medium' as const,
      storyPoints: 8,
      sprintId: null,
      assigneeId: null,
      labelIds: [users.corePerf]
    },
    {
      title: 'Benchmark 1,000-issue query latency',
      issueType: 'task' as const,
      status: 'backlog' as const,
      priority: 'low' as const,
      storyPoints: 2,
      sprintId: null,
      assigneeId: users.aliceId,
      labelIds: [users.corePerf]
    }
  ];

  for (const item of coreIssuesData) {
    createIssue(db, users.coreId, users.bobId, item);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const db = createDatabase(process.env.DB_PATH);
  seedDatabase(db);
  console.log('Seed completed cleanly.');
  db.close();
}

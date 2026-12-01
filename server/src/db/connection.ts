import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type DbClient = DatabaseSync;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveMigrationFile(filename: string): string {
  const localPath = path.join(__dirname, filename);
  if (fs.existsSync(localPath)) {
    return localPath;
  }
  const sourcePath = path.resolve(process.cwd(), 'server', 'src', 'db', filename);
  if (fs.existsSync(sourcePath)) {
    return sourcePath;
  }
  throw new Error(`Migration file not found: ${filename}`);
}

function upgradeLegacyV1IssuesTableIfNeeded(db: DbClient): void {
  const cols = db.prepare('PRAGMA table_info(issues)').all() as Array<{ name: string }>;
  const hasParentColumn = cols.some((c) => c.name === 'parent_issue_id');
  if (cols.length === 0 || hasParentColumn) {
    return;
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE issues_v2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      issue_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      issue_type TEXT NOT NULL DEFAULT 'task' CHECK (issue_type IN ('bug', 'feature', 'task', 'epic')),
      status TEXT NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done')),
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
      story_points INTEGER,
      sprint_id INTEGER REFERENCES sprints(id) ON DELETE SET NULL,
      assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reporter_id INTEGER NOT NULL REFERENCES users(id),
      parent_issue_id INTEGER REFERENCES issues_v2(id) ON DELETE SET NULL,
      position_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO issues_v2 (
      id, project_id, issue_key, title, description, issue_type, status, priority,
      story_points, sprint_id, assignee_id, reporter_id, parent_issue_id, position_order, created_at, updated_at
    )
    SELECT
      id, project_id, issue_key, title, description, issue_type, status, priority,
      story_points, sprint_id, assignee_id, reporter_id, NULL, position_order, created_at, updated_at
    FROM issues;
    DROP TABLE issues;
    ALTER TABLE issues_v2 RENAME TO issues;
    COMMIT;
  `);
  db.exec('PRAGMA foreign_keys = ON;');
}

export function runMigrations(db: DbClient): void {
  db.exec('PRAGMA foreign_keys = ON;');
  const sql = fs.readFileSync(resolveMigrationFile('migrations.sql'), 'utf8');
  // Check if an existing V1 issues table needs upgrading before creating parent index
  const existingIssues = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'issues'")
    .get();
  if (existingIssues) {
    upgradeLegacyV1IssuesTableIfNeeded(db);
  }
  db.exec(sql);
}

export function createDatabase(dbPath?: string): DbClient {
  const targetPath = dbPath ?? process.env.DB_PATH ?? path.resolve(process.cwd(), 'devissueboard.db');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  runMigrations(db);
  return db;
}

export function withTransaction<T>(db: DbClient, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure if connection is already outside transaction
    }
    throw err;
  }
}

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

export function runMigrations(db: DbClient): void {
  db.exec('PRAGMA foreign_keys = ON;');
  const sql = fs.readFileSync(resolveMigrationFile('migrations.sql'), 'utf8');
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

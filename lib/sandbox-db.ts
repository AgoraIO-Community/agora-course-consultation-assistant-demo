import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCENARIO_DB_FILENAME = '04-basketball-trial-sales.sqlite';
const dbCache = new Map<string, DatabaseSync>();

/** Resolve the SQLite path dynamically so tests can swap SCENARIO_DB_PATH cleanly. */
export function resolveScenarioDbPath(): string {
  const configured = process.env.SCENARIO_DB_PATH?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), '.scenario-data', SCENARIO_DB_FILENAME);
}

/** Return a cached DatabaseSync connection for the active SCENARIO_DB_PATH. */
export function getSandboxDb(): DatabaseSync {
  const dbPath = resolveScenarioDbPath();
  const existing = dbCache.get(dbPath);
  if (existing) {
    return existing;
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  dbCache.set(dbPath, db);
  return db;
}

/** Execute work inside a BEGIN IMMEDIATE transaction with automatic rollback on error. */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if the transaction was already aborted.
    }
    throw error;
  }
}

/** Close a cached SQLite connection (used during isolated test cleanup). */
export function closeSandboxDb(targetPath?: string): void {
  if (targetPath) {
    const resolved = path.resolve(targetPath);
    const db = dbCache.get(resolved);
    if (db) {
      db.close();
      dbCache.delete(resolved);
    }
    return;
  }

  for (const [key, db] of dbCache.entries()) {
    db.close();
    dbCache.delete(key);
  }
}

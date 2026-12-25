import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;
export const now = () => new Date().toISOString();

export function openDb(path: string, migrationsDir: string): DB {
  const db = new DatabaseSync(path);
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;');
  db.exec('create table if not exists migrations (name text primary key, applied_at text not null)');
  const applied = new Set(db.prepare('select name from migrations').all().map((r) => r.name as string));
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    if (applied.has(file)) continue;
    db.exec('begin');
    try {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
      db.prepare('insert into migrations values (?, ?)').run(file, now());
      db.exec('commit');
    } catch (e) {
      db.exec('rollback');
      throw e;
    }
  }
  return db;
}

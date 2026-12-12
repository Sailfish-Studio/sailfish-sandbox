import path from 'node:path';
import Database from 'better-sqlite3';

/** A takedown notice for a project. */
export interface Takedown {
  project_id: string;
  /** Link to the public record of the notice, if there is one. */
  url: string | null;
  /** Unix time in milliseconds. */
  added_at: number;
}

// not the original database so
const dbFolder = process.env.CACHE_DIRECTORY || path.join(import.meta.dirname, '..');
const dbPath = path.join(dbFolder, 'takedowns.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS takedowns (
  project_id TEXT PRIMARY KEY NOT NULL,
  url TEXT,
  added_at INTEGER NOT NULL
) WITHOUT ROWID;
`);

const getStatement = db.prepare<[string], Takedown>(`SELECT project_id, url, added_at FROM takedowns WHERE project_id=?;`);
const listStatement = db.prepare<[], Takedown>(`SELECT project_id, url, added_at FROM takedowns ORDER BY added_at, project_id;`);
const addStatement = db.prepare<[string, string | null, number]>(`
INSERT INTO takedowns (project_id, url, added_at) VALUES (?, ?, ?)
ON CONFLICT (project_id) DO UPDATE SET url=excluded.url;
`);
const removeStatement = db.prepare<[string]>(`DELETE FROM takedowns WHERE project_id=?;`);

export const get = (projectId: string): Takedown | undefined => getStatement.get(projectId);

export const list = (): Takedown[] => listStatement.all();

/** Adds a takedown, or updates the URL if the project is already taken down. */
export const add = (projectId: string, url: string | null): void => {
  addStatement.run(projectId, url, Date.now());
};

/** @returns true if a takedown was removed */
export const remove = (projectId: string): boolean => removeStatement.run(projectId).changes > 0;

export {dbPath};

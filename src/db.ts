import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * SQLite via Node's built-in driver (Node >= 22.5): no native module
 * to compile and no database server to install, so the project runs
 * out of the box. The schema is plain relational SQL and would move
 * to PostgreSQL unchanged apart from the driver.
 *
 * Tables:
 *  - students        one row per student, created on their first note
 *  - student_updates every note ever sent, with what was extracted
 *  - profile_items   the current profile, one row per item; removed
 *                    items are kept with status='removed', not deleted
 *  - profile_changes the "what changed recently" log: which note
 *                    added / removed / re-added which item
 */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id TEXT NOT NULL REFERENCES students(id),
      note TEXT NOT NULL,
      normalized_note TEXT NOT NULL,
      extracted_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_updates_student
      ON student_updates(student_id, id DESC);

    CREATE TABLE IF NOT EXISTS profile_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id TEXT NOT NULL REFERENCES students(id),
      category TEXT NOT NULL CHECK (category IN ('skill', 'interest', 'experience', 'goal')),
      value TEXT NOT NULL,
      normalized_value TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      source_update_id INTEGER NOT NULL REFERENCES student_updates(id),
      UNIQUE (student_id, category, normalized_value)
    );
    CREATE INDEX IF NOT EXISTS idx_items_student
      ON profile_items(student_id, category, status);

    CREATE TABLE IF NOT EXISTS profile_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id TEXT NOT NULL REFERENCES students(id),
      update_id INTEGER NOT NULL REFERENCES student_updates(id),
      category TEXT NOT NULL CHECK (category IN ('skill', 'interest', 'experience', 'goal')),
      value TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('added', 'removed', 're_added')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_changes_student
      ON profile_changes(student_id, id DESC);
  `);
  return db;
}

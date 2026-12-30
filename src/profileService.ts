import type { DatabaseSync } from "node:sqlite";
import type { Extraction } from "./extractor.js";

export type Category = "skill" | "interest" | "experience" | "goal";

export interface Profile {
  skills: string[];
  interests: string[];
  experiences: string[];
  goals: string[];
}

export interface Change {
  action: "added" | "removed" | "re_added";
  category: Category;
  value: string;
}

export interface ApplyResult {
  updateId: number;
  duplicate: boolean;
  added: Change[];
  removed: Change[];
  alreadyPresent: { category: Category; value: string }[];
  profile: Profile;
}

const CATEGORIES: { category: Category; add: keyof Extraction; remove: keyof Extraction }[] = [
  { category: "skill", add: "skills", remove: "removedSkills" },
  { category: "interest", add: "interests", remove: "removedInterests" },
  { category: "experience", add: "experiences", remove: "removedExperiences" },
  { category: "goal", add: "goals", remove: "removedGoals" },
];

export function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

interface ItemRow {
  id: number;
  value: string;
  normalized_value: string;
  status: "active" | "removed";
}

export function getProfile(db: DatabaseSync, studentId: string): Profile | null {
  const student = db
    .prepare("SELECT id FROM students WHERE id = ?")
    .get(studentId) as { id: string } | undefined;
  if (!student) return null;

  const rows = db
    .prepare(
      `SELECT category, value FROM profile_items
       WHERE student_id = ? AND status = 'active'
       ORDER BY category, first_seen_at, id`,
    )
    .all(studentId) as unknown as { category: Category; value: string }[];

  const profile: Profile = { skills: [], interests: [], experiences: [], goals: [] };
  for (const row of rows) {
    if (row.category === "skill") profile.skills.push(row.value);
    else if (row.category === "interest") profile.interests.push(row.value);
    else if (row.category === "experience") profile.experiences.push(row.value);
    else profile.goals.push(row.value);
  }
  return profile;
}

export function getRecentChanges(db: DatabaseSync, studentId: string, limit = 20) {
  const rows = db
    .prepare(
      `SELECT c.action, c.category, c.value, c.created_at, u.note AS source_note
       FROM profile_changes c
       JOIN student_updates u ON u.id = c.update_id
       WHERE c.student_id = ?
       ORDER BY c.id DESC
       LIMIT ?`,
    )
    .all(studentId, limit) as unknown as {
    action: Change["action"];
    category: Category;
    value: string;
    created_at: string;
    source_note: string;
  }[];

  return rows.map((row) => ({
    action: row.action,
    category: row.category,
    value: row.value,
    sourceNote: row.source_note,
    createdAt: row.created_at,
  }));
}

/**
 * Apply one extracted note to a student's profile, in a single
 * transaction: either the note, its profile items and its change-log
 * entries are all saved, or none of them are.
 *
 * Rules:
 *  - A student is created by their first note (there is deliberately
 *    no separate "create student" endpoint in this assessment).
 *  - Sending the exact same note twice in a row is treated as an
 *    accidental double-submit: nothing new is saved.
 *  - An item that is already active is never duplicated; it is
 *    reported back under `alreadyPresent`.
 *  - Removals ("I dropped biology club") flip the item to
 *    status='removed' instead of deleting it, so history survives
 *    and re-adding it later is recorded as `re_added`.
 *  - A removal matches an existing item exactly, or by containment,
 *    so "no longer want a frontend internship" can remove the goal
 *    "Frontend internship" even if the wording is not identical.
 */
export function applyUpdate(
  db: DatabaseSync,
  studentId: string,
  note: string,
  extraction: Extraction,
): ApplyResult {
  const now = new Date().toISOString();
  const normalizedNote = normalize(note);

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO students (id, created_at, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    ).run(studentId, now, now);

    const last = db
      .prepare(
        `SELECT id, normalized_note FROM student_updates
         WHERE student_id = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(studentId) as { id: number; normalized_note: string } | undefined;

    if (last && last.normalized_note === normalizedNote) {
      db.exec("COMMIT");
      return {
        updateId: last.id,
        duplicate: true,
        added: [],
        removed: [],
        alreadyPresent: [],
        profile: getProfile(db, studentId) as Profile,
      };
    }

    const inserted = db
      .prepare(
        `INSERT INTO student_updates (student_id, note, normalized_note, extracted_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(studentId, note, normalizedNote, JSON.stringify(extraction), now);
    const updateId = Number(inserted.lastInsertRowid);

    const added: Change[] = [];
    const removed: Change[] = [];
    const alreadyPresent: { category: Category; value: string }[] = [];

    const findItem = db.prepare(
      `SELECT id, value, normalized_value, status FROM profile_items
       WHERE student_id = ? AND category = ? AND normalized_value = ?`,
    );
    const listActive = db.prepare(
      `SELECT id, value, normalized_value, status FROM profile_items
       WHERE student_id = ? AND category = ? AND status = 'active'`,
    );
    const logChange = db.prepare(
      `INSERT INTO profile_changes (student_id, update_id, category, value, action, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    for (const { category, add, remove } of CATEGORIES) {
      // Removals first, so "dropped X, now doing Y" in one note is clean.
      for (const value of extraction[remove] as string[]) {
        const target = normalize(value);
        const active = listActive.all(studentId, category) as unknown as ItemRow[];
        const match =
          active.find((item) => item.normalized_value === target) ??
          active.find(
            (item) =>
              item.normalized_value.includes(target) ||
              target.includes(item.normalized_value),
          );
        if (match) {
          db.prepare(
            `UPDATE profile_items SET status = 'removed', last_seen_at = ?, source_update_id = ?
             WHERE id = ?`,
          ).run(now, updateId, match.id);
          logChange.run(studentId, updateId, category, match.value, "removed", now);
          removed.push({ action: "removed", category, value: match.value });
        }
        // No match: the student removed something we never recorded.
        // That is not an error; there is simply nothing to change.
      }

      for (const value of extraction[add] as string[]) {
        const existing = findItem.get(
          studentId,
          category,
          normalize(value),
        ) as ItemRow | undefined;

        if (!existing) {
          db.prepare(
            `INSERT INTO profile_items
               (student_id, category, value, normalized_value, status, first_seen_at, last_seen_at, source_update_id)
             VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
          ).run(studentId, category, value, normalize(value), now, now, updateId);
          logChange.run(studentId, updateId, category, value, "added", now);
          added.push({ action: "added", category, value });
        } else if (existing.status === "removed") {
          db.prepare(
            `UPDATE profile_items SET status = 'active', last_seen_at = ?, source_update_id = ?
             WHERE id = ?`,
          ).run(now, updateId, existing.id);
          logChange.run(studentId, updateId, category, existing.value, "re_added", now);
          added.push({ action: "re_added", category, value: existing.value });
        } else {
          db.prepare("UPDATE profile_items SET last_seen_at = ? WHERE id = ?").run(
            now,
            existing.id,
          );
          alreadyPresent.push({ category, value: existing.value });
        }
      }
    }

    db.prepare("UPDATE students SET updated_at = ? WHERE id = ?").run(now, studentId);
    db.exec("COMMIT");

    return {
      updateId,
      duplicate: false,
      added,
      removed,
      alreadyPresent,
      profile: getProfile(db, studentId) as Profile,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

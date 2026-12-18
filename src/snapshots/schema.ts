import type { DatabaseSync } from "node:sqlite";

const schemaV1 = `CREATE TABLE employee_profile_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  rita_user_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  employee_id TEXT,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  last_synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT`;

// This file belongs exclusively to the example. Never adopt an existing unrelated schema.
export function initializeSchema(db: DatabaseSync) {
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  const objects = db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL").all();
  if (version === 0 && objects.length === 0) {
    db.exec(schemaV1);
    db.exec("PRAGMA user_version = 1");
    return;
  }
  if (version !== 1 || objects.length !== 1 || objects[0]?.sql !== schemaV1)
    throw new Error("Incompatible snapshot schema.");
}

import { DatabaseSync } from "node:sqlite";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { projectRoot } from "../environment.js";
import { initializeSchema } from "./schema.js";

export function immediateTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function checkPrivateDirectory(directory: string) {
  for (const folder of ["src/public", "dist/public", "public"]) {
    const root = resolve(projectRoot, folder);
    const path = relative(existsSync(root) ? realpathSync(root) : root, directory);
    if (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep))
      throw new Error("Snapshot database must be outside public assets.");
  }
}

export function openSnapshotDatabase(filename: string): DatabaseSync {
  const directory = dirname(filename);
  checkPrivateDirectory(directory);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkPrivateDirectory(realpathSync(directory));
  const file = lstatSync(filename, { throwIfNoEntry: false });
  if (file && (!file.isFile() || file.nlink !== 1)) throw new Error("Invalid snapshot file.");

  // A custom parent may already exist with broader permissions.
  if (!file) closeSync(openSync(filename, "wx", 0o600));
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout = 3000");
    immediateTransaction(db, () => initializeSchema(db));
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

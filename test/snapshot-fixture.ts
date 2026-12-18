import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { openSnapshotDatabase } from "../src/snapshots/database.js";
import { EmployeeProfileRepository } from "../src/snapshots/employee-profile.repository.js";
import { EmployeeProfileService } from "../src/snapshots/employee-profile.service.js";

export function snapshotFixture(t: TestContext, now = Date.now) {
  const root = mkdtempSync(join(tmpdir(), "rita-snapshots-"));
  const filename = join(root, "private", "test.sqlite");
  const db = openSnapshotDatabase(filename);
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const snapshots = new EmployeeProfileService(new EmployeeProfileRepository(db), now);
  const rows = () => db.prepare("SELECT * FROM employee_profile_snapshots ORDER BY rita_user_id").all();
  return { filename, db, snapshots, rows };
}

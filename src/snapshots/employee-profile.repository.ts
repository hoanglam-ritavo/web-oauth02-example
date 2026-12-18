import type { DatabaseSync } from "node:sqlite";
import { immediateTransaction } from "./database.js";
import type { SnapshotResult, VerifiedEmployee } from "./types.js";

export class EmployeeProfileRepository {
  private readonly lookup;
  private readonly byId;
  private readonly insert;
  private readonly update;
  private readonly touch;

  constructor(private readonly db: DatabaseSync) {
    this.byId = db.prepare("SELECT name, email, employee_id, active FROM employee_profile_snapshots WHERE id = ?");
    this.lookup = db.prepare(`SELECT id, name, email, employee_id, active
      FROM employee_profile_snapshots WHERE rita_user_id = ?`);
    this.insert = db.prepare(`INSERT INTO employee_profile_snapshots
      (id, rita_user_id, name, email, employee_id, active, created_at, updated_at, last_synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    this.update = db.prepare(`UPDATE employee_profile_snapshots
      SET name = ?, email = ?, employee_id = ?, active = ?, updated_at = ?, last_synced_at = ?
      WHERE id = ?`);
    this.touch = db.prepare("UPDATE employee_profile_snapshots SET last_synced_at = ? WHERE id = ?");
  }

  transaction(sync: () => SnapshotResult): SnapshotResult {
    return immediateTransaction(this.db, sync);
  }

  findById(id: string) {
    return this.byId.get(id);
  }

  find(ritaUserId: string) {
    return this.lookup.get(ritaUserId);
  }

  create(id: string, profile: VerifiedEmployee, at: string) {
    this.insert.run(id, profile.sub, profile.name, profile.email, profile.employee_id,
      Number(profile.active), at, at, at);
  }

  replaceProfile(id: string, profile: VerifiedEmployee, at: string) {
    this.update.run(profile.name, profile.email, profile.employee_id, Number(profile.active), at, at, id);
  }

  markSynced(id: string, at: string) {
    this.touch.run(at, id);
  }
}

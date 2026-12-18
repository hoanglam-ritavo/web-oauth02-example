import { randomUUID } from "node:crypto";
import { validSubject } from "../auth/profile.js";
import type { EmployeeProfileRepository } from "./employee-profile.repository.js";
import type { EmployeeSnapshots, SnapshotProfile, SnapshotResult, VerifiedEmployee } from "./types.js";

export class EmployeeProfileService implements EmployeeSnapshots {
  constructor(
    private readonly repository: EmployeeProfileRepository,
    private readonly now: () => number = Date.now,
  ) {}

  findById(id: string): SnapshotProfile | undefined {
    const row = this.repository.findById(id);
    if (!row || typeof row.name !== "string" || typeof row.email !== "string" ||
        (row.employee_id !== null && typeof row.employee_id !== "string")) return;
    return { name: row.name, email: row.email, employee_id: row.employee_id, active: row.active === 1 };
  }

  syncVerifiedEmployee(profile: VerifiedEmployee): SnapshotResult {
    if (!validSubject(profile.sub) || profile.active !== true || !profile.name.trim() ||
        !profile.email.trim() || (profile.employee_id !== null && typeof profile.employee_id !== "string"))
      throw new Error("Invalid employee snapshot.");

    // Keep network calls and refresh-token cleanup outside this synchronous write transaction.
    return this.repository.transaction(() => {
      const at = new Date(this.now()).toISOString();
      const prior = this.repository.find(profile.sub);
      if (!prior) {
        const snapshotId = randomUUID();
        this.repository.create(snapshotId, profile, at);
        return { snapshotId, status: "created" };
      }
      const snapshotId = prior.id;
      if (typeof snapshotId !== "string") throw new Error("Invalid snapshot key.");
      if (prior.name === profile.name && prior.email === profile.email &&
          prior.employee_id === profile.employee_id && prior.active === Number(profile.active)) {
        this.repository.markSynced(snapshotId, at);
        return { snapshotId, status: "unchanged" };
      }
      this.repository.replaceProfile(snapshotId, profile, at);
      return { snapshotId, status: "updated" };
    });
  }
}

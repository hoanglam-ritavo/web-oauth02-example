import type { Profile } from "../auth/profile.js";

export type VerifiedEmployee = Pick<Profile, "sub" | "name" | "email" | "employee_id" | "active">;

export interface SnapshotResult {
  status: "created" | "updated" | "unchanged";
  snapshotId: string;
}

export type SnapshotProfile = Pick<VerifiedEmployee, "name" | "email" | "employee_id" | "active">;
export interface EmployeeSnapshots {
  findById(id: string): SnapshotProfile | undefined;
  syncVerifiedEmployee(employee: VerifiedEmployee): SnapshotResult;
}

import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { projectRoot } from "../src/environment.js";
import { readConfig } from "../src/config.js";
import { openSnapshotDatabase } from "../src/snapshots/database.js";
import { EmployeeProfileRepository } from "../src/snapshots/employee-profile.repository.js";
import { EmployeeProfileService } from "../src/snapshots/employee-profile.service.js";
import { snapshotFixture } from "./snapshot-fixture.js";
import { readWebConfig } from "./web-config.js";

const profile = {
  sub: "12345678-1234-4123-8123-123456789012", name: "Demo O'Neil", email: "demo@example.test",
  employee_id: "00042", active: true,
};

test("only eligible HTTPS web/both startup resolves a persistent file from project root", t => {
  const { filename } = snapshotFixture(t);
  const env = {
    NODE_ENV: "development", RITA_CLIENT_ID: "web", RITA_CLIENT_SECRET: "fictional",
    APP_BASE_URL: "https://app.example.test", RITA_MOBILE_CLIENT_ID: "native",
  };
  assert.equal(readWebConfig(env).snapshotDbPath, join(projectRoot, "data", "webview-snapshots.sqlite"));
  assert.equal(readWebConfig({ ...env, EXAMPLE_MODE: "both", WEBVIEW_SNAPSHOT_DB_PATH: filename }).snapshotDbPath, filename);
  assert.equal(readWebConfig({ ...env, WEBVIEW_SNAPSHOT_DB_PATH: "private/example.db" }).snapshotDbPath,
    join(projectRoot, "private", "example.db"));
  assert.throws(() => readWebConfig({ ...env, WEBVIEW_SNAPSHOT_DB_PATH: ":memory:" }));
  assert.equal(readWebConfig({ ...env, APP_BASE_URL: "http://localhost:3003", WEBVIEW_SNAPSHOT_DB_PATH: "" }).snapshotDbPath, undefined);
  assert.equal(readWebConfig({ ...env, APP_BASE_URL: "https://app.example.test:8443" }).snapshotDbPath, undefined);
  assert.ok(!("snapshotDbPath" in readConfig({ ...env, EXAMPLE_MODE: "mobile" })));
  for (const folder of ["src/public", "dist/public", "public"])
    assert.throws(() => openSnapshotDatabase(join(projectRoot, folder, "blocked.db")), /outside public/);
});

test("one persistent row per subject, stable internal UUID, timestamps and nullable employee code", t => {
  let time = Date.UTC(2026, 0, 1);
  const { db, rows, snapshots, filename } = snapshotFixture(t, () => time);
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 1);
  assert.equal(db.prepare("PRAGMA busy_timeout").get()?.timeout, 3000);
  const created = snapshots.syncVerifiedEmployee(profile);
  assert.equal(created.status, "created");
  assert.match(created.snapshotId, /^[a-f0-9-]{36}$/);
  assert.notEqual(created.snapshotId, profile.sub);
  const start = new Date(time).toISOString();
  const first = rows()[0]!;
  assert.deepEqual({ ...first }, {
    id: created.snapshotId, rita_user_id: profile.sub, name: profile.name, email: profile.email,
    employee_id: "00042", active: 1, created_at: start, updated_at: start, last_synced_at: start,
  });
  time += 1000;
  assert.deepEqual(snapshots.syncVerifiedEmployee(profile), { ...created, status: "unchanged" });
  assert.deepEqual({ ...rows()[0] }, { ...first, last_synced_at: new Date(time).toISOString() });

  time += 1000;
  const change = { name: "Changed", email: "other@example.test", employee_id: null };
  assert.deepEqual(snapshots.syncVerifiedEmployee({ ...profile, ...change }), { ...created, status: "updated" });
  const changedAt = new Date(time).toISOString();
  assert.deepEqual({ ...rows()[0] }, { ...first, ...change, updated_at: changedAt, last_synced_at: changedAt });
  const other = snapshots.syncVerifiedEmployee({ ...profile, ...change, sub: "22345678-1234-4123-8123-123456789012" });
  assert.notEqual(other.snapshotId, created.snapshotId);
  assert.equal(rows().length, 2);
  db.close();
  const reopened = openSnapshotDatabase(filename);
  try {
    const service = new EmployeeProfileService(new EmployeeProfileRepository(reopened));
    assert.deepEqual(service.syncVerifiedEmployee({ ...profile, ...change }), { ...created, status: "unchanged" });
    assert.equal(reopened.prepare("SELECT count(*) AS n FROM employee_profile_snapshots").get()?.n, 2);
  } finally { reopened.close(); }
});

test("invalid employee data never replaces a snapshot and a late SQL failure rolls back", t => {
  const { rows, snapshots, db } = snapshotFixture(t);
  snapshots.syncVerifiedEmployee(profile);
  const before = rows();
  for (const invalid of [{ active: false }, { name: " " }, { sub: "invalid" }, { email: "" }])
    assert.throws(() => snapshots.syncVerifiedEmployee({ ...profile, ...invalid }));
  db.exec(`CREATE TEMP TRIGGER fail_sync AFTER UPDATE ON employee_profile_snapshots
    BEGIN SELECT RAISE(FAIL, 'forced failure'); END`);
  assert.throws(() => snapshots.syncVerifiedEmployee({ ...profile, name: "Should roll back" }), /forced failure/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(rows(), before);
});

test("a busy database fails without partial writes and recovers when the other writer releases", t => {
  const { db, rows, snapshots, filename } = snapshotFixture(t);
  const other = openSnapshotDatabase(filename);
  try {
    const writer = new EmployeeProfileService(new EmployeeProfileRepository(other));
    const created = writer.syncVerifiedEmployee(profile);
    db.exec("PRAGMA busy_timeout = 20");
    other.exec("BEGIN IMMEDIATE");
    assert.throws(() => snapshots.syncVerifiedEmployee({ ...profile, employee_id: "999" }), /locked|busy/i);
    other.exec("ROLLBACK");
    assert.equal(rows()[0]!.employee_id, "00042");
    assert.deepEqual(snapshots.syncVerifiedEmployee(profile), { ...created, status: "unchanged" });
    assert.equal(rows().length, 1);
  } finally { other.close(); }
});

for (const version of [0, 1, 2]) test("refuses incompatible schema v" + version + " without overwriting data", t => {
  const { db, filename } = snapshotFixture(t);
  db.exec("CREATE TABLE unrelated (value TEXT); INSERT INTO unrelated VALUES ('keep'); PRAGMA user_version = " + version);
  db.close();
  assert.throws(() => openSnapshotDatabase(filename), /Incompatible snapshot schema/);
  const check = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(check.prepare("SELECT value FROM unrelated").get()?.value, "keep");
    assert.equal(check.prepare("PRAGMA user_version").get()?.user_version, version);
  } finally { check.close(); }
});

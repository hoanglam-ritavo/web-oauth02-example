import { loadEnvironment } from "./environment.js";
import { readConfig, webViewStartup } from "./config.js";
import { createApp } from "./app.js";
import type { DatabaseSync } from "node:sqlite";
import { EmployeeProfileService } from "./snapshots/employee-profile.service.js";

let db: DatabaseSync | undefined;
function closeDatabase() {
  if (db?.isOpen) db.close();
}

try {
  const env = loadEnvironment();
  const config = readConfig(env);
  const diagnostics = webViewStartup(config, env);
  let snapshots: EmployeeProfileService | undefined;
  if (config.mode !== "mobile" && config.snapshotDbPath) {
    try {
      const { openSnapshotDatabase } = await import("./snapshots/database.js");
      const { EmployeeProfileRepository } = await import("./snapshots/employee-profile.repository.js");
      db = openSnapshotDatabase(config.snapshotDbPath);
      snapshots = new EmployeeProfileService(new EmployeeProfileRepository(db));
    } catch {
      throw new Error("Unable to initialize the WebView snapshot database.");
    }
  }
  const server = createApp(config, { snapshots }).listen(config.port, config.host, () => {
    for (const warning of diagnostics.warnings) console.warn("[WebView]", warning);
    for (const detail of diagnostics.details) console.log("[WebView]", detail);
    console.log(`OAuth example (${config.mode}) listening at ${config.host}:${config.port}`);
  });
  server.once("close", closeDatabase);
  const stop = () => { if (server.listening) server.close(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  server.on("error", () => {
    if (!server.listening) closeDatabase();
    console.error("Unable to start OAuth example HTTP server.");
    process.exitCode = 1;
  });
} catch (error) {
  closeDatabase();
  console.error(
    error instanceof Error ? error.message : "Invalid configuration.",
  );
  process.exitCode = 1;
}

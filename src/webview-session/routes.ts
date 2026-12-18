import express, { Router } from "express";
import { appPage } from "./page.js";
import type { EmployeeSnapshots, SnapshotProfile } from "../snapshots/types.js";
import { authorize } from "./session-guard.js";
import { clearPair, setPair } from "./session-cookie.js";
import type { WebViewSessions } from "./session-service.js";
import type { LocalSession } from "./types.js";

export function displayIdentity({ name, email }: SnapshotProfile) {
  const at = email.indexOf("@");
  const local = Array.from(email.slice(0, at));
  return { name, maskedEmail: at > 0 ? (local.length > 1 ? local[0] : "") + "***" + email.slice(at) : "***" };
}

function status(session: LocalSession) {
  const { accessExpiresAt, expiresAt, lastRefreshedAt } = session;
  return { csrf: session.csrfToken, accessExpiresAt, expiresAt, lastRefreshedAt };
}

export function sessionRoutes(sessions: WebViewSessions, snapshots: EmployeeSnapshots, origin: string, now: () => number) {
  const router = Router({ caseSensitive: true, strict: true });
  router.use((req, res, next) => {
    res.set("Referrer-Policy", "no-referrer");
    if (req.originalUrl.includes("?")) return void res.status(400).json({ error: "invalid_request" });
    if (req.method === "POST" && req.get("Origin") !== origin)
      return void res.status(403).json({ error: "invalid_origin" });
    next();
  });
  router.get("/app", (_req, res) => {
    res.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.type("html").send(appPage);
  });
  router.use("/api", express.json({ limit: "1kb" }), (req, res, next) => {
    if (req.method === "POST" && (!req.is("application/json") || !req.body ||
        typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length)) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    next();
  });
  router.get("/api/session", (req, res) => {
    const session = authorize(req, res, sessions, "bootstrap");
    if (session) res.json(status(session));
  });
  router.post("/api/logout", (req, res) => {
    const session = authorize(req, res, sessions, "logout");
    if (!session) return;
    sessions.revoke(session);
    clearPair(res);
    res.json({ loggedOut: true });
  });
  router.post("/api/refresh", protectedAction("refresh"));
  router.get("/api/me", protectedAction("me"));
  router.get("/api/private/example", protectedAction("private"));

  function protectedAction(action: "refresh" | "me" | "private"): express.RequestHandler {
    return (req, res) => {
      const session = authorize(req, res, sessions, action === "refresh" ? "refresh" : "read");
      if (!session) return;
      let employee: SnapshotProfile | undefined;
      try { employee = snapshots.findById(session.snapshotId); }
      catch { return void res.status(503).json({ error: "temporarily_unavailable" }); }
      if (!employee?.active) {
        sessions.revoke(session);
        return void res.status(401).json({ error: "session_invalid" });
      }
      if (action === "refresh") {
        const issued = sessions.rotate(session);
        setPair(res, issued, now());
        res.json(status(session));
      } else if (action === "me") {
        res.json({ ...displayIdentity(employee), employee_id: employee.employee_id, active: true });
      } else res.json({ message: "Bạn có quyền truy cập API riêng của X." });
    };
  }
  return router;
}

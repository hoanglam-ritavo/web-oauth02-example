import { Router } from "express";
import type { WebConfig } from "../config.js";
import {
  InvalidIdentityError, InvalidTokenResponseError, ProviderError, RevocationUnconfirmedError, type WebViewOAuthClient,
} from "../auth/oauth-client.js";
import { sessionCookie } from "../auth/session.js";
import { lifetimeMs, WebViewAttempts } from "./attempts.js";
import type { EmployeeSnapshots, VerifiedEmployee } from "../snapshots/types.js";
import { renderPage } from "./page.js";
import { WebViewSessions } from "../webview-session/session-service.js";
import { clearPair, readPair, setPair } from "../webview-session/session-cookie.js";
import { displayIdentity, sessionRoutes } from "../webview-session/routes.js";

function readKey(header: string | undefined, name: string) {
  const entries = (header ?? "").split(";").map(part => part.trim())
    .filter(part => part.startsWith(name + "="));
  if (entries.length !== 1) return;
  const key = entries[0]!.slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(key) ? key : undefined;
}

export function createWebViewRouter(
  config: WebConfig, now: () => number, oauth: Partial<WebViewOAuthClient>, snapshots?: EmployeeSnapshots,
) {
  const router = Router({ caseSensitive: true, strict: true });
  const attempts = new WebViewAttempts(now);
  const sessions = config.secureCookie && config.webViewSession
    ? new WebViewSessions(config.webViewSession, now) : undefined;
  const origin = new URL(config.appUrl);
  const callback = origin.origin + "/sso/mobile/callback";
  const cookie = (config.secureCookie ? "__Host-" : "") + "rita_example.webview_attempt";
  const options = sessionCookie(config);

  router.use((req, res, next) => {
    const host = req.get("Host")?.toLowerCase();
    const defaultPort = config.secureCookie ? "443" : "80";
    const matchesHost = host === origin.host || (!origin.port && host === origin.host + ":" + defaultPort);
    const apiPost = sessions && req.method === "POST" && req.path.startsWith("/api/");
    if (!config.webViewEnabled || (req.method !== "GET" && !apiPost) || !matchesHost ||
        req.protocol + ":" !== origin.protocol || (!apiPost && req.get("Origin") && req.get("Origin") !== origin.origin)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    next();
  });

  router.get("/start", (req, res) => {
    if (req.originalUrl !== "/sso/mobile/start" || req.get("Authorization") !== undefined) {
      return renderPage(res, "invalid");
    }
    if (sessions) {
      const pair = readPair(req);
      if (!pair || pair.access || pair.refresh) clearPair(res);
      if (!pair) return renderPage(res, "invalid");
      sessions.replace(pair);
    }
    const attempt = attempts.start(readKey(req.headers.cookie, cookie), config.clientId, callback, !!sessions);
    if (!attempt) return renderPage(res, "busy");
    res.cookie(cookie, attempt.key, { ...options, maxAge: lifetimeMs });
    renderPage(res, { kind: "start", message: JSON.stringify(attempt.message), launchId: attempt.launchId });
  });

  router.get("/callback", async (req, res) => {
    const key = readKey(req.headers.cookie, cookie);
    const query = req.originalUrl.slice("/sso/mobile/callback?".length);
    const params = new URLSearchParams(query);
    const state = params.get("state");
    const code = params.get("code");
    if (!req.originalUrl.startsWith("/sso/mobile/callback?") || req.get("Authorization") !== undefined ||
        query.split("&").length !== 2 || !code || !/^[a-f0-9]{32}$/.test(code) ||
        !state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !key) {
      return renderPage(res, "invalid");
    }
    const attempt = attempts.consume(key, state);
    if (!attempt) return renderPage(res, "invalid");
    const finish = () => {
      if (!attempts.finish(key, attempt)) return false;
      res.clearCookie(cookie, options);
      return true;
    };
    if (!config.secureCookie || !oauth.exchangeWebView) {
      finish();
      return renderPage(res, config.secureCookie ? "unavailable" : "http");
    }

    // The mobile app handles HTTP errors itself. Display completed attempt outcomes inline.
    let employee: VerifiedEmployee;
    try {
      employee = await oauth.exchangeWebView(code, attempt);
    } catch (error) {
      const current = finish();
      if (res.destroyed) return;
      if (!current) return renderPage(res, "invalid");
      if (error instanceof RevocationUnconfirmedError) return renderPage(res, "warning");
      const rejected = error instanceof InvalidIdentityError || error instanceof InvalidTokenResponseError || error instanceof SyntaxError ||
        (error instanceof ProviderError && [400, 401, 403].includes(error.status));
      return renderPage(res, rejected ? "rejected" : "unavailable");
    }

    const current = finish();
    if (res.destroyed) return;
    if (!current) return renderPage(res, "invalid");
    if (!snapshots) return renderPage(res, "syncFailed");
    let snapshotId: string;
    try {
      snapshotId = snapshots.syncVerifiedEmployee(employee).snapshotId;
    } catch {
      return renderPage(res, "syncFailed");
    }
    if (sessions && attempt.launchId) {
      const issued = sessions.create(snapshotId, attempt.launchId);
      if (!issued) return renderPage(res, "busy");
      setPair(res, issued, now());
      res.set("Referrer-Policy", "no-referrer").redirect(303, "/sso/mobile/app");
      return;
    }
    renderPage(res, { kind: "verified", identity: displayIdentity(employee) });
  });

  if (sessions && snapshots) router.use(sessionRoutes(sessions, snapshots, config.appUrl, now));
  router.use((_req, res) => { res.status(404).json({ error: "not_found" }); });
  return router;
}

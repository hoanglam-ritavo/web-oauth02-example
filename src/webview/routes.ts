import { Router } from "express";
import type { WebConfig } from "../config.js";
import { sessionCookie } from "../auth/session.js";
import { lifetimeMs, WebViewAttempts } from "./attempts.js";
import { renderPage } from "./page.js";

function readKey(header: string | undefined, name: string) {
  const entries = (header ?? "").split(";").map(part => part.trim())
    .filter(part => part.startsWith(name + "="));
  if (entries.length !== 1) return;
  const key = entries[0]!.slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(key) ? key : undefined;
}

export function createWebViewRouter(config: WebConfig, now: () => number) {
  const router = Router({ caseSensitive: true, strict: true });
  const attempts = new WebViewAttempts(now);
  const origin = new URL(config.appUrl);
  const callback = origin.origin + "/sso/mobile/callback";
  const cookie = (config.secureCookie ? "__Host-" : "") + "rita_example.webview_attempt";
  const options = sessionCookie(config);

  router.use((req, res, next) => {
    const host = req.get("Host")?.toLowerCase();
    const defaultPort = config.secureCookie ? "443" : "80";
    const matchesHost = host === origin.host || (!origin.port && host === origin.host + ":" + defaultPort);
    if (!config.webViewEnabled || req.method !== "GET" || !matchesHost ||
        req.protocol + ":" !== origin.protocol || (req.get("Origin") && req.get("Origin") !== origin.origin)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    next();
  });

  router.get("/start", (req, res) => {
    if (req.originalUrl !== "/sso/mobile/start" || req.get("Authorization") !== undefined) {
      return renderPage(res, "invalid");
    }
    const attempt = attempts.start(readKey(req.headers.cookie, cookie), config.clientId, callback);
    if (!attempt) return renderPage(res, "busy");
    res.cookie(cookie, attempt.key, { ...options, maxAge: lifetimeMs });
    renderPage(res, "start", JSON.stringify(attempt.message));
  });

  router.get("/callback", (req, res) => {
    const key = readKey(req.headers.cookie, cookie);
    const query = req.originalUrl.slice("/sso/mobile/callback?".length);
    const params = new URLSearchParams(query);
    const state = params.get("state");
    const code = params.get("code");
    if (!req.originalUrl.startsWith("/sso/mobile/callback?") || req.get("Authorization") !== undefined ||
        query.split("&").length !== 2 || !code || !/^[a-f0-9]{32}$/.test(code) ||
        !state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !key || !attempts.consume(key, state)) {
      return renderPage(res, "invalid");
    }
    res.clearCookie(cookie, options);
    renderPage(res, config.secureCookie ? "https" : "http");
  });

  router.use((_req, res) => { res.status(404).json({ error: "not_found" }); });
  return router;
}

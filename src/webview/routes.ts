import { Router } from "express";
import type { WebConfig } from "../config.js";
import {
  InvalidIdentityError, InvalidTokenResponseError, ProviderError, RevocationUnconfirmedError, type WebViewOAuthClient,
} from "../auth/oauth-client.js";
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

export function createWebViewRouter(
  config: WebConfig, now: () => number, oauth: Partial<WebViewOAuthClient>,
) {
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
    renderPage(res, { kind: "start", message: JSON.stringify(attempt.message) });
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
    res.clearCookie(cookie, options);
    if (!config.secureCookie) return renderPage(res, "http");
    if (!oauth.exchangeWebView) return renderPage(res, "unavailable");

    // The mobile app handles HTTP errors itself. Display completed attempt outcomes inline.
    try {
      const identity = await oauth.exchangeWebView(code, attempt);
      if (!res.destroyed) renderPage(res, { kind: "verified", identity });
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof RevocationUnconfirmedError) return renderPage(res, "warning");
      const rejected = error instanceof InvalidIdentityError || error instanceof InvalidTokenResponseError || error instanceof SyntaxError ||
        (error instanceof ProviderError && [400, 401, 403].includes(error.status));
      renderPage(res, rejected ? "rejected" : "unavailable");
    }
  });

  router.use((_req, res) => { res.status(404).json({ error: "not_found" }); });
  return router;
}

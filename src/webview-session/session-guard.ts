import type { Request, Response } from "express";
import { readPair } from "./session-cookie.js";
import type { WebViewSessions } from "./session-service.js";

export function authorize(req: Request, res: Response, sessions: WebViewSessions,
  action: Parameters<WebViewSessions["authorize"]>[2]) {
  const launch = req.get("X-WebView-Launch");
  const pair = readPair(req);
  if (!pair || !launch || !/^[\w-]{43}$/.test(launch) || req.get("Authorization") !== undefined) {
    res.status(401).json({ error: "session_invalid" });
    return;
  }
  const result = sessions.authorize(launch, pair, action, req.get("X-CSRF-Token"));
  if (typeof result === "string") {
    res.status(result === "invalid_csrf" ? 403 : 401).json({ error: result });
    return;
  }
  return result;
}

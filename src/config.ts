import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { projectRoot } from "./environment.js";

interface CommonConfig {
  port: number; host: string; apiUrl: string; mobile: MobileSettings;
}
export interface MobileSettings {
  enabled: boolean; clientId: string; sessionMaxAgeMs: number; maxSessions: number; maxHandoffs: number;
}
export interface WebViewSessionSettings {
  accessMs: number;
  refreshMs: number;
  capacity: number;
}
interface BrowserSettings {
  webViewSession?: WebViewSessionSettings;
  webViewEnabled: boolean;
  snapshotDbPath?: string;
  sessionMaxAgeMs: number; appUrl: string; portalUrl: string; clientId: string;
  clientSecret: string; maxSessionEntries: number; callbackUrl: string; secureCookie: boolean;
}
export type WebConfig = CommonConfig & BrowserSettings & { mode: 'web' | 'both' };
export type MobileConfig = CommonConfig & { mode: 'mobile' };
export type Config = WebConfig | MobileConfig;

// Keep ordinary browser origins independent of the stricter native WebView policy.
function acceptsWebViewOrigin(raw: string, origin: string, nodeEnv?: string): boolean {
  const url = new URL(origin);
  if (/[\s\\]/u.test(raw) || origin.length + "/sso/mobile/callback".length > 2048) return false;
  if (url.protocol === "https:")
    return !url.port && /^https:\/\/(\[[\da-f:.]+\]|[^/:@%[\]?#]+)(?::443)?\/?$/i.test(raw);

  // Compare raw host before accepting any URL parser normalization of numeric IPs.
  const host = /^http:\/\/(localhost|\[::1\]|[\d.]+)(?::[1-9]\d{0,4})?\/?$/i.exec(raw)?.[1]?.toLowerCase();
  if (nodeEnv !== "development" || !host || host !== url.hostname) return false;
  return ["localhost", "127.0.0.1", "[::1]"].includes(host) ||
    (isIPv4(host) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host));
}

// A real WebView exchange sends a confidential secret to this server-side API.
function acceptsWebViewApi(raw: string, nodeEnv?: string): boolean {
  const url = new URL(raw);
  if (url.protocol === "https:") return true;
  return nodeEnv === "development" && !/[\s\\]/u.test(raw) &&
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?(?:\/|$)/i.test(raw);
}

function disabledReason(env: NodeJS.ProcessEnv, clientId: string, appUrl: string, apiUrl: string) {
  if (!/^[!-~]{1,256}$/.test(clientId)) return "Check RITA_CLIENT_ID format.";
  if (appUrl.startsWith("http:") && env.NODE_ENV !== "development")
    return "HTTP requires NODE_ENV=development.";
  if (!acceptsWebViewOrigin(env.APP_BASE_URL ?? appUrl, appUrl, env.NODE_ENV))
    return "Check the allowed APP_BASE_URL host, scheme and port.";
  if (appUrl.startsWith("https:") && !acceptsWebViewApi(env.RITA_API_URL ?? apiUrl, env.NODE_ENV))
    return "Check RITA_API_URL for HTTPS WebView.";
}

export function webViewStartup(config: Config, env: NodeJS.ProcessEnv) {
  const warnings: string[] = [];
  const details: string[] = [];
  if (config.mode === "mobile") return { warnings, details };
  const { appUrl, host, port, clientId, apiUrl, secureCookie, webViewSession } = config;
  const origin = new URL(appUrl);
  if (origin.hostname === "0.0.0.0")
    warnings.push("Use a reachable host in APP_BASE_URL. 0.0.0.0 is a listener address.");
  if (!secureCookie) {
    const loopback = (value: string) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(value.toLowerCase());
    if (host !== "0.0.0.0" && host !== "::" &&
        (loopback(host) !== loopback(origin.hostname) ||
          (isIPv4(host) && isIPv4(origin.hostname) && host !== origin.hostname))) {
      warnings.push("HOST and APP_BASE_URL differ. For direct LAN HTTP use the same LAN IP in both.");
    }
    if (port !== Number(origin.port || 80))
      warnings.push("PORT differs from APP_BASE_URL. Check the port for direct HTTP.");
    if (env.WEBVIEW_LOCAL_SESSION_ENABLED === "true")
      warnings.push("WEBVIEW_LOCAL_SESSION_ENABLED requires HTTPS. HTTP supports simulation only.");
  }
  const reason = disabledReason(env, clientId, appUrl, apiUrl);
  if (reason) warnings.push("WebView disabled. " + reason);
  if (env.NODE_ENV === "development") {
    details.push("Public origin " + appUrl);
    if (!reason) {
      const mode = !secureCookie ? "HTTP simulation" : webViewSession ? "HTTPS local session" : "HTTPS verification";
      details.push("WebView enabled (" + mode + ")", "Start " + appUrl + "/sso/mobile/start",
        "Callback " + appUrl + "/sso/mobile/callback");
    }
  }
  return { warnings, details };
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  if (env.NODE_ENV === "production")
    throw new Error("Demo uses RAM: production is disabled.");
  const port = Number(env.PORT ?? "3003");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("PORT must be 1–65535.");
  function origin(key: string, fallback: string): string {
    let url: URL;
    try {
      url = new URL(env[key] ?? fallback);
    } catch {
      throw new Error(key + " must be an absolute HTTP(S) origin.");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    ) {
      throw new Error(
        key +
          " must be an HTTP(S) origin without credentials, path, query or fragment.",
      );
    }
    return url.origin;
  }
  function secret(key: string, min = 1): string {
    const value = env[key]?.trim();
    if (
      !value ||
      value.length < min ||
      /^(replace|change-me|placeholder)/i.test(value)
    ) {
      throw new Error(
        key +
          " must be configured with a real value (minimum " +
          min +
          " characters).",
      );
    }
    return value;
  }
  function apiBaseUrl(): string {
    let url: URL;
    try {
      url = new URL(env.RITA_API_URL ?? "http://localhost:3000/api");
    } catch {
      throw new Error("RITA_API_URL must be an absolute HTTP(S) base URL.");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.href.includes("?") ||
      url.href.includes("#")
    ) {
      throw new Error(
        "RITA_API_URL must be an HTTP(S) base URL without credentials, query or fragment.",
      );
    }
    return url.href.replace(/\/+$/, "");
  }

  const legacy = env.MOBILE_AUTH_ENABLED ?? 'false';
  if (env.EXAMPLE_MODE === undefined && !['true', 'false'].includes(legacy))
    throw new Error('MOBILE_AUTH_ENABLED must be true or false.');
  const mode = env.EXAMPLE_MODE ?? (legacy === 'true' ? 'both' : 'web');
  if (mode !== 'web' && mode !== 'mobile' && mode !== 'both')
    throw new Error('EXAMPLE_MODE must be web, mobile or both.');
  const host = env.HOST ?? '127.0.0.1';
  if (!host || !/^[a-zA-Z0-9.:-]+$/.test(host)) throw new Error('HOST must be a hostname or IP address.');
  const hours = (name: string) => {
    const value = Number(env[name] ?? '8');
    if (!Number.isFinite(value) || value <= 0 || value > 24) throw new Error('Invalid ' + name);
    return value * 3_600_000;
  };
  const positive = (name: string, fallback: number) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid ' + name);
    return value;
  };
  const mobile: MobileSettings = mode === 'web'
    ? { enabled: false, clientId: '', sessionMaxAgeMs: 28_800_000, maxSessions: 1000, maxHandoffs: 2000 }
    : { enabled: true, clientId: secret('RITA_MOBILE_CLIENT_ID'),
        sessionMaxAgeMs: hours('MOBILE_SESSION_MAX_AGE_HOURS'),
        maxSessions: positive('MOBILE_MAX_SESSION_ENTRIES', 1000),
        maxHandoffs: positive('MOBILE_MAX_HANDOFF_ENTRIES', 2000) };
  const common = { host, port, apiUrl: apiBaseUrl(), mobile };
  if (mode === 'mobile') return { ...common, mode };
  const clientId = secret('RITA_CLIENT_ID');
  if (mobile.enabled && mobile.clientId === clientId) throw new Error('Mobile and browser client IDs must differ.');
  const appUrl = origin('APP_BASE_URL', 'http://localhost:3003');
  const webViewEnabled = !disabledReason(env, clientId, appUrl, common.apiUrl);
  const enabled = env.WEBVIEW_LOCAL_SESSION_ENABLED ?? "false";
  if (enabled !== "true" && enabled !== "false")
    throw new Error("WEBVIEW_LOCAL_SESSION_ENABLED must be true or false.");
  let webViewSession: WebViewSessionSettings | undefined;
  let snapshotDbPath: string | undefined;
  if (webViewEnabled && appUrl.startsWith("https:")) {
    const filename = env.WEBVIEW_SNAPSHOT_DB_PATH ?? "./data/webview-snapshots.sqlite";
    if (!filename.trim() || filename.trim() === ":memory:" || filename.includes("\0"))
      throw new Error("WEBVIEW_SNAPSHOT_DB_PATH must point to a local file.");
    snapshotDbPath = resolve(projectRoot, filename);
    if (enabled === "true") {
      const access = positive("WEBVIEW_ACCESS_TOKEN_TTL_SECONDS", 900);
      const refresh = positive("WEBVIEW_REFRESH_TOKEN_TTL_SECONDS", 28800);
      if (access >= refresh || refresh > 86400) throw new Error("Invalid WebView session lifetimes.");
      webViewSession = { accessMs: access * 1000, refreshMs: refresh * 1000,
        capacity: positive("WEBVIEW_MAX_SESSION_ENTRIES", 1000) };
    }
  }
  return { ...common, mode, clientId, clientSecret: secret('RITA_CLIENT_SECRET'),
    webViewEnabled, snapshotDbPath, webViewSession,
    appUrl, portalUrl: origin('RITA_PORTAL_URL', 'http://localhost:3000'),
    callbackUrl: appUrl + '/auth/callback', secureCookie: appUrl.startsWith('https:'),
    sessionMaxAgeMs: hours('SESSION_MAX_AGE_HOURS'),
    maxSessionEntries: positive('MAX_SESSION_ENTRIES', 10000) };
}

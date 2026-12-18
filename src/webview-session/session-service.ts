import { randomUUID } from "node:crypto";
import { random, same } from "../auth/security.js";
import { keyHash } from "../auth/oauth-sessions.js";
import type { WebViewSessionSettings } from "../config.js";
import { SessionStore } from "./session-store.js";
import type { CookiePair, Issuance, LocalSession } from "./types.js";

export class WebViewSessions {
  private readonly store: SessionStore;

  constructor(private readonly settings: WebViewSessionSettings, private readonly now: () => number) {
    this.store = new SessionStore(now, settings.capacity);
  }

  replace(pair: CookiePair) {
    this.store.replaceByCookies(pair.access && keyHash(pair.access), pair.refresh && keyHash(pair.refresh));
  }

  create(snapshotId: string, launchId: string): Issuance | undefined {
    const createdAt = this.now();
    const access = random(), refresh = random();
    const session: LocalSession = {
      sessionId: randomUUID(), snapshotId, launchId, csrfToken: random(), createdAt,
      accessTokenHash: keyHash(access), refreshTokenHash: keyHash(refresh), spent: new Set(),
      accessExpiresAt: createdAt + this.settings.accessMs, expiresAt: createdAt + this.settings.refreshMs,
      lastRefreshedAt: null,
    };
    if (this.store.add(session)) return { session, access, refresh };
  }

  authorize(launchId: string, pair: CookiePair, action: "read" | "bootstrap" | "refresh" | "logout", csrf?: string) {
    const session = this.store.get(launchId);
    if (!session || !pair.refresh) return "session_invalid";
    const hash = keyHash(pair.refresh);
    if (action === "refresh" || action === "logout") {
      if (!csrf || !same(session.csrfToken, csrf)) return "invalid_csrf";
      if (action === "refresh" && session.spent.has(hash)) {
        this.store.drop(session);
        return "session_invalid";
      }
    }
    if (session.refreshTokenHash !== hash ||
        (pair.access && keyHash(pair.access) !== session.accessTokenHash)) return "session_invalid";
    if (action === "read" && (!pair.access || session.accessExpiresAt <= this.now())) return "access_expired";
    return session;
  }

  // Synchronous with authorization and the local snapshot check.
  rotate(session: LocalSession): Issuance {
    const access = random(), refresh = random();
    session.spent.add(session.refreshTokenHash);
    session.refreshTokenHash = keyHash(refresh);
    session.accessTokenHash = keyHash(access);
    session.lastRefreshedAt = this.now();
    session.accessExpiresAt = Math.min(session.expiresAt, session.lastRefreshedAt + this.settings.accessMs);
    return { session, access, refresh };
  }

  revoke(session: LocalSession) {
    this.store.drop(session);
  }
}

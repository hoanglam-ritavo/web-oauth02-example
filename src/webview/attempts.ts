import { keyHash } from "../auth/oauth-sessions.js";
import { pkceChallenge, random, same } from "../auth/security.js";

export const lifetimeMs = 10 * 60_000;
const capacity = 128;

export interface WebViewAttempt {
  launchId?: string;
  state: string;
  verifier: string;
  clientId: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
}

export class WebViewAttempts {
  private readonly claimed = new WeakSet<WebViewAttempt>();
  private readonly pending = new Map<string, WebViewAttempt>();

  constructor(private readonly now: () => number) {}

  start(previousKey: string | undefined, clientId: string, redirectUri: string, local = false) {
    const createdAt = this.now();
    for (const [id, attempt] of this.pending) {
      if (attempt.expiresAt <= createdAt) this.pending.delete(id);
    }
    if (previousKey) this.pending.delete(keyHash(previousKey));
    if (this.pending.size >= capacity) return;

    const launchId = local ? random() : undefined;
    const key = random();
    const state = random();
    const verifier = random();
    this.pending.set(keyHash(key), {
      launchId, state, verifier, clientId, redirectUri, createdAt, expiresAt: createdAt + lifetimeMs,
    });
    return {
      key, launchId,
      message: {
        type: "RITA_OAUTH_AUTHORIZE",
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid profile email",
        state,
        code_challenge: pkceChallenge(verifier),
        code_challenge_method: "S256",
      },
    };
  }

  // Check and consume synchronously. A mismatch must not cancel another attempt.
  consume(key: string, state: string): WebViewAttempt | undefined {
    const id = keyHash(key);
    const attempt = this.pending.get(id);
    if (!attempt) return;
    if (attempt.expiresAt <= this.now()) {
      this.pending.delete(id);
      return;
    }
    if (this.claimed.has(attempt) || !same(attempt.state, state)) return;
    // A subsequent start with this cookie can supersede an in-flight exchange.
    if (attempt.launchId) this.claimed.add(attempt);
    else this.pending.delete(id);
    return attempt;
  }

  finish(key: string, attempt: WebViewAttempt) {
    if (!attempt.launchId) return true;
    const id = keyHash(key);
    if (this.pending.get(id) !== attempt) return false;
    this.pending.delete(id);
    return attempt.expiresAt > this.now();
  }
}

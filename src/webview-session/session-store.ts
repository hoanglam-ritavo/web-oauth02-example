import type { LocalSession } from "./types.js";

// Indexed by the public launch marker. Lookup alone never authenticates a caller.
export class SessionStore {
  private readonly entries = new Map<string, LocalSession>();
  private timer?: NodeJS.Timeout;

  constructor(private readonly now: () => number, private readonly capacity: number) {}

  get(launchId: string) {
    const entry = this.entries.get(launchId);
    if (entry && entry.expiresAt <= this.now()) {
      this.drop(entry);
      return;
    }
    return entry;
  }

  drop(entry: LocalSession) {
    if (this.entries.get(entry.launchId) === entry) this.entries.delete(entry.launchId);
    if (!this.entries.size && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  replaceByCookies(accessHash?: string, refreshHash?: string) {
    for (const entry of this.entries.values()) {
      if (entry.accessTokenHash === accessHash || entry.refreshTokenHash === refreshHash ||
          (refreshHash && entry.spent.has(refreshHash))) this.drop(entry);
    }
  }

  private sweep() {
    const now = this.now();
    for (const entry of this.entries.values()) if (entry.expiresAt <= now) this.drop(entry);
  }

  add(entry: LocalSession) {
    if (this.entries.size >= this.capacity) this.sweep();
    if (this.entries.size >= this.capacity || this.entries.has(entry.launchId)) return false;
    this.entries.set(entry.launchId, entry);
    this.timer ??= setInterval(() => this.sweep(), 60000).unref();
    return true;
  }
}

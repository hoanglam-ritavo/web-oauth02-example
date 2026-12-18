export interface LocalSession {
  sessionId: string;
  snapshotId: string;
  launchId: string;
  csrfToken: string;
  accessTokenHash: string;
  refreshTokenHash: string;
  spent: Set<string>;
  accessExpiresAt: number;
  expiresAt: number;
  createdAt: number;
  lastRefreshedAt: number | null;
}

export interface CookiePair {
  access?: string;
  refresh?: string;
}

export interface Issuance {
  session: LocalSession;
  access: string;
  refresh: string;
}

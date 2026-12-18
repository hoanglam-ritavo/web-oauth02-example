import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createOAuthClient } from "../src/auth/oauth-client.js";
import { snapshotFixture } from "./snapshot-fixture.js";
import { profileFields } from "./profile-fixture.js";
import { readWebConfig } from "./web-config.js";

const keys = await generateKeyPair("RS256");
const wrongKeys = await generateKeyPair("RS256");
const jwks = { keys: [{ ...await exportJWK(keys.publicKey), alg: "RS256", kid: "test-key" }] };
const scope = "openid profile email";
const subject = "12345678-1234-4123-8123-123456789012";
const other = "22345678-1234-4123-8123-123456789012";
const host = "app.example.test";
const origin = "https://" + host;
const callback = "/sso/mobile/callback";
const code = "ab".repeat(16);
const secret = "fictional-secret";
const refresh = "fictional-refresh";
const config = {
  APP_BASE_URL: origin, NODE_ENV: "development",
  RITA_CLIENT_ID: "confidential", RITA_CLIENT_SECRET: secret,
};

async function fixture(t: TestContext, local = false, capacity = 1000) {
  let time = Date.now();
  const now = () => time;
  const settings = {
    subject, name: "Demo <script>alert(1)</script> & Co", email: "demouser@example.test",
    profileId: subject, group: "EMPLOYEE", active: true, scope, tokenUse: "oauth_access",
    audience: config.RITA_CLIENT_ID, expiry: 300, wrongKey: false, refresh: true, malformed: false,
    tokenStatus: 200, jwksStatus: 200, infoStatus: 200, revokeStatus: 200,
  };
  let access = "";
  let hold: Promise<void> | undefined;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const calls: { path: string; body: Record<string, string>; bearer?: string }[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const path = req.url!.slice("/api/".length);
    calls.push({ path, body: raw ? JSON.parse(raw) : {}, bearer: req.headers.authorization });
    function send(status: number, body?: unknown) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(status === 200 ? JSON.stringify(body) : JSON.stringify({ error: "invalid_grant", detail: secret }));
    }
    if (path === "auth/oauth/token") {
      entered();
      if (hold) await hold;
      access = await new SignJWT({ token_use: settings.tokenUse, scope: settings.scope })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" }).setAudience(settings.audience)
        .setSubject(settings.subject).setExpirationTime(Math.floor(now() / 1000) + settings.expiry)
        .sign(settings.wrongKey ? wrongKeys.privateKey : keys.privateKey);
      return send(settings.tokenStatus, {
        access_token: access, token_type: settings.malformed ? "invalid" : "Bearer", scope,
        refresh_token: settings.refresh ? refresh : undefined,
      });
    }
    if (path === ".well-known/jwks.json") return send(settings.jwksStatus, jwks);
    if (path === "auth/oauth/revoke") return send(settings.revokeStatus);
    if (path === "auth/oauth/userinfo") {
      const fields = profileFields();
      Reflect.deleteProperty(fields.position, "ids_path");
      return send(settings.infoStatus, {
        ...fields, _id: settings.profileId, name: settings.name, email: settings.email,
        groups: settings.group, active: settings.active, employee_id: "staff-private",
        phone_number: null, is_developer: false,
      });
    }
    send(404);
  });
  t.after(() => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const web = readWebConfig({ ...config, WEBVIEW_LOCAL_SESSION_ENABLED: String(local),
    WEBVIEW_MAX_SESSION_ENTRIES: String(capacity), RITA_API_URL: "http://127.0.0.1:" + address.port + "/api" });
  const { snapshots, db, rows } = snapshotFixture(t);
  const app = createApp(web, { snapshots, now });
  const post = (path: string) => request(app).post("/sso/mobile/api/" + path)
    .set("Host", host).set("X-Forwarded-Proto", "https").set("Origin", origin).send({});
  const get = (path: string) => request(app).get(path).set("Host", host).set("X-Forwarded-Proto", "https");

  async function begin(browser = "") {
    const start = await get("/sso/mobile/start").set("Cookie", browser).expect(200);
    const literal = /ReactNativeWebView\.postMessage\((.+)\);/.exec(start.text);
    assert.ok(literal);
    const message = JSON.parse(JSON.parse(literal[1]!));
    const key = (start.headers["set-cookie"] as unknown as string[]).find(line => line.includes("webview_attempt="))!.split(";")[0]!;
    const launch = /sessionStorage\.setItem\("rita.webview.launch", "([\w-]{43})"\)/.exec(start.text)?.[1];
    const url = callback + "?code=" + code + "&state=" + message.state;
    const complete = () => get(url).set("Cookie", [browser, key].filter(Boolean).join("; "));
    return { complete, message, key, launch };
  }
  function safe(html: string) {
    for (const value of [access, secret, refresh, code, settings.email, settings.profileId, "staff-private"])
      if (value) assert.ok(!html.includes(value));
    assert.doesNotMatch(html, /<script|\/assets\/|code_verifier|authorization_code/);
  }
  return { web, get, post, settings, begin, calls, safe, db, rows, snapshots, advance: (ms: number) => { time += ms; }, access: () => access, entered: started,
    pause: (pending: Promise<void>) => { hold = pending; } };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
const api = "/sso/mobile/api/";
function cookies(result: request.Response) {
  const lines = (result.headers["set-cookie"] as unknown as string[]).filter(line => line.startsWith("__Host-rita_example.wv_"));
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.match(line, /^__Host-rita_example\.wv_(access|refresh)=[\w-]{43};/);
    assert.match(line, /Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
    assert.doesNotMatch(line, /Domain=/);
  }
  return lines.map(line => line.split(";")[0]!).join("; ");
}

async function login(f: Fixture, previous = "") {
  const attempt = await f.begin(previous);
  assert.ok(attempt.launch);
  const result = await attempt.complete().expect(303).expect("Location", "/sso/mobile/app");
  const pair = cookies(result);
  const headers = { "X-WebView-Launch": attempt.launch, Cookie: pair };
  const status = (await f.get(api + "session").set(headers).expect(200)).body;
  return { ...attempt, pair, headers, status, write: { ...headers, "X-CSRF-Token": status.csrf } };
}

test("local session is opt-in and HTTPS only, with validated lifetimes", () => {
  const env = { ...config, RITA_API_URL: "https://id.example.test/api" };
  assert.equal(readWebConfig(env).webViewSession, undefined);
  const enabled = { ...env, WEBVIEW_LOCAL_SESSION_ENABLED: "true" };
  assert.deepEqual(readWebConfig(enabled).webViewSession, { accessMs: 900000, refreshMs: 28800000, capacity: 1000 });
  assert.equal(readWebConfig({ ...enabled, APP_BASE_URL: "http://localhost:3003" }).webViewSession, undefined);
  assert.throws(() => readWebConfig({ ...enabled, WEBVIEW_LOCAL_SESSION_ENABLED: "1" }));
  assert.throws(() => readWebConfig({ ...enabled, WEBVIEW_REFRESH_TOKEN_TTL_SECONDS: "900" }));
  assert.throws(() => readWebConfig({ ...enabled, WEBVIEW_MAX_SESSION_ENTRIES: "0" }));
});

test("local pair follows revocation and snapshot, guards protect private routes and logout", async t => {
  const f = await fixture(t, true);
  const a = await login(f);
  assert.equal(f.calls.at(-1)?.path, "auth/oauth/revoke");
  assert.equal(f.rows().length, 1);
  assert.equal(a.status.lastRefreshedAt, null);
  assert.equal(a.status.expiresAt - a.status.accessExpiresAt, 27900000);
  const shell = await f.get("/sso/mobile/app").expect(200).expect("Cache-Control", "no-store");
  assert.ok(!shell.text.includes(f.settings.name));
  assert.match(shell.headers["content-security-policy"]!, /frame-ancestors 'none'/);
  const me = await f.get(api + "me").set(a.headers).expect(200);
  assert.deepEqual(me.body, { name: f.settings.name, maskedEmail: "d***@example.test", employee_id: "staff-private", active: true });
  await f.get(api + "private/example").set(a.headers).expect(200);
  await f.get(api + "me").set("Cookie", a.pair).expect(401);
  await f.get(api + "me").set(a.headers).set("Authorization", "Bearer fake").expect(401);
  await f.get(api + "me").set(a.headers).set("Cookie", a.pair + "; " + a.pair).expect(401);
  await f.post("refresh").set(a.headers).expect(403);
  await f.post("logout").set(a.write).set("Origin", "https://evil.example.test").expect(403);
  await f.post("logout").set(a.write).send({ extra: true }).expect(400);
  const closed = await f.post("logout").set(a.write).expect(200);
  assert.equal((closed.headers["set-cookie"] as unknown as string[]).filter(line => line.includes("1970")).length, 2);
  await f.post("logout").set(a.write).expect(401);
  await f.get(api + "me").set(a.headers).expect(401);
  await a.complete().expect(400).expect(res => assert.equal(res.headers["set-cookie"], undefined));
});

test("refresh rotates both hashes, preserves absolute deadline, and rejects replay", async t => {
  const f = await fixture(t, true);
  const a = await login(f);
  f.advance(900000);
  await f.get(api + "me").set(a.headers).expect(401, { error: "access_expired" });
  const onlyRefresh = a.pair.split("; ")[1]!;
  const rotated = await f.post("refresh").set(a.write).set("Cookie", onlyRefresh).expect(200);
  const pair = cookies(rotated);
  assert.ok(pair.split("; ").every(part => !a.pair.includes(part)));
  assert.equal(rotated.body.expiresAt, a.status.expiresAt);
  assert.equal(rotated.body.lastRefreshedAt, a.status.accessExpiresAt);
  await f.get(api + "me").set(a.headers).expect(401);
  await f.get(api + "me").set(a.headers).set("Cookie", pair).expect(200);
  await f.post("refresh").set(a.write).expect(401);
  await f.get(api + "session").set(a.headers).set("Cookie", pair).expect(401);
});

test("concurrent refresh consumes a pair once and invalidates the replayed session", async t => {
  const f = await fixture(t, true);
  const a = await login(f);
  const results = await Promise.all([f.post("refresh").set(a.write), f.post("refresh").set(a.write)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
  const rotated = cookies(results.find(r => r.status === 200)!);
  await f.get(api + "session").set(a.headers).set("Cookie", rotated).expect(401);
});

test("default HTTPS verification and HTTP simulation expose no local session routes", async t => {
  const f = await fixture(t);
  const http = createApp(readWebConfig({ ...config, APP_BASE_URL: "http://localhost:3003",
    WEBVIEW_LOCAL_SESSION_ENABLED: "true" }));
  for (const path of ["/sso/mobile/app", api + "session", api + "me", api + "private/example"]) {
    await f.get(path).expect(404);
    await request(http).get(path).set("Host", "localhost:3003").expect(404);
  }
  for (const action of ["refresh", "logout"]) {
    await f.post(action).expect(404);
    await request(http).post(api + action).set("Host", "localhost:3003").send({}).expect(404);
  }
});

test("new launch replaces only this cookie jar, stale page cannot read or close the new identity", async t => {
  const f = await fixture(t, true);
  const a = await login(f);
  const secondDevice = await login(f);
  f.settings.subject = f.settings.profileId = other;
  f.settings.name = "New Employee";
  const b = await login(f, a.pair);
  await f.get(api + "me").set(a.headers).expect(401);
  await f.get(api + "session").set(a.headers).set("Cookie", b.pair).expect(401);
  await f.post("logout").set(a.write).set("Cookie", b.pair).expect(401)
    .expect(res => assert.equal(res.headers["set-cookie"], undefined));
  assert.equal((await f.get(api + "me").set(b.headers).expect(200)).body.name, "New Employee");
  await f.get(api + "me").set(secondDevice.headers).expect(200);
  assert.equal(f.rows().length, 2);
  const restarted = createApp(f.web, { snapshots: f.snapshots });
  await request(restarted).get(api + "session").set("Host", host).set("X-Forwarded-Proto", "https").set(b.headers).expect(401);
  f.db.exec("UPDATE employee_profile_snapshots SET active=0");
  await f.get(api + "me").set(b.headers).expect(401);
  await f.post("refresh").set(secondDevice.write).expect(401);
});

test("capacity and absolute expiry fail closed without evicting another user", async t => {
  const f = await fixture(t, true, 1);
  const a = await login(f);
  await (await f.begin()).complete().expect(503).expect(res => assert.doesNotMatch(String(res.headers["set-cookie"]), /wv_/));
  f.advance(28799000);
  const result = await f.post("refresh").set(a.write).expect(200);
  assert.equal(result.body.accessExpiresAt, a.status.expiresAt);
  f.advance(1000);
  await f.post("refresh").set(a.write).set("Cookie", cookies(result)).expect(401);
  await login(f);
});

test("superseded exchange cannot set cookies or sync a stale profile", async t => {
  const f = await fixture(t, true);
  let resume!: () => void;
  f.pause(new Promise(resolve => { resume = resolve; }));
  const first = await f.begin();
  const pending = first.complete().then(res => res);
  await f.entered;
  try { await f.begin(first.key); } finally { resume(); }
  const result = await pending;
  assert.equal(result.headers["set-cookie"], undefined);
  assert.equal(result.headers.location, undefined);
  assert.equal(f.rows().length, 0);
});

test("unconfirmed revocation and snapshot failure never issue local credentials", async t => {
  const f = await fixture(t, true);
  for (const status of [503, 200]) {
    f.settings.revokeStatus = status;
    if (status === 200) f.db.close();
    const result = await (await f.begin()).complete().expect(200);
    assert.doesNotMatch(String(result.headers["set-cookie"]), /wv_/);
    assert.equal(result.headers.location, undefined);
    f.safe(result.text);
  }
});

test("HTTPS exchanges the bound PKCE proof, verifies RS256 and returns only escaped display fields", async t => {
  const f = await fixture(t);
  const browser = String((await f.get("/api/session").expect(200)).headers["set-cookie"]).split(";")[0]!;
  const { complete, message, key } = await f.begin(browser);
  const result = await complete().expect(200);
  assert.deepEqual(f.calls.map(c => c.path), [
    "auth/oauth/token", ".well-known/jwks.json", "auth/oauth/userinfo", "auth/oauth/revoke",
  ]);
  const verifier = f.calls[0]!.body.code_verifier!;
  assert.match(verifier, /^[\w-]{43}$/);
  assert.equal(createHash("sha256").update(verifier).digest("base64url"), message.code_challenge);
  assert.deepEqual(f.calls[0]!.body, {
    client_id: config.RITA_CLIENT_ID, client_secret: secret, code, code_verifier: verifier,
    grant_type: "authorization_code", redirect_uri: origin + callback,
  });
  assert.equal(f.calls[2]!.bearer, "Bearer " + f.access());
  assert.deepEqual(f.calls[3]!.body, { client_id: config.RITA_CLIENT_ID, client_secret: secret, token: refresh });
  const saved = f.rows()[0]!;
  assert.equal(saved.rita_user_id, subject);
  assert.equal(saved.email, f.settings.email);
  assert.equal(saved.name, f.settings.name);
  assert.equal(saved.employee_id, "staff-private");
  assert.equal(saved.active, 1);
  assert.ok(!result.text.includes(String(saved.id)));
  for (const value of [verifier, code, secret, refresh, f.access(), message.state, key])
    assert.ok(!JSON.stringify(saved).includes(value));
  assert.match(result.text, /Xác thực thành công/);
  assert.match(result.text, /Demo &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Co/);
  assert.match(result.text, /d\*\*\*@example.test/);
  f.safe(result.text);
  for (const value of [message.state, verifier, key, browser]) assert.ok(!result.text.includes(value));
  assert.equal(result.headers.location, undefined);
  assert.equal(result.headers["cache-control"], "no-store");
  assert.equal(result.headers["referrer-policy"], "no-referrer");
  assert.match(result.headers["content-security-policy"]!, /script-src 'none'/);
  assert.equal(result.headers["set-cookie"]?.length, 1);
  assert.match(String(result.headers["set-cookie"]), /__Host-rita_example.webview_attempt=;.*Secure/);
  await f.get("/api/me").set("Cookie", browser).expect(401);
  await complete().expect(400);

  Object.assign(f.settings, { subject: other, profileId: other, name: "Second Employee", email: "s@example.test", refresh: false });
  const next = await (await f.begin(browser)).complete().expect(200);
  assert.match(next.text, /Second Employee/);
  assert.match(next.text, />\*\*\*@example.test</);
  assert.doesNotMatch(next.text, /Demo|d\*\*\*@example.test/);
  f.safe(next.text);
  assert.deepEqual(f.rows().map(row => row.rita_user_id), [subject, other]);
  assert.deepEqual(f.rows()[0], saved);
  assert.equal(f.calls.filter(c => c.path.endsWith("revoke")).length, 1);
});

test("a logged-in browser and a different WebView employee keep their own identities", async t => {
  const f = await fixture(t);
  const login = await f.get("/auth/login").expect(302);
  const state = new URL(login.headers.location!).searchParams.get("state");
  const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
  const web = await f.get("/auth/callback").query({ state, code: "browser" }).set("Cookie", cookie).expect(302);
  const browser = String(web.headers["set-cookie"]).split(";")[0]!;
  assert.equal(f.calls[0]!.body.redirect_uri, origin + "/auth/callback");
  const original = await f.get("/api/me").set("Cookie", browser).expect(200);
  assert.equal(original.body.sub, subject);
  assert.equal(f.rows().length, 0);
  Object.assign(f.settings, { subject: other, profileId: other, name: "Other Employee",
    email: "another@example.test", refresh: false });
  const result = await (await f.begin(browser)).complete().expect(200);
  assert.match(result.text, /Other Employee/);
  assert.doesNotMatch(result.text, /Demo|d\\*\\*\\*@example.test/);
  assert.doesNotMatch(String(result.headers["set-cookie"]), /rita_example\\.key/);
  assert.equal(f.calls.filter(c => c.path.endsWith("revoke")).length, 0);
  Object.assign(f.settings, { subject, profileId: subject, name: original.body.name, email: original.body.email });
  await f.get("/api/me").set("Cookie", browser).expect(200, original.body);
});

test("concurrent independent attempts for one Rita ID share a single snapshot", async t => {
  const f = await fixture(t);
  const attempts = await Promise.all([f.begin(), f.begin(), f.begin()]);
  const results = await Promise.all(attempts.map(a => a.complete().expect(200)));
  for (const response of results) assert.match(response.text, /Xác thực thành công/);
  assert.equal(f.rows().length, 1);
  assert.equal(f.calls.filter(c => c.path.endsWith("revoke")).length, 3);
});

test("a second callback cannot redeem a code while the first request is still pending", { timeout: 10000 }, async t => {
  const f = await fixture(t);
  let release!: () => void;
  f.pause(new Promise<void>(resolve => { release = resolve; }));
  const { complete } = await f.begin();
  const pending = complete().expect(200).then(result => result);
  try {
    await f.entered;
    await complete().expect(400);
  } finally { release(); }
  await pending;
  assert.equal(f.rows().length, 1);
  assert.equal(f.calls.filter(c => c.path.endsWith("token")).length, 1);
});

test("HTTPS updates the same snapshot after cleanup and never exposes sync status", async t => {
  const f = await fixture(t);
  const first = await (await f.begin()).complete().expect(200);
  const id = f.rows()[0]!.id;
  f.settings.name = "Changed Employee";
  const updated = await (await f.begin()).complete().expect(200);
  const unchanged = await (await f.begin()).complete().expect(200);
  assert.match(updated.text, /Changed Employee/);
  assert.match(unchanged.text, /Changed Employee/);
  for (const page of [first, updated, unchanged])
    assert.doesNotMatch(page.text, /created|updated|unchanged|snapshotId|employee_profile_snapshots/);
  assert.equal(f.rows().length, 1);
  assert.equal(f.rows()[0]!.id, id);
  assert.equal(f.rows()[0]!.name, "Changed Employee");
  const previous = f.rows();
  f.settings.name = "Unconfirmed";
  f.settings.revokeStatus = 503;
  const warning = await (await f.begin()).complete().expect(200);
  assert.match(warning.text, /Chưa xác nhận/);
  assert.deepEqual(f.rows(), previous);
});

test("failed database write hides profile, preserves prior data and consumes the attempt", async t => {
  const f = await fixture(t);
  await (await f.begin()).complete().expect(200);
  const previous = f.rows();
  f.db.exec("PRAGMA query_only = ON");
  f.settings.name = "Private User";
  const { complete } = await f.begin();
  const failed = await complete().expect(200);
  assert.match(failed.text, /Chưa thể đồng bộ hồ sơ/);
  assert.doesNotMatch(failed.text, /Private User|d\\*\\*\\*@example.test|Xác thực thành công|SQLITE|sqlite|readonly/);
  f.safe(failed.text);
  await complete().expect(400);
  assert.equal(f.calls.filter(c => c.path.endsWith("revoke")).length, 2);
  assert.deepEqual(f.rows(), previous);
  f.db.exec("PRAGMA query_only = OFF");
  const retry = await (await f.begin()).complete().expect(200);
  assert.match(retry.text, /Private User/);
  assert.equal(f.rows()[0]!.id, previous[0]!.id);
});

test("WebView exchange refuses a different client, redirect, expired attempt or insecure API before sending", async t => {
  const { web, calls } = await fixture(t);
  const oauth = createOAuthClient(web);
  const bound = { state: "test", clientId: web.clientId, redirectUri: origin + callback,
    createdAt: Date.now(), expiresAt: Date.now() + 600000, verifier: "x".repeat(43) };
  for (const change of [{ clientId: "other" }, { redirectUri: web.callbackUrl }, { expiresAt: 0 }])
    await assert.rejects(oauth.exchangeWebView(code, { ...bound, ...change }));
  await assert.rejects(createOAuthClient({ ...web, webViewEnabled: false }).exchangeWebView(code, bound));
  assert.equal(calls.length, 0);
});

for (const [scenario, changes, status, infos, revokes] of [
  ["rejected code", { tokenStatus: 400 }, "Xác thực thất bại", 0, 0],
  ["downstream outage", { tokenStatus: 503 }, "Tạm thời", 0, 0],
  ["bad token response", { malformed: true }, "Xác thực thất bại", 0, 1],
  ["wrong signature", { wrongKey: true }, "Xác thực thất bại", 0, 1],
  ["wrong audience", { audience: "other" }, "Xác thực thất bại", 0, 1],
  ["wrong purpose", { tokenUse: "sso_access" }, "Xác thực thất bại", 0, 1],
  ["expired JWT", { expiry: -1 }, "Xác thực thất bại", 0, 1],
  ["missing signed scope", { scope: "openid email" }, "Xác thực thất bại", 0, 1],
  ["JWKS outage", { jwksStatus: 503 }, "Tạm thời", 0, 1],
  ["subject mismatch", { profileId: other }, "Xác thực thất bại", 1, 1],
  ["inactive employee", { active: false }, "Xác thực thất bại", 1, 1],
  ["non-employee", { group: "CUSTOMER" }, "Xác thực thất bại", 1, 1],
  ["userinfo outage", { infoStatus: 503 }, "Tạm thời", 1, 1],
  ["unconfirmed cleanup", { revokeStatus: 503 }, "Chưa xác nhận", 1, 1],
  ["cleanup failure after rejection", { active: false, revokeStatus: 503 }, "Chưa xác nhận", 1, 1],
] as const) {
  test("HTTPS handles " + scenario + " without exposing identity or retrying", async t => {
    const f = await fixture(t);
    Object.assign(f.settings, changes);
    const { complete } = await f.begin();
    const result = await complete().expect(200);
    assert.ok(result.text.includes(status));
    assert.doesNotMatch(result.text, /Demo|d\*\*\*@example.test|Xác thực thành công/);
    f.safe(result.text);
    assert.match(String(result.headers["set-cookie"]), /webview_attempt=;/);
    await complete().expect(400);
    const count = (suffix: string) => f.calls.filter(c => c.path.endsWith(suffix)).length;
    assert.equal(count("token"), 1);
    assert.equal(count("userinfo"), infos);
    assert.equal(count("revoke"), revokes);
    assert.equal(f.rows().length, 0);
  });
}

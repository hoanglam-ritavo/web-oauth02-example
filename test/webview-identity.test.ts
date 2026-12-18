import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createOAuthClient } from "../src/auth/oauth-client.js";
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

async function fixture(t: TestContext) {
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
        .setSubject(settings.subject).setExpirationTime(Math.floor(Date.now() / 1000) + settings.expiry)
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
  const web = readWebConfig({ ...config, RITA_API_URL: "http://127.0.0.1:" + address.port + "/api" });
  const app = createApp(web);
  const get = (path: string) => request(app).get(path).set("Host", host).set("X-Forwarded-Proto", "https");

  async function begin(browser = "") {
    const start = await get("/sso/mobile/start").set("Cookie", browser).expect(200);
    const literal = /ReactNativeWebView\.postMessage\((.+)\);/.exec(start.text);
    assert.ok(literal);
    const message = JSON.parse(JSON.parse(literal[1]!));
    const key = String(start.headers["set-cookie"]).split(";")[0]!;
    const url = callback + "?code=" + code + "&state=" + message.state;
    const complete = () => get(url).set("Cookie", [browser, key].filter(Boolean).join("; "));
    return { complete, message, key };
  }
  function safe(html: string) {
    for (const value of [access, secret, refresh, code, settings.email, settings.profileId, "staff-private"])
      if (value) assert.ok(!html.includes(value));
    assert.doesNotMatch(html, /<script|\/assets\/|code_verifier|authorization_code/);
  }
  return { web, get, settings, begin, calls, safe, access: () => access, entered: started,
    pause: (pending: Promise<void>) => { hold = pending; } };
}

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
  assert.equal(f.calls.filter(c => c.path.endsWith("token")).length, 1);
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
  });
}

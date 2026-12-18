import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { readConfig, webViewStartup } from "../src/config.js";
import { readWebConfig } from "./web-config.js";

const host = "172.16.6.50:3003";
const env = {
  NODE_ENV: "development", APP_BASE_URL: "http://" + host,
  RITA_CLIENT_ID: "web-client", RITA_CLIENT_SECRET: "fictional-secret",
};
const start = "/sso/mobile/start";
const callback = "/sso/mobile/callback";
const code = "0123456789abcdef".repeat(2);
const query = (state: string) => callback + "?code=" + code + "&state=" + state;

test("startup distinguishes binding, public origin and WebView eligibility without printing credentials", () => {
  function check(overrides: NodeJS.ProcessEnv) {
    const values = { ...env, HOST: "172.16.6.50", ...overrides };
    const report = webViewStartup(readConfig(values), values);
    assert.doesNotMatch(JSON.stringify(report), /fictional-secret|web-client|secret value|private-api/);
    return report.warnings.join("\n");
  }
  assert.equal(check({}), "");
  assert.equal(check({ HOST: "0.0.0.0" }), "");
  assert.equal(check({ HOST: "::1", APP_BASE_URL: "http://[::1]:3003" }), "");
  assert.match(check({ APP_BASE_URL: "http://localhost:3003" }), /HOST and APP_BASE_URL/);
  assert.match(check({ HOST: "127.0.0.1" }), /HOST and APP_BASE_URL/);
  assert.match(check({ HOST: "172.16.6.51" }), /HOST and APP_BASE_URL/);
  assert.match(check({ PORT: "3004" }), /PORT differs/);
  assert.match(check({ APP_BASE_URL: "http://0.0.0.0:3003" }), /listener address/);
  assert.match(check({ RITA_CLIENT_ID: "secret value" }), /disabled.*RITA_CLIENT_ID/);
  assert.match(check({ NODE_ENV: undefined }), /disabled.*NODE_ENV/);
  assert.match(check({ APP_BASE_URL: "http://example.test" }), /disabled.*APP_BASE_URL/);
  assert.match(check({ WEBVIEW_LOCAL_SESSION_ENABLED: "true" }), /requires HTTPS/);
  const tls = { HOST: "127.0.0.1", APP_BASE_URL: "https://app.example.test" };
  assert.equal(check({ ...tls, RITA_API_URL: "https://private-api.example.test/api" }), "");
  assert.match(check({ ...tls, RITA_API_URL: "http://private-api.example.test/api" }), /disabled.*RITA_API_URL/);
});

test("health can succeed while the WebView origin is mismatched", async () => {
  const config = readWebConfig({ ...env, HOST: "172.16.6.50", APP_BASE_URL: "http://localhost:3003" });
  const app = createApp(config);
  await request(app).get("/health").set("Host", host).expect(200);
  await request(app).get(start).set("Host", host).expect(404);
  await request(app).get(start).set("Host", "localhost:3003").expect(200);
});

function fixture(overrides: NodeJS.ProcessEnv = {}) {
  let now = Date.now();
  let calls = 0;
  let writes = 0;
  const unused = async (): Promise<never> => { calls++; throw new Error("Unexpected OAuth call"); };
  const config = readWebConfig({ ...env, ...overrides });
  const app = createApp(config, {
    now: () => now,
    snapshots: { findById: () => undefined, syncVerifiedEmployee() {
      writes++;
      return { snapshotId: "private-local-id", status: "created" };
    } },
    oauth: {
      exchange: unused, refresh: unused, revoke: unused, verify: unused,
      async exchangeWebView(input, attempt) {
        calls++;
        assert.equal(input, code);
        assert.equal(attempt.clientId, config.clientId);
        assert.equal(attempt.redirectUri, config.appUrl + callback);
        return { sub: "12345678-1234-4123-8123-123456789012", name: "Demo",
          email: "demo@example.test", active: true, employee_id: null };
      },
    },
  });
  const get = (path: string) => {
    const req = request(app).get(path).set("Host", new URL(config.appUrl).host);
    return config.secureCookie ? req.set("X-Forwarded-Proto", "https") : req;
  };
  async function begin(previous = "") {
    const response = await get(start).set("Cookie", previous).expect(200);
    const literal = /ReactNativeWebView\.postMessage\((.+)\);/.exec(response.text);
    assert.ok(literal);
    const payload = JSON.parse(literal[1]!);
    assert.equal(typeof payload, "string");
    assert.ok(payload.length <= 4096);
    const message = JSON.parse(payload);
    const key = String(response.headers["set-cookie"]).split(";")[0]!;
    return { response, key, message, state: message.state as string };
  }
  return { app, get, begin, advance: (ms: number) => { now += ms; }, calls: () => calls, writes: () => writes };
}

test("LAN start matches the native bridge contract and receipt never creates a login", async () => {
  const { begin, get, calls, writes } = fixture();
  const { response, message, state, key } = await begin("rita_example.sid=legacy; rita_example.key=old");
  const cookies = response.headers["set-cookie"];
  assert.equal(cookies?.length, 1);
  assert.match(key, /^rita_example\.webview_attempt=[\w-]{43}$/);
  for (const attr of ["HttpOnly", "Max-Age=600", "Path=/", "SameSite=Lax"]) assert.ok(cookies![0]!.includes(attr));
  assert.doesNotMatch(cookies![0]!, /Secure|Domain=/);
  assert.match(state, /^[\w-]{43}$/);
  assert.match(message.code_challenge, /^[\w-]{43}$/);
  assert.notEqual(state, message.code_challenge);
  assert.deepEqual(message, {
    type: "RITA_OAUTH_AUTHORIZE", client_id: env.RITA_CLIENT_ID, redirect_uri: env.APP_BASE_URL + callback,
    response_type: "code", scope: "openid profile email", state,
    code_challenge: message.code_challenge, code_challenge_method: "S256",
  });
  const nonce = /<script nonce="([\w-]+)">/.exec(response.text)?.[1];
  assert.ok(nonce);
  assert.ok(response.headers["content-security-policy"]!.includes("script-src 'nonce-" + nonce + "'"));
  assert.equal(response.text.split("ReactNativeWebView.postMessage").length, 2);
  const result = await get(query(state)).set("Cookie", key).expect(200);
  assert.match(result.text, /Mã mô phỏng qua HTTP/);
  assert.match(result.text, /chưa tạo phiên đăng nhập/);
  for (const raw of [state, code, message.code_challenge]) assert.ok(!result.text.includes(raw));
  assert.doesNotMatch(result.text, /<script/);
  assert.match(String(result.headers["set-cookie"]), /webview_attempt=;.*Expires=Thu, 01 Jan 1970/);
  for (const page of [response, result]) {
    assert.equal(page.headers.location, undefined);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.equal(page.headers["referrer-policy"], "no-referrer");
    assert.match(page.headers["content-security-policy"]!, /default-src 'none'.*frame-ancestors 'none'/);
    assert.doesNotMatch(page.text, /fictional-secret|code_verifier|webview_project_id|\/assets\/|\/api\/session/);
    assert.ok(!page.text.includes(key.split("=")[1]!));
  }
  await get(query(state)).set("Cookie", key).expect(400);
  await get("/api/me").set("Cookie", key).expect(401);
  assert.equal(calls(), 0);
  assert.equal(writes(), 0);
});

test("HTTPS in both uses the web client and Secure cookie behind the loopback proxy", async () => {
  const { begin, get, app, calls, writes } = fixture({
    EXAMPLE_MODE: "both", RITA_MOBILE_CLIENT_ID: "mobile-client", NODE_ENV: "test",
    APP_BASE_URL: "https://demo.example.test:443", RITA_API_URL: "https://id.example.test/api",
  });
  await request(app).get(start).set("Host", "demo.example.test").expect(404);
  const { key, message, response, state } = await begin();
  assert.match(key, /^__Host-rita_example\.webview_attempt=/);
  assert.match(String(response.headers["set-cookie"]), /; Secure;/);
  assert.equal(message.client_id, "web-client");
  assert.equal(message.redirect_uri, "https://demo.example.test" + callback);
  await get(query(state)).set("Cookie", key.replace("__Host-", "")).expect(400);
  const receipt = await get(query(state)).set("Cookie", key).expect(200);
  assert.match(receipt.text, /Xác thực thành công/);
  assert.match(String(receipt.headers["set-cookie"]), /__Host-rita_example\.webview_attempt=;.*Secure/);
  assert.equal(calls(), 1);
  assert.equal(writes(), 1);
  assert.doesNotMatch(receipt.text, /private-local-id|demo@example.test/);
});

test("HTTPS exchange requires an HTTPS API or explicit development loopback", async () => {
  const APP_BASE_URL = "https://demo.example.test";
  for (const RITA_API_URL of ["http://172.20.1.2/api", "http://example.test", "http://127.1", "http://localhost.example.test"])
    await fixture({ APP_BASE_URL, RITA_API_URL }).get(start).expect(404);
  for (const NODE_ENV of ["test", undefined])
    await fixture({ APP_BASE_URL, NODE_ENV }).get(start).expect(404);
  await fixture({ APP_BASE_URL, RITA_API_URL: "http://[::1]:4000/api" }).get(start).expect(200);
});

test("callback rejects pollution, foreign cookies and unknown states without consuming a valid attempt", async () => {
  const { begin, get } = fixture();
  const first = await begin();
  const { key, state, message } = await begin();
  assert.notEqual(first.state, state);
  assert.notEqual(first.message.code_challenge, message.code_challenge);
  for (const path of [
    callback, callback + "?code=" + code, callback + "?state=" + state, query(first.state), query("bad"),
    query(state) + "&state=" + state, query(state) + "&code=" + code, query(state) + "&extra=1",
    query(state).replace(code, code.toUpperCase()), query(state).replace(code, "short"), query(state) + "&",
  ]) {
    const error = await get(path).set("Cookie", key).expect(400);
    assert.equal(error.headers["set-cookie"], undefined);
    assert.ok(!error.text.includes(state) && !error.text.includes(code));
  }
  for (const invalid of ["", "rita_example.key=" + key.split("=")[1], key + "; " + key, first.key, key + "x"])
    await get(query(state)).set("Cookie", invalid).expect(400);
  await get(query(state)).set("Cookie", key).set("Authorization", "Bearer dummy").expect(400);
  await get(query(state)).set("Cookie", key).set("Host", "other.test").expect(404);
  const statuses = await Promise.all([1, 2].map(async () => (await get(query(state)).set("Cookie", key)).status));
  assert.deepEqual(statuses.sort(), [200, 400]);
  await get(query(first.state)).set("Cookie", first.key).expect(200);
});

test("restart supersedes only the current cookie, expiration occurs at ten minutes", async () => {
  const { begin, get, advance } = fixture();
  const old = await begin();
  const current = await begin(old.key);
  assert.notEqual(current.key, old.key);
  await get(query(old.state)).set("Cookie", old.key).expect(400);
  await get(query(old.state)).set("Cookie", current.key).expect(400);
  advance(600_000);
  await get(query(current.state)).set("Cookie", current.key).expect(400);
  const fresh = await begin();
  advance(599_999);
  await get(query(fresh.state)).set("Cookie", fresh.key).expect(200);
});

test("capacity is bounded and frees expired attempts without affecting browser sessions", async () => {
  const { begin, get, advance } = fixture();
  const first = await begin();
  for (let i = 1; i < 128; i++) await get(start).expect(200);
  const busy = await get(start).expect(503);
  assert.equal(busy.headers["set-cookie"], undefined);
  await begin(first.key);
  await get("/api/session").expect(200);
  advance(600_000);
  await begin();
});

test("only supported origins enable WebView, reserved paths never serve SPA or create cookies", async () => {
  for (const raw of ["localhost", "127.0.0.1:80", "[::1]:3003", "10.0.0.1:1", "172.31.0.1:65535", "192.168.1.1"])
    await fixture({ APP_BASE_URL: "http://" + raw }).get(start).expect(200);
  for (const APP_BASE_URL of ["http://8.8.8.8", "http://example.test", "http://172.32.1.1",
    "http://172.15.255.255", "http://127.1", "http://0x7f000001", "http://010.0.0.1",
    "http://localhost:03003", "http://localhost:0", "https://example.test:444", "http://localhost?"])
    await fixture({ APP_BASE_URL }).get(start).expect(404);
  for (const overrides of [{ NODE_ENV: undefined }, { NODE_ENV: "test" }, { RITA_CLIENT_ID: "bad client" }]) {
    const disabled = fixture(overrides);
    await disabled.get(start).expect(404);
    await disabled.get("/deep-link").expect(200);
  }
  const mobile = createApp(readConfig({ EXAMPLE_MODE: "mobile", RITA_MOBILE_CLIENT_ID: "native" }));
  for (const path of [start, callback]) await request(mobile).get(path).expect(404);
  const { get, app } = fixture();
  for (const path of ["/sso/mobile", "/sso/mobile/unknown", start + "/"]) {
    const result = await get(path).set("Cookie", "rita_example.sid=old").expect(404, { error: "not_found" });
    assert.equal(result.headers["set-cookie"], undefined);
  }
  await get(start).set("Host", "172.16.6.50:3004").expect(404);
  await get(start).set("Origin", "https://other.test").expect(404);
  await get(start + "?token=bad").expect(400);
  await get(start).set("Authorization", "Bearer dummy").expect(400);
  await request(app).post(start).set("Host", host).expect(404);
  await request(app).head(start).set("Host", host).expect(404);
});

test("script injection in a printable client ID remains data", async () => {
  const id = "</script><script>alert(1)</script>";
  const { response, message } = await fixture({ RITA_CLIENT_ID: id }).begin();
  assert.equal(message.client_id, id);
  assert.ok(!response.text.includes(id));
  assert.equal(response.text.split("</script>").length, 2);
});

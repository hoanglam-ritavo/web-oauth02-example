import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createApp } from "../dist/app.js";
import { readConfig } from "../dist/config.js";

// Chromium treats loopback as trustworthy for Secure cookies. Simulate only
// the TLS terminator, the upstream identity and the snapshot in this UI test.
export async function checkWebViewSession({ command, evaluate, waitFor, webview }) {
  const origin = "https://x.example.test";
  const config = readConfig({
    EXAMPLE_MODE: process.env.SMOKE_EXAMPLE_MODE ?? "web",
    APP_BASE_URL: origin, RITA_API_URL: "https://id.example.test/api",
    RITA_CLIENT_ID: "web-test", RITA_CLIENT_SECRET: "test-secret",
    RITA_MOBILE_CLIENT_ID: "mobile-test", WEBVIEW_LOCAL_SESSION_ENABLED: "true",
  });
  let now = Date.now(), refreshes = 0;
  const profile = { name: "Test <b>Employee</b>", email: "example@example.test", employee_id: "TEST-01", active: true };
  const app = createApp(config, {
    now: () => now,
    oauth: { exchangeWebView: async () => profile },
    snapshots: { syncVerifiedEmployee: () => ({ snapshotId: "one" }), findById: () => profile },
  });
  const server = createServer((req, res) => {
    if (req.headers.host !== new URL(local).host) return res.writeHead(400).end();
    req.headers.host = new URL(origin).host;
    req.headers["x-forwarded-proto"] = "https";
    if (req.headers.origin === local) req.headers.origin = origin;
    if (req.url === "/sso/mobile/api/refresh") refreshes++;
    app(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port;
  const run = expr => evaluate(expr, webview);
  const wait = expr => waitFor(expr, webview);
  const navigate = path => command("Page.navigate", { url: local + path }, webview);
  const pair = async () => (await command("Network.getCookies", { urls: [local] })).cookies
    .filter(c => c.name.startsWith("__Host-rita_example.wv_"));
  async function login() {
    await navigate("/sso/mobile/start");
    await wait("window.messages?.length === 1");
    const { state } = JSON.parse(await run("window.messages[0]"));
    await navigate("/sso/mobile/callback?code=" + "ab".repeat(16) + "&state=" + state);
    await wait('document.querySelector("#profile")?.hidden === false');
    assert.equal(await run("location.pathname + location.search"), "/sso/mobile/app");
    assert.equal(await run('document.querySelector("#name").textContent'), profile.name);
    assert.equal(await run('document.querySelector("#email").textContent'), "e***@example.test");
    assert.equal(await run('!!document.querySelector("#name b")'), false);
    assert.equal(await run('document.cookie.includes("wv_")'), false);
    assert.deepEqual(await run('Object.keys(sessionStorage)'), ["rita.webview.launch"]);
    assert.equal(await run('localStorage.length'), 0);
    const cookies = await pair();
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every(c => c.secure && c.httpOnly && c.sameSite === "Lax"));
  }
  try {
    await login();
    now += 901000;
    await run('document.getElementById("private").click()');
    await wait('document.getElementById("result").textContent.includes("API riêng")');
    assert.equal(refreshes, 1);
    await run('document.getElementById("refresh").click()');
    await wait('document.getElementById("result").textContent.includes("Đã làm mới")');
    assert.equal(refreshes, 2);
    await run('document.getElementById("logout").click()');
    await wait('document.getElementById("status").textContent.includes("Đã đăng xuất")');
    assert.equal((await pair()).length, 0);
    assert.equal(await run('document.getElementById("name").textContent'), "");
    await login();
    await run('window.dispatchEvent(new Event("rita-webview-close"))');
    await wait('document.getElementById("status").textContent.includes("Đã đăng xuất")');
    assert.equal((await pair()).length, 0);
    await login();
    // Lose only the refresh response after C has already rotated the pair.
    await run(`(() => {
      const send = window.fetch;
      window.fetch = async (...args) => {
        const result = await send(...args);
        if (args[0].endsWith("/refresh")) throw new TypeError("Simulated interrupted response");
        return result;
      };
      document.getElementById("refresh").click();
    })()`);
    await wait('document.getElementById("status").textContent.includes("mở lại")');
    assert.equal(refreshes, 3);
    assert.equal(await run('document.getElementById("profile").hidden'), true);
    assert.equal(await run('document.getElementById("email").textContent'), "");
    assert.equal(await run('sessionStorage.length'), 0);
    await login();
    now += 28800000;
    await run('document.getElementById("private").click()');
    await wait('document.getElementById("status").textContent.includes("mở lại")');
    assert.equal(refreshes, 3);
    assert.equal(await run('document.getElementById("name").textContent'), "");
    console.log("WebView session smoke passed with simulated TLS termination on loopback.");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

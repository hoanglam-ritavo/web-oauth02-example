(() => {
  "use strict";
  const element = id => document.getElementById(id);
  const text = (id, value) => { element(id).textContent = value; };
  const key = "rita.webview.launch";
  const reopen = "Vui lòng quay lại và mở lại ứng dụng X.";
  let launch, session, rotation, expiryTimer, closed = false;

  async function request(path, post = false) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("/sso/mobile/api/" + path, {
        method: post ? "POST" : "GET",
        headers: {
          "X-WebView-Launch": launch,
          ...(post && { "X-CSRF-Token": session.csrf, "Content-Type": "application/json" }),
        },
        body: post ? "{}" : undefined,
        credentials: "same-origin", mode: "same-origin", redirect: "error",
        cache: "no-store", keepalive: path === "logout", signal: controller.signal,
      });
      if (response.status === 403 || (response.status === 401 && post)) throw new Error("invalid");
      const body = await response.json().catch(() => {
        throw new Error(response.status === 401 ? "invalid" : "temporary");
      });
      if (!response.ok) throw new Error(response.status === 401 && body.error === "access_expired"
        ? "expired" : response.status >= 500 ? "temporary" : "invalid");
      return body;
    } finally {
      clearTimeout(timeout);
    }
  }

  function end(message) {
    closed = true;
    clearTimeout(expiryTimer);
    element("profile").hidden = element("logout").hidden = element("retry").hidden = true;
    for (const field of ["name", "email", "employee", "expiry", "access", "result"]) text(field, "");
    element("status").className = "";
    text("status", message);
    try {
      if (sessionStorage.getItem(key) === launch) sessionStorage.removeItem(key);
    } catch { /* Storage was disabled. */ }
  }

  function setSession(value) {
    if (closed) return;
    session = value;
    const format = time => new Date(time).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "medium" });
    text("access", format(value.accessExpiresAt));
    text("expiry", format(value.expiresAt));
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => end(reopen), Math.max(0, value.expiresAt - Date.now()));
    element("logout").hidden = false;
  }

  function refresh() {
    if (!rotation) {
      rotation = request("refresh", true).then(setSession).catch(() => {
        if (!closed) end("Không thể xác nhận phiên. " + reopen);
        throw new Error("invalid");
      }).finally(() => { rotation = undefined; });
    }
    return rotation;
  }

  async function read(path) {
    const previous = session;
    try { return await request(path); }
    catch (error) {
      if (closed || error.message !== "expired") throw error;
      if (session === previous) await refresh();
      if (!closed) return request(path);
    }
  }

  async function run(action) {
    if (closed) return;
    const button = element(action);
    button.disabled = true;
    text("result", "Đang xử lý…");
    try {
      if (action === "retry") {
        if (!session) setSession(await request("session"));
        if (closed) return;
        const me = await read("me");
        if (closed) return;
        text("name", me.name);
        text("email", me.maskedEmail);
        text("employee", me.employee_id || "Chưa có");
        element("status").className = "ready";
        text("status", "Đã đăng nhập · Đang hoạt động");
        element("retry").hidden = true;
        element("profile").hidden = false;
        text("result", "");
      } else if (action === "refresh") {
        await refresh();
        if (!closed) text("result", "Đã làm mới quyền truy cập.");
      } else {
        const result = await read("private/example");
        if (!closed) text("result", result.message);
      }
    } catch (error) {
      if (closed) return;
      if (["invalid", "expired"].includes(error.message)) return end(reopen);
      if (action === "retry") {
        element("retry").hidden = false;
        text("status", "Chưa tải được hồ sơ.");
      }
      text("result", "Kết nối tạm thời bị gián đoạn. Vui lòng thử lại.");
    } finally { button.disabled = false; }
  }

  async function logout() {
    if (closed) return;
    end("Đang đăng xuất…");
    try {
      if (rotation) await rotation;
      if (!session) session = await request("session");
      await request("logout", true);
      text("status", "Đã đăng xuất khỏi X. Dùng nút Quay lại để rời màn hình.");
    } catch {
      text("status", "Chưa xác nhận được đăng xuất. " + reopen);
    }
  }

  for (const id of ["retry", "private", "refresh"]) element(id).onclick = () => run(id);
  element("logout").onclick = logout;
  window.addEventListener("rita-webview-close", logout);
  window.addEventListener("pagehide", logout);
  try { launch = sessionStorage.getItem(key); } catch { /* Fail closed. */ }
  if (launch && /^[\w-]{43}$/.test(launch)) void run("retry");
  else end(reopen);
})();

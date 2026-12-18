import type { Response } from "express";
import { random } from "../auth/security.js";

const pages = {
  start: {
    status: 200, title: "Đang kết nối với Rita Võ ID…",
    detail: "Hãy xác nhận yêu cầu trong ứng dụng nếu được hỏi.",
  },
  http: {
    status: 200, title: "Đã nhận callback thử nghiệm",
    detail: "Cookie và state khớp với lượt mở này. Mã mô phỏng qua HTTP đúng định dạng và không thể đổi lấy token.",
  },
  verified: {
    status: 200, title: "Xác thực thành công",
    detail: "Rita Võ ID đã xác nhận danh tính của bạn.",
  },
  syncFailed: {
    status: 200, title: "Chưa thể đồng bộ hồ sơ",
    detail: "Không thể lưu thông tin tài khoản vào hệ thống. Vui lòng quay lại mục Ứng dụng trong Rita Võ ID và mở lại dự án để thử lại.",
  },
  rejected: {
    status: 200, title: "Xác thực thất bại",
    detail: "Không thể xác nhận tài khoản nhân viên. Hãy quay lại mục Ứng dụng và mở lại dự án.",
  },
  unavailable: {
    status: 200, title: "Tạm thời không thể xác thực",
    detail: "Không thể hoàn tất kết nối với Rita Võ ID. Hãy thử lại sau từ mục Ứng dụng.",
  },
  warning: {
    status: 200, title: "Chưa xác nhận được việc thu hồi quyền truy cập",
    detail: "Lượt thử đã kết thúc. Dự án chưa tạo phiên đăng nhập. Hãy quay lại mục Ứng dụng.",
  },
  invalid: {
    status: 400, title: "Lượt thử không hợp lệ hoặc đã hết hạn",
    detail: "Quay lại mục Ứng dụng trong Rita Võ ID và mở lại dự án để thử lại.",
  },
  busy: {
    status: 503, title: "Đang có nhiều lượt thử",
    detail: "Vui lòng đợi ít phút rồi mở lại dự án từ mục Ứng dụng trong Rita Võ ID.",
  },
};

type Page = Exclude<keyof typeof pages, "start" | "verified">
  | { kind: "start"; message: string; launchId?: string }
  | { kind: "verified"; identity: { name: string; maskedEmail: string } };

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function renderPage(res: Response, page: Page) {
  const kind = typeof page === "string" ? page : page.kind;
  const message = typeof page !== "string" && page.kind === "start" ? page.message : undefined;
  const launchId = typeof page !== "string" && page.kind === "start" ? page.launchId : undefined;
  const profile = typeof page !== "string" && page.kind === "verified" ? `
    <dl>
      <dt>Họ và tên</dt><dd>${escapeText(page.identity.name)}</dd>
      <dt>Email</dt><dd>${escapeText(page.identity.maskedEmail)}</dd>
    </dl>
    <strong>● Tài khoản đang hoạt động</strong>` : "";
  const { status, title, detail } = pages[kind];
  const receipt = kind === "http" || kind === "verified";
  const nonce = random();
  res.set({
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": [
      "default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
      "style-src 'nonce-" + nonce + "'", message ? "script-src 'nonce-" + nonce + "'" : "script-src 'none'",
    ].join("; "),
  });

  // Embed a JS string literal. A client ID containing </script> must stay data.
  const bridge = message ? `<script nonce="${nonce}">
    window.addEventListener("load", function () {
      try {
        ${launchId ? 'sessionStorage.setItem("rita.webview.launch", ' + JSON.stringify(launchId) + ');' : ""}
        window.ReactNativeWebView.postMessage(${JSON.stringify(message).replaceAll("<", "\\u003c")});
      } catch {
        document.querySelector("h1").textContent = "Mở dự án từ Rita Võ ID";
        document.querySelector("p").textContent = "Trong ứng dụng Rita Võ ID, vào mục Ứng dụng và chọn dự án để bắt đầu thử nghiệm WebView.";
      }
    }, { once: true });
  </script>` : "";

  res.status(status).type("html").send(`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px;
      background: #f3f6fb; color: #142b4b; font: 1rem/1.6 system-ui, sans-serif }
    main { width: min(100%, 27rem); padding: clamp(20px, 6vw, 32px); border: 1px solid #dce4ef;
      background: white; border-radius: 20px; box-shadow: 0 12px 32px #16305a0c }
    header { display: flex; align-items: center; gap: 10px; font-weight: 650; font-size: .875rem }
    span { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%;
      color: white; background: ${receipt ? "#087456" : kind === "start" ? "#2358a5" : "#ae4616"} }
    h1 { margin: 24px 0 12px; font-size: 1.5rem; line-height: 1.3 }
    p { margin: 0; color: #42536a }
    dl { margin: 20px 0 14px; padding: 16px; border-radius: 12px; background: #f3f6fb }
    dt { color: #42536a; font-size: .85rem }
    dd { margin: 0; font-weight: 600; overflow-wrap: anywhere }
    dd + dt { margin-top: 12px }
    strong { color: #087456; font-size: .9rem }
    footer { margin-top: 22px; border-top: 1px solid #e2e8f0; padding-top: 16px; font-size: .9rem }
  </style>
</head>
<body>
  <main>
    <header><span aria-hidden="true">${receipt ? "✓" : kind === "start" ? "…" : "!"}</span>Rita Võ ID · WebView</header>
    <h1>${title}</h1>
    <p>${detail}</p>
    ${profile}
    ${receipt ? "<footer>Thử nghiệm đã kết thúc. Dự án chưa tạo phiên đăng nhập. Bạn có thể quay lại mục Ứng dụng.</footer>" : ""}
  </main>
  ${bridge}
</body>
</html>`);
}

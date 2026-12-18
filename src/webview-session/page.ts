export const appPage = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Phiên đăng nhập X</title>
  <link rel="stylesheet" href="/assets/webview/app.css">
  <script defer src="/assets/webview/app.js"></script>
</head>
<body>
  <main>
    <header><span aria-hidden="true">X</span>Ứng dụng X</header>
    <section>
      <p id="status" role="status">Đang xác thực phiên…</p>
      <div id="profile" hidden>
        <h1 id="name"></h1>
        <p id="email"></p>
        <dl>
          <div><dt>Mã nhân viên</dt><dd id="employee"></dd></div>
          <div><dt>Quyền truy cập đến</dt><dd id="access"></dd></div>
          <div><dt>Phiên kết thúc lúc</dt><dd id="expiry"></dd></div>
        </dl>
        <button id="private">Kiểm tra API riêng</button>
        <button id="refresh">Làm mới phiên</button>
      </div>
      <p id="result" role="status"></p>
      <button id="retry" hidden>Thử tải lại</button>
      <button id="logout" hidden>Đăng xuất khỏi X</button>
    </section>
    <footer>Đăng nhập qua Rita Võ ID</footer>
  </main>
</body>
</html>`;

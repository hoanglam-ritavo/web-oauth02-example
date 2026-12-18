# Rita ID WebView receipt (Phase 1.1)

[Flow index](../README.md) · [Web profile](../../deployment.md#web-profile) · [Tests](../../../test/webview.test.ts)

Open the example from **Ứng dụng** in Rita Võ ID Mobile. Express serves both the external backend
and two standalone pages in the same WebView. This test ends with a receipt. A receipt cannot prove
who signed in or that Rita ID issued the code. The example skips token exchange, userinfo, profile
snapshots and application login. Existing web sessions stay unchanged.

## Isolated LAN setup

Use a disposable Rita ID development environment with a fictional employee and project.
HTTP exposes traffic on the network. Use an isolated LAN and test data only.

1. Set `NODE_ENV=development` explicitly on the Rita ID backend and restart it. Check that the project
   configuration allows HTTP WebView. Use project status `PRODUCTION` in this isolated environment for
   visibility in Applications. That status is separate from the server environment.
2. Link the existing **confidential web client** to the project. Enable `authorization_code` and
   `openid profile email`. Preserve the ordinary web callback and any existing refresh grant.
   Add the WebView callback as a second exact redirect URI. Keep the two paths distinct.
3. Use these example values, replacing the IP consistently with the computer's reachable LAN address.

| Setting | Example |
| --- | --- |
| Project WebView login URL | `http://172.16.6.50:3003/sso/mobile/start` |
| Additional redirect URI | `http://172.16.6.50:3003/sso/mobile/callback` |
| Existing local browser redirect URI | `http://localhost:3003/auth/callback` |

4. Follow the [web profile setup](../../deployment.md#web-profile) to create a local `.web.env`
   from `.web.env.example`. Set `RITA_CLIENT_ID` and `RITA_CLIENT_SECRET` to the confidential test
   credentials on the server. Keep the secret out of the client and logs. Set the following values
   and run `npm run dev:web` from this repository. Process variables override the file.

```dotenv
EXAMPLE_MODE=web
NODE_ENV=development
HOST=172.16.6.50
PORT=3003
APP_BASE_URL=http://172.16.6.50:3003
```

5. Use a development or preview Rita ID Mobile installation pointing to the same isolated backend.
   On iOS keep the Rita ID API on HTTPS. Select the project in Applications, check the destination,
   acknowledge the HTTP warning and approve consent. Expect **Đã nhận callback thử nghiệm**.
   Rita ID returns a simulated, non-redeemable code over HTTP. Reopen the project for a fresh attempt.

`HOST` binds the listener. `APP_BASE_URL` defines the public origin and both callback URLs generated
by this process. HTTP WebView accepts localhost, 127.0.0.1, [::1] and canonical decimal IPv4 in
10/8, 172.16/12 or 192.168/16, with port 1–65535 (default 80). For IPv6 bind `HOST=::1`.
Loopback on a phone reaches the phone, so use forwarding or the computer's LAN address.
Opening the start page in a regular browser displays instructions because the native bridge is absent.

The LAN HTTP exception is specific to this WebView test. For ordinary browser login restore
the registered loopback origin, or use HTTPS to test both flows together. Remove test URLs after use.

## HTTPS demo

Use a device-trusted HTTPS origin on port 443, for example `https://project.example.test`.
Set that origin as `APP_BASE_URL`, configure a loopback TLS proxy preserving Host and setting
`X-Forwarded-Proto: https`, and register both `/auth/callback` and `/sso/mobile/callback`
on that origin. Set the project start URL to the same origin plus `/sso/mobile/start`.
Keep query strings, cookies and request headers out of proxy logs. The demo remains single-process
and rejects `NODE_ENV=production`. HTTPS may deliver a real code. This phase deliberately leaves it
unredeemed. The receipt reads **Đã nhận callback qua HTTPS**.

## Protocol and failure handling

- The web and both modes reserve `/sso/mobile`. Mobile-only serves the separate public-client API.
- `GET /sso/mobile/start` accepts no query or Authorization header. It sets a separate host-only,
  HttpOnly, SameSite=Lax cookie at path / for 600 seconds. HTTP uses `rita_example.webview_attempt`.
  HTTPS uses `__Host-rita_example.webview_attempt` with Secure.
- The page sends one JSON string via `window.ReactNativeWebView.postMessage`. It includes
  `type=RITA_OAUTH_AUTHORIZE`, `client_id`, `redirect_uri`, `response_type=code`,
  `scope=openid profile email`, `state`, `code_challenge` and `code_challenge_method=S256`.
  The verifier stays on the server. Rita ID Mobile adds `webview_project_id` and authorizes natively.
- The same WebView loads `GET /sso/mobile/callback` with exactly one `code` (32 lowercase hex
  characters) and one `state` (43 Base64URL characters). The server checks cookie and state,
  consumes the attempt and clears its temporary cookie. The receipt contains no raw callback values,
  profile, redirect or external assets.
- Missing, expired, superseded or repeated attempts return 400. Unsupported origins, modes and paths
  return 404. At 128 pending attempts a new visitor receives 503. The native app may show its own
  error screen. Return to Applications to retry. Restarting the example discards all pending attempts.

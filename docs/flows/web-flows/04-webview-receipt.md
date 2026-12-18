# Rita ID WebView employee verification, snapshots and local sessions

[Flow index](../README.md) · [Web profile](../../deployment.md#web-profile) · [Routes](../../../test/webview.test.ts) · [Identity tests](../../../test/webview-identity.test.ts)

Open the example from **Ứng dụng** in Rita Võ ID Mobile. Express serves both the external backend
and standalone pages in the same WebView. HTTPS automatically verifies the employee through
Rita ID and syncs a minimal employee profile in SQLite. HTTP development URLs retain the Phase 1.1
simulated receipt without database access. HTTPS can also start a local session. Existing browser sessions stay unchanged.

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

### Troubleshooting LAN startup

`npm run dev` reads `.env`. The `npm run dev:web` profile reads `.web.env`.
Process variables take precedence over either file. Restart the active process after editing
its settings. In development check the listening address, public origin, mode, start URL
and callback printed on startup. Warnings do not change which hosts are allowed.

- If the LAN health request fails, check the actual listener and network reachability.
  A loopback-only bind cannot serve the computer's LAN IP.
- If `/health` returns 200 and `/sso/mobile/start` returns 404, compare the exact request
  scheme, hostname and port with `APP_BASE_URL`. Check web/both mode and the WebView
  eligibility warnings. Health alone does not verify the WebView host check.
- Test the start URL without parameters. Expect HTTP 200. Register the generated callback
  on the confidential client. Opening the callback directly without a pending attempt,
  code and state results in HTTP 400.

The LAN HTTP exception is specific to this WebView test. For ordinary browser login restore
the registered loopback origin, or use HTTPS to test both flows together. Remove test URLs after use.

## HTTPS employee verification

Use a device-trusted HTTPS origin on port 443, for example `https://project.example.test`.
Set that origin as `APP_BASE_URL`, configure a loopback TLS proxy preserving Host and setting
`X-Forwarded-Proto: https`, and register both `/auth/callback` and `/sso/mobile/callback`
on that origin. Set the project start URL to the same origin plus `/sso/mobile/start`.
Keep query strings, cookies and request headers out of proxy logs. The demo remains single-process
and rejects `NODE_ENV=production`. Keep both callback URLs registered on the same confidential
client with the authorization code grant and `openid profile email` scopes.

Configure `RITA_API_URL` as the HTTPS base URL of the same isolated Rita ID environment used by
the app. Only explicit `NODE_ENV=development` permits HTTP to a local API on localhost, 127.0.0.1
or [::1]. A base path such as `/api` is preserved for all provider requests. An unsupported
API origin disables HTTPS WebView routes with 404. Verification and snapshot sync require no additional switch.

1. Open the project from Applications and confirm consent if requested. The server consumes
   the matching attempt before exchanging its code with the PKCE verifier and WebView redirect URI.
2. The server checks the RS256 JWT against `/.well-known/jwks.json`, including client audience,
   purpose, expiry and signed scopes. It calls `GET /auth/oauth/userinfo` with that access token.
   The returned `_id` must equal JWT `sub`. The profile must be an active employee.
3. If a refresh token was returned, the server calls `POST /auth/oauth/revoke` once, even after
   verification errors. A successful response acknowledges the request. Access JWTs may remain
   valid until expiry. The example keeps no tokens for retries or subsequent login.
4. The server syncs the snapshot once verification and any required revocation have succeeded.
   A failed write hides the profile and shows **Chưa thể đồng bộ hồ sơ**. Reopen the project to try again.
5. By default expect **Xác thực thành công**, the employee name and a masked email such as
   `n***@example.test`. The server renders only those display fields. A different employee
   opening the project starts a new attempt, independent of any previous browser identity.

Token exchange, JWKS, userinfo and revocation each have a ten-second timeout. An exchange timeout
can leave an unknown grant at Rita ID. Reopen the project for a fresh attempt. Never replay a code.

## Local WebView session

Phase 3 is opt-in. First use a Rita ID Mobile version that accepts a redirect from the exact
HTTPS callback to the same origin's `/sso/mobile/app`. On the web process set
`WEBVIEW_LOCAL_SESSION_ENABLED=true` in its active environment (`.web.env` for `dev:web`).
Restart the single process. Keep the same client, start URL and callback registration.
The app page is never an OAuth redirect URI. HTTP remains receipt-only even with the flag on.
The default false setting preserves Phase 2.2 on HTTPS. No changes are needed in Rita ID or the portal.

1. Open the project from Applications. Start invalidates the previous local session identified by
   this cookie jar and sets a new temporary cookie. The start page records a random launch marker
   in `sessionStorage` under `rita.webview.launch`. Only the usual OAuth request crosses the bridge.
2. After verification, upstream refresh revocation when required and SQLite commit, the callback
   sets two Secure, HttpOnly, SameSite=Lax, host-only cookies at path /,
   `__Host-rita_example.wv_access` and `__Host-rita_example.wv_refresh`.
   A 303 opens `/sso/mobile/app` in the same WebView. No credentials travel in the redirect.
3. The page sends `X-WebView-Launch` on all calls under `/sso/mobile/api`. GET `session`
   returns absolute deadlines in epoch milliseconds and a CSRF token held in memory. GET `me`
   shows the name, masked email, employee code and active status from the current snapshot.
   **Kiểm tra API riêng** calls GET `private/example`. The page has no access to the cookies.
4. **Làm mới phiên** posts to `refresh`. Both cookies rotate together and the initial absolute
   expiry remains fixed. An access-expired read shares one pending refresh and retries once.
   Replaying a spent refresh with valid launch and CSRF context ends that session.
   POST requests require the exact Origin, `X-CSRF-Token` and a JSON object `{}`.
   A failed or uncertain refresh hides the profile and requires reopening the project.
5. **Đăng xuất khỏi X** posts to `logout`, clears just this pair and leaves the signed-out page
   visible. Use the native Back control to leave. Leaving the page or receiving the native
   `rita-webview-close` event also attempts logout. Network failure or sudden termination can
   prevent cleanup. A fresh launch always requires authorization again. Test switching employees
   on the same device as well as independent devices.

Local access defaults to 15 minutes and the absolute lifetime to 8 hours. See the
[configuration table](../../../README.md) for overrides. Capacity defaults to 1000 live sessions.
A full store returns 503 without issuing a pair. Restart invalidates all sessions and keeps SQLite.
Eligibility is checked against the local snapshot. Changes at Rita ID while X is open do not
push immediate revocation to X.

## Employee snapshots

Only HTTPS WebView callbacks write to `employee_profile_snapshots`. The example stores the current
record for each verified employee. Browser login and native bearer APIs do not sync this table.

| Column | Meaning |
| --- | --- |
| `id` | Stable local UUID generated on first insert |
| `rita_user_id` | Unique verified Rita ID subject, equal to UserInfo `_id` |
| `name`, `email` | Employee name and full email, trimmed on the server |
| `employee_id` | Nullable text, preserving leading zeros |
| `active` | Integer 0 or 1 from the last successful check. Only active employees pass verification |
| `created_at` | First successful sync, UTC ISO 8601 |
| `updated_at` | Creation or last profile change, UTC ISO 8601 |
| `last_synced_at` | Last successful sync, including unchanged profiles, UTC ISO 8601 |

Email and employee code can change or be shared. Only the Rita ID UUID identifies a row.
No background task updates inactive employees. Always verify with Rita ID before using an identity.
No credentials, raw UserInfo, phone, avatar, position or historical versions are saved.

The default file is `data/webview-snapshots.sqlite` in the project root. It contains personal
information including the full email. Use fictional data in a private directory and a distinct
`WEBVIEW_SNAPSHOT_DB_PATH` for each environment. The file persists after restart and logout.
The demo has no automatic expiry. Protect backups and remove disposable test files after shutdown
in accordance with your retention policy. Git ignores the default directory and SQLite files.

For a read-only check after a successful test, open the configured file in a SQLite client in
read-only mode. Compare the counts and timestamps before and after reopening the same project.

```sql
PRAGMA user_version;
SELECT count(*) AS employees, count(DISTINCT rita_user_id) AS identities
FROM employee_profile_snapshots;
SELECT created_at, updated_at, last_synced_at
FROM employee_profile_snapshots
ORDER BY last_synced_at DESC LIMIT 5;
```

Expect version 1 and equal counts. Opening the same unchanged account again advances only
`last_synced_at`. Snapshot IDs and sync outcomes stay server-side. No snapshot endpoint is exposed.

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
  consumes the attempt and clears its temporary cookie. Only enabled Phase 3 success redirects.
  Other outcomes finish inline without raw callback values in the response.
- After successful correlation, inline results normally use HTTP 200 so the app can display it inline.
  Identity rejection and provider outages show separate messages. Unconfirmed refresh revocation
  takes precedence over other outcomes and hides the profile. No raw provider errors are exposed.
- Missing, expired, superseded or repeated attempts return 400. Unsupported origins, modes and paths
  return 404. At 128 pending attempts a new visitor receives 503. The native app may show its own
  error screen. Return to Applications to retry. Restarting the example discards all pending attempts.

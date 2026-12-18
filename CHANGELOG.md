<p align="center">
  <b>English</b> • <a href="CHANGELOG.fr.md">Français</a>
</p>

# Changelog - OpenWLM

All notable changes to this project are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/).

---

## [2.1.2] - 2026-12-18

### Server update
- Interface only (`src/`): deploy (`npm run build`); no service restart needed, no new APK.

### Fixed
- **Device lock right after key creation**: on an account's very first sign-in (key pair generation), the profile kept the public key as an object; turning device lock on or off afterwards (Options → Security) could fail with a parsing error when the session key was not in memory. The profile now keeps the key and the vault as JSON strings, as the server returns them, reading accepts both forms, and a missing public key gives a clean failure instead of saving incomplete keys.

### Internal
- `LocalDB.getMessages` is typed with the key actually passed (`CryptoKey` or JWK) instead of a forced JWK.

---

## [2.1.1] - 2026-12-17

### Server update
- **Dependencies**: only `package-lock.json` changes on the server side (no route added, WAF rules unchanged): deploy (`npm ci`, `npm run build`) and restart the service. No new APK: the Android app loads the interface from the server.

### Security
- **WebSocket**: `ws` 8.23.3 (GHSA-37g9-w4hg-h9qr, memory exhaustion through automatic pong replies) and `websocket-driver` 0.8.3 (GHSA-pgmr-8h6h-x8vv, memory exhaustion after the Close frame). Non-major updates: axios 1.22, firebase-admin 14.7, Electron 45.8.1, Vite 8.4.4, Capacitor 8.7.1, Playwright 1.66. Production dependencies: 0 known vulnerabilities.

### Cleanup
- **Ruffle removed**: the app no longer plays Flash (winks are pre-rendered as WebP/WebM). The pre-rendering tool (`npm run winks:prerender`, `npm run ruffle:sync`, `@ruffle-rs/ruffle` dependency) is removed; it remains in the git history (v2.1.0). In production, the `.ruffle/` folder (28 MB) can be deleted.
- **Warning-free lint**: `npm run lint` now fails on any warning (`--max-warnings 0`, checked by CI); the 158 existing warnings are fixed (`any` types, unused variables, justified React hook dependencies).

---

## [2.1.0] - 2026-12-04

### Server update
- **Security review (P1)**: `server/` changed and `engine.io` updated in `package-lock.json` (no route added, WAF rules unchanged): deploy (`npm ci`) and restart the service.
- **Listening interface (`HOST`)**: new optional variable. Behind a cloudflared tunnel or a proxy on the same machine, add **`HOST=127.0.0.1`** to `.env` so that port 3001 is no longer reachable directly from the network (bypassing Cloudflare and its WAF), then restart the service. Unset: all interfaces, as before (needed in Docker); in production the server then warns at startup. `HOST` and `ALLOWED_ORIGINS` documented in `.env.example` and docs/DEPLOYMENT.md (no route change, WAF rules unchanged).
- **Notifications cleared on read**: `server/sockets/messages.js`, `server/routes/push.js` and `server/db.js` changed (new `chat_read` column on `fcm_tokens`, added automatically; no new route, WAF rules unchanged): restart the service. **APK v13** needed for Android notifications to disappear when the conversation is read on another device.

### Security
- **Socket.IO DoS fixed**: `engine.io` 6.6.11 → 6.6.13 (GHSA-v775-f652-7rv6, unhandled upgrade error reachable without signing in).
- **Clearing a conversation**: still erases it on both sides (as the app warns), but only if the other person still has you as a contact and has not blocked you. A blocked or removed user could erase the victim's whole history with them, evidence included. The person who blocked can still clear.
- **Calls: no more ringing loop**: hanging up while it rings (or disconnecting) now imposes the same 10 s delay as a declined call before calling that contact again; at most 3 calls presented per minute to the same contact, and at most 6 call push notifications per minute to the same person (all callers). A contact could make a phone ring ~30 times a minute with "call → hang up → call".
- **Real-time event budget**: 120 events, refilled at 40/s per user (all connections), checked before any database query; a connection that keeps flooding is closed. Rejected events (e.g. towards non-contacts) were not rate-limited and could saturate the server and the logs; message, nudge, wink and call limits are now counted before the contact check, and "Security Alert" log lines are limited to one per minute per user.
- **Per-address limits use the IPv6 /64 prefix**: a /64 (2^64 addresses, usual for a subscriber or a server) bypassed every per-IP limit (targeted account lockout, mass signup, password-hashing CPU exhaustion).
- **Password guesses**: with a session, the vault, keys, password change, key migration and E2EE reset share a single counter (10 per 15 min per account; previously one each, ~40 in total). Server-side password hashing is limited to 2 concurrent computations (queue of 200, then `503 auth_busy`). Documented limits corrected in docs/SECURITY_E2E.md (sign-in: 10 per account and address, 100 per account in total).
- **Dependencies updated** (no major version change): socket.io 4.8.4, express 5.3.0, better-sqlite3 12.11.1, firebase-admin 14.5.1, react 19.3.1, vite 8.4, Capacitor 8.6.3, etc. Production dependencies now have no known vulnerability (`npm audit --omit=dev`: 0; fixes `cross-spawn` and `fast-xml-parser` pulled in by Firebase). Remaining: build tooling only (`electron-builder`).
- **Desktop client on Electron 45** (45.6.0, a line still receiving Chromium security fixes): Electron 42 was no longer supported. No code change needed (the hardened shell uses none of the removed or changed APIs). New minimum requirements of the installers: macOS 13 (Ventura); no more 32-bit Windows build (only x64 was built so far).
- **Profile picture and scene: built-in images only**: the server only accepted values starting with `/assets/`; they are shown to contacts inside a CSS `url(...)`, so a value like `/assets/x), url(https://…` made every contact's app load an external resource (tracking their IP address). Only files from the built-in picture and scene folders are accepted now, and the interface ignores any other value already stored.
- **Cross-origin API requests refused**: requests that change data (POST, PUT, PATCH, DELETE) are refused when they come from another web page (`Origin` header, or `Sec-Fetch-Site`). The session cookie (SameSite=Strict) already stayed home for other sites, but another port or subdomain of the same domain counts as the "same site". The native app and scripts (no such header) are unaffected.
- **Web Push subscriptions: known push services only**: an endpoint must belong to a browser push service (Google, Mozilla, Microsoft, Apple; `PUSH_ENDPOINT_HOSTS` adds others), on port 443, and all its addresses must be public (reserved ranges completed: CGNAT, benchmarking, documentation, NAT64, 6to4, IPv4-mapped written in hex…). The DNS check alone left a "rebinding" window between the check and the sending.
- **File upload authorized before writing to disk**: the recipient and the quota are checked as soon as the file part starts (the form sends `receiverId` first); an upload to a non-contact or over the quota no longer writes its 100 MB first.
- **New caps**: at most 20 simultaneous connections per account (the oldest is closed); WebRTC signals only relayed during a call between the two (ringing or in progress); at most 6 message push notifications per minute from one contact (messages are all delivered); the sending volume budget (24 MB / 10 min) also counts private-mode messages, relayed without being stored.
- **Image preview: raster formats only**: the type comes from the sender; an SVG (which can contain script) is now shown as an ordinary file instead of a preview.
- **Read notifications (Android)**: in private mode, the silent "read" push is only sent when the read position advances.

### Added
- **New interface version detected**: a page already loaded (tab, PWA, Android app kept in memory) kept its old code after a server update (the Help still showed the previous version until the app was restarted). The page now compares its main script with the one served, on return to the foreground, when the connection comes back (service restart), when the network returns and every 30 min. If it differs: a "New version available – Reload" banner; automatic reload only when nothing would be lost (keys remembered on the device, no call, file upload, recording or text being typed — or not signed in yet) and the user is not looking (background, or the moment they come back).

### Fixed
- **White screen when returning to the app** (Android app or PWA, from a notification or the icon): reopened without network, the page came from the service worker's copy made at install time, tied to scripts of a build deleted since; and the server answered a missing script with the HTML page, which the service worker then kept under the script's name. Missing files now get a 404, the page is always revalidated, the offline copy is the last page received (cache `openwlm-v9` purges the bad entries), and the page reloads once — then offers a "Reload" button — if the interface has not started, or after a display error.
- **Android app: incoming calls ring even when the app is in the background**: an app sent to the background often keeps its connection for a few minutes; it confirmed the call, so the server considered it ringing and did not send the call notification, while the hidden page could not ring — the call only showed up when opening the app. The confirmation now says whether the interface is on screen; otherwise the server also wakes the device (native call screen). No APK change.
- **"Your profile could not be saved" shown for no reason**: automatic away / back-online status changes re-sent the whole profile (nickname, personal message, picture, scene); one refused field — or a personal message being typed — made the change fail and showed the warning while the user had changed nothing. Only the changed field is sent now, and automatic status changes no longer warn.
- **Clicking a notification opens the conversation**: Web Push notifications (PWA, browser) lost the sender (`senderId: 0`), so clicking only brought the window to the front. The click now targets the main window (or the desktop client's detached window for that conversation), and opens the app directly on the conversation when it is closed. Sign-in and incoming-call notifications open the contact's conversation too. The `?chat=` parameter is removed after use (a reload no longer reopens that conversation).
- **Android app: no second sound when opening the app after a notification**: the page also played its own message / nudge sound — at once when its connection was still open in the background, delayed until the WebView resumed, or when catching up on missed messages on return — on top of the Android notification. When the native notification rings (FCM token registered, Firebase configured on the server), the page no longer plays these sounds in the background or during the catch-up right after returning to the app. No APK change.
- **Notifications removed once the conversation is read**: reading a conversation closes its notifications (system, Android app, in-app toasts) on this device, and on the account's other devices: open pages via Socket.IO, Android phones in the background via a silent FCM message (APK v13+ only, older APKs would have shown it as a message). Browsers in the background keep theirs (a browser Push must always display a notification).

## [2.0.1] - 2026-11-04

### Server update
- **Security review of 2.0.0**: `server/index.js` (local origins) and `server/routes/users.js` changed, no new route (WAF rules unchanged): restart the service. **Production servers reached from a local origin other than their own page** (another port of `localhost` / `127.0.0.1`) must now list it in `ALLOWED_ORIGINS`.

### Fixed
- **Local origins in production**: `http://localhost:*` and `http://127.0.0.1:*` (any port) were accepted for CORS and Socket.IO even in production; combined with the `SameSite=Strict` cookie (same site for every local port), a page served on another port of the server's machine could open an authenticated connection. They are now accepted only in development; in production (and under `NODE_ENV=test`): `ALLOWED_ORIGINS` and the server's own page.
- **Password attempts on `POST /api/user/keys`**: limited per account with the same counter as `/api/user/vault` (10 wrong passwords per 15 min), instead of only the per-IP limit (60/min): a stolen session could test passwords faster than announced.
- **Desktop client: HTTPS required** outside the computer itself (`localhost`, `127.0.0.1`, `[::1]`), like the Android app; a remote HTTP address in `OPENWLM_URL` or `config.json` is ignored.
- **Desktop client: navigation and permissions tied to the server origin**: main-frame navigations and redirects leave the app only for web links (opened in the system browser); `file:`, `data:`, `javascript:` and other schemes are refused. `media`, `notifications` and `idle-detection` are granted only to the configured server's origin.

## [2.0.0] - 2026-11-04

### Server update
- **Dependencies (security)**: follow-redirects 1.16.2 (pulled in by axios; high advisory GHSA-mrwp-f3q8-3g9p, credentials could follow a redirect): `npm ci`, then restart the service.
- **Desktop client**: no server change (WAF rules unchanged). Installers are built by the *Build desktop installers* workflow (manual run or `v*` tag).
- **File transfer progress**: interface only, no server change (WAF rules unchanged): deploy and reload the page.
- **Calls and games after a block**: `server/sockets/{webrtc,games}.js` changed, no new route: restart the service.
- **Key vault behind the password**: `server/routes/{auth,users}.js` and `server/middleware/auth.js` changed. **New route `POST /api/user/vault`**: WAF rules regenerated, to copy into Cloudflare from `docs/cloudflare-waf.generated.json`. Restart the service. A tab left open during the update shows "wrong password" when enabling the key lock or changing the password, until the page is reloaded.
- **Security review (October 2026, batch 6)**: `server/sockets/{messages,games}.js`, `server/routes/{users,emoticons}.js` and `server/index.js` changed, no new route or column (WAF rules unchanged): restart the service.
- **Recovery (wrong codes)**: `server/routes/auth.js` and `server/index.js` changed, no new route or column: restart the service.
- **Dependencies (security)**: multer 2.5.0 and body-parser 2.4.0 (two denial-of-service advisories, GHSA-q7qp-rjg7-q26m and GHSA-27r3-jxmh-p828): `npm ci`, then restart the service.
- **Account recovery**: `server/db.js` (`auth_recovery_code_hash`, `auth_recovery_attempts` columns, `auth_recovery_log` table, created at startup) and `server/routes/auth.js` changed: restart the service. Routes unchanged (WAF rules unchanged).
- **External review**: `server/db.js` (`users.auth_recovery_until` column, created at startup), `server/routes/auth.js` (**new routes** `GET /api/auth/scope`, `POST /api/auth/recovery/challenge`, `POST /api/auth/recovery/complete`; `/api/logout-device` now requires a session — WAF rules regenerated) and `server/index.js`: restart the service. **Add `AUTH_KEY_SCOPE=<current domain>` to `.env`** (see docs/DEPLOYMENT.md): without it, a domain or port change would block every sign-in. New admin script `scripts/auth-recovery.mjs`.
- **Security review, batch 5**: `server/routes/messages.js` (paginated history: last 300 messages, `?before=` and `?limit=`, `X-Has-More` header) and `server/routes/auth.js` (**new route `POST /api/logout-device`**, WAF rule regenerated, to copy into Cloudflare): restart the service.
- **Security review, batch 4**: `server/middleware/auth.js`, `server/routes/{auth,users}.js`, `server/sockets/messages.js`, `server/db.js` (new `messages(sender_id)` index, created at startup) changed: restart the service. **New route `POST /api/user/migrate-auth-key`**: WAF rule regenerated, to copy into Cloudflare from `docs/cloudflare-waf.generated.json`.
- **Security review, batch 2 (interface + server)**: `server/db.js` (new `custom_emoticons.encrypted_key` column, created automatically at startup), `server/routes/emoticons.js` (`encryptedKey` upload field, **new route `POST /api/emoticons/custom/key`**: WAF rule regenerated, to copy into Cloudflare from `docs/cloudflare-waf.generated.json`): restart the service.
- **October 2026 security review, batch 1 (server)**: `server/index.js`, `server/db.js`, `server/clientIdentity.js`, `server/routes/{auth,users,files,emoticons}.js`, `server/sockets/{messages,games,webrtc}.js` changed: restart the service. **Behind a local cloudflared tunnel, add `CLOUDFLARE_IP_RANGES=127.0.0.1/32,::1/128` to `.env`** (see docs/DEPLOYMENT.md): without it, every per-IP limit was global. **WAF rule changed**: `DELETE /api/emoticons/custom/:assetId` now expects an `emo_<uuid>` id (previously a number, which would have blocked emoticon deletion in Block mode) — update the Cloudflare rule from `docs/cloudflare-waf.generated.json`.
- **Node.js 22.23.4 required** (security release of 2026-10-21, including CVE-2026-111497: Brotli decoder, possible code execution, reachable because Express decompresses `Content-Encoding: br` request bodies). With NodeSource: `sudo apt update && sudo apt install --only-upgrade nodejs`, then restart the service. Vite 8.3.5 (build tool, dev-server flaw fixed): `npm ci`.
- `server/routes/users.js` and `server/middleware/auth.js` changed (E2E reset, blocking, profile change limit): restart the service. No new route or WAF rule.
- `GET /api/health` (new route, local calls only), `server/routes/auth.js` (sign-out) and `server/index.js` changed: copy, then restart the service.
- Sign-out and password change remove the relevant Push subscriptions / FCM tokens: server files `server/routes/auth.js`, `server/routes/users.js`, `server/index.js`, new `server/utils/pushTargets.js`. No new route or variable (WAF rules unchanged). `package-lock.json` changes (`npm ci`), then restart the service.
- New `fcm_tokens` table, created automatically at startup.
- New routes `POST /api/push/fcm/register` and `POST /api/push/fcm/unregister`: **update the Cloudflare WAF rules** ([docs/CLOUDFLARE_WAF.md](docs/CLOUDFLARE_WAF.md)).
- New optional variable `FIREBASE_SERVICE_ACCOUNT` (path to the Firebase service account key, outside the repository) for Android app notifications. Without it, the server works as before.
- New dependency `firebase-admin` (`npm ci`). Restart the service after deploying.
- npm 12 and later only run allowed install scripts: `package.json` allows the one of `better-sqlite3` (`allowScripts`). Without it, `npm ci` installed the database module without building it and the server no longer started.

### Added
- **Installable desktop client** (Electron, see [docs/DESKTOP.md](docs/DESKTOP.md)): installers for Windows (NSIS), macOS (.dmg) and Linux (AppImage + .deb) built by electron-builder, locally (`npm run dist:{linux,win,mac}`) or by the new *Build desktop installers* workflow (native runners, manual run or `v*` tag). Like the Android app, it does not embed the interface: it loads it from the chosen server, so the zero-knowledge sign-in and end-to-end encryption are unchanged. **On first launch** a setup window asks for the server address, checked before saving (`config.json`), changeable from the *Server → Change server…* menu (which closes the windows open on the old server). **Conversations in their own windows**, like the real WLM: a ⧉ button on each tab, or the *Options → Layout → Open each conversation in its own window* option (desktop only). Detached windows share the session (no new sign-in) and only react to their own conversation (no doubled sounds or notifications). The preload bridges only accept requests from the configured server's main frame or from the setup window.
- **File transfer progress**: a file being sent now shows an Aero green progress bar above the input box, as wide as a file card, with the percentage, the amount sent, the speed and the time left, and a "Cancel" button; previously nothing appeared until the upload had finished, so a large file looked like it had failed and was sent again. Steps without a measure (local encryption, server finishing) show a scrolling bar. A received file being downloaded shows the same bar on its card. Files: `src/components/TransferProgress.tsx`, `src/utils/transferProgress.ts`.
- **Device key lock** (Options → Security): remembered keys can be sealed with **Windows Hello / Touch ID** (a WebAuthn passkey with the PRF extension: the secret comes from the TPM or enclave and is bound to the site) or, in the Android app (**APK v11**), with the phone's **fingerprint, face or PIN** (a hardware Keystore key requiring the user). The private key is encrypted at rest (AES-GCM, HKDF): no more `CryptoKey` in IndexedDB, and a copy of the browser profile is useless without the device and its owner. "Unlock OpenWLM" screen when opening; on desktop, re-lock after 1 to 30 minutes of inactivity (or only when opening), never during a call, plus a "Lock now" button; on Android the app's native lock is the re-lock and the fingerprint given for the lock screen also unlocks the Keystore (a single prompt). The setting applies to later sign-ins with "Remember my keys" (announced under the checkbox); if the device refuses, keys are not remembered rather than remembered in the clear. Lost passkey or Keystore key (reinstall, screen lock removed): "Sign in with the password", sealed keys are removed from the device, the server vault remains. No server route. See docs/SECURITY_E2E.md §11. Files: `src/utils/DeviceLock.ts`, `src/utils/deviceLockCrypto.ts`, `src/components/DeviceUnlock.tsx`, `android/.../DeviceSecret.java`.
- **App sounds in Android notifications** (APK v7+): a message received while the app is closed or in the background plays OpenWLM's message sound, and a nudge plays the nudge sound, instead of the phone's notification sound. The phone's mode (silent, vibrate, Do Not Disturb) is respected, and so are the app's Sound settings (sounds off, message or nudge sound unticked, sounds muted when Busy: silent notification). Two Android channels, "Messages" and "Nudges", adjustable in the phone's settings; the old "Messages" channel is replaced. Other sounds only play while the app is open. The deployed interface still works with earlier APKs.
- **Android app** (first stage): a native Capacitor shell that loads the interface from the server chosen on first launch (messenger.guifort.ovh by default), changeable in Options → Security or from the offline screen. Locked with the phone's fingerprint, face or PIN when opened and after one minute in the background; received files are saved to Downloads; Android backup is disabled so remembered keys stay on the phone. In the app, PWA install, Web Push settings and the whole-computer inactivity option are hidden. Build, signing and install: [docs/ANDROID.md](docs/ANDROID.md).
- **Native calls in the Android app**: an incoming call shows Android's call screen, even on a locked phone, with the phone's ringtone looping (following its mode: ring, vibrate, silent, Do Not Disturb). "Answer" opens the conversation and takes the call without a second tap; "Decline" declines without opening the app; with no answer, the call becomes "Missed call". During the call, a call service keeps the audio running with the screen off, using the earpiece and proximity sensor for voice calls and the speaker with the screen on for video, plus a notification with Hang up and Speaker. Permissions (microphone, full-screen call screen) are explained and then requested after sign-in, and shown in Options → Alerts → Calls. No server change.
- **Android app notifications** (Firebase Cloud Messaging): messages, nudges, files and calls are notified even when the app is closed or the phone is asleep, with the same content as Web Push (name and type, never the text), translated into the app's language. Tapping a notification opens the conversation. Permission requested after sign-in, status and test in Options → Alerts. "Sign out my other sessions" also stops notifications on other phones.
- **"Remember this device" keeps the session for 30 rolling days** (instead of 24 h): the server renews the session cookie as long as the device is used at least once a month, in the app and in the browser. Without this option, the session still lasts 24 h. Session revocation remains immediate.
- **Larger, zoomable image viewer**: a received or sent image opens almost full screen on desktop and full screen on phones (no toolbar, just a red Aero close cross), showing the whole image first. Zoom with the mouse wheel (centred on the pointer), a two-finger pinch, a double-click or double-tap (actual size on the spot you aimed at, then back), the − / + / Fit / 100% buttons and the keyboard (+, -, 0, 1); a zoomed image can be dragged with the mouse or a finger without leaving the screen. Android's Back button closes the viewer instead of leaving the conversation. A screenshot can be read without saving it. Interface only: no server or APK update needed.

### Tests
- `e2e/files-voice.spec.ts`: throttled network, upload bar (advancing percentage, speed, time left), cancelled upload without a message, download bar on the card, received file identical.
- `tests/test_lot6_hardening.js`: call hung up after a block, contact reachable again. `e2e/device-lock.spec.ts`: "Lock now" reaches the other tabs, passkey reused on re-enable.
- `e2e/device-lock.spec.ts`: API behind the unlock screen (profile without vault, vault refused without the password), session closed after "Sign in with the password".
- `tests/test_lot6_hardening.js`: vault absent from the profile, handed over only with proof of the password (legacy key accepted, 10 attempts per 15 minutes). `e2e/device-lock.spec.ts`: disabling the lock in a restored session (vault requested from the server).
- `tests/test_lot6_hardening.js` (4 tests, isolated server): nudge to `"7e1"` without notifying user 70, presence hidden after removal or block, WebSocket origin, emoticon size quota. `e2e/device-lock.spec.ts`: lock set but unavailable (keys not remembered, warning, setting removable).
- `tests/test_device_lock.js`: private-key sealing (right secret only, nothing in the clear, tampered seal refused, non-exportable wrapping key, seal shape). `e2e/device-lock.spec.ts`: simulated Windows Hello (Chromium virtual authenticator with PRF) — enabling with the password (wrong password refused), sealed key in IndexedDB, unlock screen on reload, "Lock now", Hello refused → password (keys removed), sign-in again with "Remember" → sealed again; simulated Android app (Keystore secret through the native bridge, no delay, changed secret → password).
- `tests/test_auth_scope_recovery.js` (scope, recovery, script, `logout-device`), `e2e/auth-recovery.spec.ts` (scope change then recovery), per-sender emoticons in `e2e/peer-payload.spec.ts`, JVM test `BridgeTrustTest.cheminsLocauxNormalisesAvantComparaison`; fail on the previous version.
- `tests/test_history_pagination.js` (pagination, `logout-device`), peer payload test in `tests/test_message_envelope.js`, `e2e/peer-payload.spec.ts` (IME, abandoned sign-in, "Earlier messages"); fail on the previous version.
- `tests/test_lot4_hardening.js` (per-IP lockout, key migration, quota), timestamp test in `tests/test_message_envelope.js`, `e2e/auth-key-scope.spec.ts` (legacy-key account migrated; window and menu keyboard); all fail on the previous version.
- JVM tests `BridgeTrustTest.cheminsLocauxCapacitorRefuses` and `FileNamesTest.typeMimeControle`.
- `e2e/session-robustness.spec.ts` (offline start, expired session, message received while loading, read receipt in background), `e2e/account-scoped-data.spec.ts` (emoticon key after sign-out, per-account verified contacts), `tests/test_emoticon_key_backup.js`; all fail on the previous version.
- `tests/test_lot1_hardening.js` (isolated server, 11 tests: multipart, presence, invitations, message bounds and budget, receipt, games, calls) and 3 tunnel tests in `tests/test_client_ip_resolution.js`; all fail on the previous version. `test_call_delivery.js` and `test_route_authorization.js` adapted (cooldown after rejection, "Play again" at game end).
- `e2e/android-sounds.spec.ts`: Sound settings (sounds off, nudge unticked, Busy) passed to a simulated APK v7, nothing sent to an APK v6.
- `e2e/image-viewer.spec.ts`: large received screenshot, large viewer (desktop) and full screen (phone), fitted view, double-click actual size, bounded panning, mouse wheel, 0 key, pinch, double-tap, Back.
- `e2e/emoticon-insert.spec.ts`: emoticon inserted at the caret (end and middle of the text), desktop and phone layouts, selection lost as on Android (fails on the previous version).
- JVM tests `BridgeTrustTest` (page origin, microphone / camera rules); `e2e/android-save.spec.ts`: native confirmation refused.
- `tests/test_review_hardening.js`: Push targets removed by the E2E reset, blocking a non-contact refused without event, unblocking, profile change limit.
- `e2e/push-robustness.spec.ts`: sign-out refused then cancelled (real-time still works, slow response simulated), session already ended (401).
- `e2e/push-robustness.spec.ts`: sign-out refused by the server (session kept, retry); token registered again after "Sign out my other devices". `tests/test_push_revocation.js`: `/api/health` refused to a non-local call.
- `e2e/socket-resilience.spec.ts`: silent connection on returning to the foreground, lost acknowledgement (automatic resend without duplicate); both fail on the previous version.
- `e2e/push-robustness.spec.ts`: sign-out with a service worker that never activates; FCM token retried after a network failure, without duplicate sends. `tests/test_push_revocation.js`: `/api/health`.
- `tests/test_push_revocation.js`: Web Push subscriptions and FCM tokens removed on sign-out (whole account) and password change (except the current device), other accounts untouched. `e2e/android-save.spec.ts`: fallback to `saveFile` with an APK v3. JVM test `FileNamesTest`.
- `e2e/android-save.spec.ts`: simulated Android app, received file saved in chunks and identical to the original. JVM tests of the app (`AppLockPolicyTest`, `CallTimingTest`).
- `tests/test_fcm_push.js`: FCM message format (never any content, priority, call lifetime), expired tokens removed, registration routes (authentication, format, account switch, cap), revoking other sessions, server startup with and without a Firebase key.
- `tests/test_session_renewal.js`: cookie lifetime depending on "remember", renewal after 12 h, never for a normal session or a revoked token.

### Fixed
- **Desktop installers never published implicitly** (`--publish never`): on a `v*` tag, electron-builder tried to publish a GitHub Release and failed without `GH_TOKEN`. `desktopName` added (Linux windows associated with the `.desktop` entry).
- CI: GitHub actions moved to their latest versions (Node 24 runtime).
- **Blocking during a call**: hanging up a call with a contact blocked meanwhile now frees the call state. Both stayed "busy" for all their contacts until they disconnected. Same for a game quit after a block, which stayed in memory.
- **"Lock now" locks every tab**: other tabs of the same account in the browser lock too (never during a call). They used to keep the key in memory.
- **No more duplicate passkeys**: re-enabling the key lock reuses the passkey already created for the account in this browser, instead of adding a new one to Windows each time. A deleted passkey is replaced automatically.
- **Key lock, "Sign in with the password"**: the unlock screen's fallback now also closes this browser's session (cookie removed by the server, other devices stay signed in). Previously the 30-day cookie stayed valid behind the sign-in screen. Cancelling Windows Hello still only offers "Unlock" again, without forcing the password. The README states that the lock protects the keys, not the session.
- **Key vault behind the password**: the profile returned by the server for any valid session no longer contains the encrypted key vault. It is only handed over with proof of the password: at sign-in, through the new `POST /api/user/vault` route (10 wrong passwords per 15 minutes per account), or during recovery. A stolen session cookie no longer lets anyone take the vault away and attack the password offline. Nothing changes for the user: the vault is only needed where the password is already typed (enabling or disabling the key lock, changing the password).
- **Security review, batch 6**:
  - **Nudge to an arbitrary user**: the recipient id of a nudge (and wink) was not normalized. `"7e1"` passed the friendship check as user 7, but the Push notification went to user 70, who could be a stranger or someone who had blocked the sender. Ids are now normalized before any use, game moves included.
  - **Presence after removal**: a contact who removed or blocked you, or whom you blocked, still showed their real status and personal message in the contact list fetched from the server. They now appear offline, without personal message or scene, as in real time.
  - **WebSocket origin**: the origin is checked when a real-time connection opens (Socket.IO's `cors` option only covers polling). A page from another port or host can no longer open an authenticated connection.
  - **Custom emoticons**: total size limited to 20 MB per account (in addition to the 100 emoticons), against disk filling.
  - **Key lock unavailable**: if the lock is set in this browser but Windows Hello is no longer available, keys are no longer silently remembered without a seal. Sign-in warns that keys are not remembered, and Options → Security offers to remove the setting.
- **Recovery documentation**: "one-time code" clarified: the code allows **a single key change** (a successful recovery erases it), but until then its holder may request the vault again; reminder to delete the `--all` file after distribution.
- **Sign-in screen**: the **Help** link is removed (help stays in the main menu and via `/help` once signed in).
- **Following a third external review**:
  - **Emoticons from before per-account storage**: a key saved before the update (with no owner account) counted as belonging to every account on the browser, which could see it, reuse it, or wipe it when signing out or syncing. It now belongs to no one until the server recognises it: on load, each key that appears in the signed-in account's list is attached to that account and saved; the others stay hidden and untouched until their owner signs in.
  - **Recovery: no more blocking by a third party.** Five wrong codes closed the account's window, so anyone who knew the username could prevent a legitimate recovery. The window now stays open; wrong codes are limited to 5 per 15 minutes **per account and per IP address** (with a 100-bit code, brute force stays out of reach). Every failure is logged, and so is the blocking of an address (`--log`, plus a warning in the service log). The sign-in screen says so ("Try again in 15 minutes").
- **Following a second external review**:
  - **Dependencies**: two high-severity production vulnerabilities fixed (multer, body-parser); `npm audit --omit=dev` reports nothing.
  - **Hardened account recovery**: `scripts/auth-recovery.mjs` issues a **code per account**, valid for a single successful recovery (100 bits, only its hash is stored; 600-mode file for `--all`), required at every step: without it the vault is never handed out (no more offline attack from a username alone). Wrong codes are limited per account and per IP (see the third review). A pending challenge is no longer replaced by a second request. On success: **every session of the account is revoked**, its Web Push and FCM targets removed and its real-time connections cut (a lost device keeps neither access nor notifications). Audit log (`auth_recovery_log`, `--log`): opening (with the system user), vaults handed out, wrong codes, successes, closings. Sign-in screen: "I have a recovery code" link.
  - **Key scope lookup bounded to 8 s**: an unresponsive server no longer blocks sign-in forever, and no scope is guessed on failure.
  - **Custom emoticons**: the local key store is per account (on a shared browser, one account signing out no longer wipes the other's keys); a shortcut typed while the image is processed is no longer overwritten by one derived from the file name; text typed before emoticons load is re-converted as soon as they arrive (the message used to go out without the emoticon).
  - **Tests**: `tests/test_route_authorization.js` runs on its own isolated server, and the 15 other "live" tests load the guard themselves (they also stop when run by hand against a server that is not the test server); emoticon E2E test stabilized (actual cause fixed in the interface).
  - **Documentation**: README nuanced on key scope (passive leak, not active server); docs/DEPLOYMENT.md: code-based procedure, recovery guarantees and limits.
- **Following an external review**:
  - **Authentication key: no more lockout on a domain change.** Its scope is now a stable server identifier (`AUTH_KEY_SCOPE`, announced by `GET /api/auth/scope`), otherwise the host without `www.`. If the scope changes anyway, the administrator opens a recovery window (`node scripts/auth-recovery.mjs <username>` or `--all`): everyone signs in again with their password, the app proves it by opening the account's key vault, and stores the new key (password, encryption keys and history kept). Threat model documented: the scope protects against a passive leak (logs), not against an active malicious server, which serves the interface code itself.
  - **Received emoticons limited to their sender**: they only apply to that contact's messages; a received shortcut must contain a symbol (no more "le" or "ok") and cannot take over a standard emoticon (`:)`, `:D`…).
  - **Message rejected for its timestamp**: explicit reason ("signed date more than 15 min away from the server's: clock skew or re-dated message") instead of "invalid signature"; documentation corrected (an old message with its real date is still accepted, only a re-dated one is refused).
  - `/api/logout-device` requires a session (no sign-out triggered by another site).
  - **Android app (APK v10)**: "Trust this server" and save-confirmation dialogs protected against overlay by another app (touches ignored, overlay windows hidden on Android 12+), like the call and server screens; Capacitor local paths normalized before the check (`/a/../_capacitor_file_/…`, `//…`, `%2e%2e` refused); fallback call notification with the phone ringtone instead of the message sound.
  - **Documentation**: README (24 h / 30-day sessions, Node.js 22, Android app, image viewer, server-bound key, production start, E2E tests, versionCode), docs/ANDROID.md (exact list of guarded and unguarded bridge methods), docs/DEPLOYMENT.md (`AUTH_KEY_SCOPE`, domain change procedure), docs/SECURITY_E2E.md.
- **Security review, batch 5**:
  - **Received message style bounded** (size 8 to 20, `#RRGGBB` color, font, bold/italic): a contact can no longer display giant text that breaks the conversation, nor transparent text.
  - **Addresses supplied by a contact**: download link, wink id and voice-clip sound accepted only in their exact form; a contact can no longer make the app load another server path. An unknown wink is not played.
  - **Log**: each line has a stable key; after a sort or an insertion, an image thumbnail no longer shows under the wrong message.
  - **Enter during IME composition** (Japanese, Chinese, Korean keyboards, some Android completions): confirms the candidate instead of sending the incomplete message.
  - **Abandoned sign-in** (encryption keys could not be set up): the session cookie is removed from this browser, without signing out your other devices.
  - **Paginated history**: a conversation opens with its last 300 messages; "Earlier messages" loads the previous page (a long conversation with voice clips used to be sent whole).
- **Security review, batch 4**:
  - **Authentication key bound to the server**: it is now derived with the server's address (host and port). Before, the same key worked on any OpenWLM instance where the same username and password were used: a third-party instance operator could replay it elsewhere. Existing accounts sign in as before with their password and are migrated silently (same password, same vault, other devices stay signed in); password change and E2E reset accept the old key until the migration has happened.
  - **Sign-in lockout**: 10 failures per username **and** IP address (plus a large per-username cap); a third party can no longer lock your account by typing ten wrong passwords from their own connection.
  - **Messages replayed by a server**: the sender-signed timestamp is compared with the server's receipt date (15 min tolerance); an old message re-presented as new is rejected.
  - **Storage quota**: 512 MB of persisted messages per account; beyond that, sending is refused with an explicit message (clearing old conversations frees space).
  - **Video call without a camera** (PC without webcam, camera refused or busy): the call continues in audio, camera off, instead of hanging up on both sides.
  - **Conversation log**: no more auto-scroll while you read back the history (only when you were at the bottom, or for your own messages); the log is no longer recomputed on every typed character (smoother typing on phones).
  - **Keyboard**: Escape closes the safety-number and E2E-reset windows, Tab stays inside; the status menu is navigated with the arrow keys and confirmed with Enter.
- **Android app (APK v9, review batch 3)**:
  - The page can no longer read the phone's files through Capacitor's local server (`/_capacitor_file_/…`, `/_capacitor_content_/…`): 404 reply. A compromised page or a malicious custom server could have read the WebView's session cookies and E2EE keys there.
  - Under the app's lock screen, the conversation is no longer readable by accessibility services nor reachable from a physical keyboard (focus removed).
  - Second incoming call while a first one rings (rare): the call screen shows the new caller instead of staying on the old one ("Answer" targeted the wrong contact).
  - Minor: MIME type of saved files validated; at most two save confirmations shown at once; on Android 8-9, two close saves no longer overwrite each other; `saveFile` (old interface) capped at 20 MB; opening a missing system screen (restricted profile) without a crash; empty task affinity (task hijacking on Android 8-10).
- **Interface (review, batch 2)**:
  - **Custom emoticons lost at sign-out**: their key only existed on the device and was wiped at sign-out; they stayed listed but no longer displayed. The key is now also saved on the server, encrypted for your own public key (the server cannot read it), and recovered at sign-in on any device; emoticons created earlier get their copy on first load.
  - **Opening the app offline no longer forgets the remembered device**: only a server reply (expired or refused session) invalidates it; offline, the sign-in screen says so and automatic sign-in returns with the network.
  - **Expired session**: the app stayed displayed but dead (frozen list, "Not sent"). It returns to the sign-in screen with a message; a network error during the check is retried (5 s, 15 s, 45 s, 60 s).
  - **Message received while a conversation is loading**: it vanished from the screen (and the local copy) once the history arrived; it is kept.
  - **Catch-up after a disconnection**: missed messages trigger the unread counter, the sound and the "delivered" receipt (before: silent, and the sender never saw them "delivered"), and are inserted in chronological order.
  - **Read receipt**: no longer sent while the window is minimized or another tab is in front; it goes out when you come back.
  - **Calls**: starting a second call during a call is refused (explicit message); an incoming call during a call is declined instead of overriding the current one; the call screen is recreated for each call.
  - **Message text**: `&`, `<` and `>` showed as `&amp;`, `&lt;`, `&gt;` (needless HTML escaping before encryption).
  - **Emoticons received from a contact**: shortcut and id validated (same form as at creation) and never overriding your own shortcuts; before, a contact could replace every letter or space of all your conversations with their image.
  - **Verified contacts** (safety number): stored per account; on a shared browser, a "verified" badge set by one account no longer shows for another, and "Reset E2E" no longer wipes other accounts' verifications. Existing verifications are taken over by the first account that signs in.
  - **Clicking a system notification** (PWA, Chromium browsers): opens the conversation instead of just focusing the window.
- **Server security (review, batch 1)**:
  - Per-IP limits behind a local cloudflared tunnel: the server now reports at startup and in its log when Cloudflare requests arrive from an address outside the trusted ranges (all visitors then shared IP 127.0.0.1: 10 logins/min for everyone). `CLOUDFLARE_IP_RANGES` documented in `.env.example`.
  - File and emoticon uploads: number and size of text fields bounded (one account could exhaust server memory with a single multipart request of thousands of fields).
  - Presence and profile: a contact you blocked or removed from your list no longer receives your status, nickname, personal message, avatar or key changes in real time.
  - Invitations: you can no longer invite someone who blocked you (same reply as a nonexistent account), no duplicate invitations, no reply revealing that an account exists.
  - Messages: integer recipient required, text capped at 64 KB (900 KB for a voice clip), `mid` capped, type whitelisted, style sanitized, and a per-sender volume budget (24 MB rolling over 10 min): two accounts can no longer fill the disk at 1 MB per message.
  - "Delivered" receipt: the client-sent "private" flag no longer bypasses the message existence check; receipts and private-mode toggling are rate limited.
  - Games: invitations, accept, decline, restart, quit and resync limited to 15 per 10 s; "Play again" refused until the game is over; in Tic-tac-toe the loser starts the next round (before, if the winner clicked "Play again", neither player could move); ids normalized; accepting an invitation whose author went offline gets an explicit reply.
  - Calls: a caller can no longer ring and notify the same contact in a loop (one pending call per pair, 10 s cooldown after a rejection); with several devices, a secondary device dropping no longer hangs up the call on the other; caller disconnected while ringing: the callee is told and their notification becomes "missed"; a third party no longer stays "busy" after an overridden call.
  - Sign-up: username normalized once (a username with surrounding spaces was accepted, then not found at sign-in).
  - HTTP errors: short JSON reply (400/413/500) instead of Express's default HTML page; CORS declares `DELETE`; SQLite foreign keys enabled (declared `ON DELETE CASCADE` had no effect).
- **Android app (APK v8)**: the notification language setting (`setLanguage`) is now only accepted from the chosen server's page, like the other native bridge methods that act or store a setting; the intended exceptions (offline page, status reads, stops) are documented.
- **The word "MSN" removed from the code**: comments and CSS class names (`msn-butterfly` → `wlm-logo`, `msn-game-icon` → `wlm-game-icon`), no visible change.
- **Self-contained security audit**: `npm run test:security` starts its own isolated server (temporary folder, free port) instead of requiring a manually started server and opening the checkout's `messenger.db` (which it created empty when no server was running, then failed). It now also runs in CI.
- **Emoticon inserted at the start of the message** (mostly in the Android app): opening the emoticon menu made the input lose its selection (and its content could be rebuilt when the keyboard closed); on regaining focus, the caret went back to the start and the emoticon was inserted there. The caret position is now remembered continuously and restored: the emoticon (or 🎨 formatting) goes where you were typing.
- **Android app (APK v6), native bridge hardening**: the bridge's sensitive methods (notification token, file saving, call service, keep-screen-on, permissions) check that the page really is the chosen server over HTTPS; microphone and camera are only granted to the page when the app is visible and unlocked, during a call, or right after "Answer"; every save to Downloads is confirmed in a native dialog. Changing server goes through a screen other apps cannot open; sensitive screens are protected against tapjacking. Content hidden (screenshots, recent apps) when the app is locked and, on Android 12 and earlier, in the background. The call service stops if the app is swiped away from recent apps; "Decline" reads the session cookie safely.
- **Security, review follow-up**: the emergency E2E key reset also removes the Web Push subscriptions and Android app tokens of all the account's devices (a device offline at reset time no longer receives notifications). Block / unblock now only accepts an existing contact (no status event sent to an arbitrary ID) and is rate-limited. Profile, status and private-mode changes, broadcast to all contacts, are limited to 30 per minute per account.
- **Sign-out, follow-up**: if the server could not revoke the session, the real-time connection (closed at the start of sign-out) is restored at once, whether or not one retries; if the session no longer existed (401 / 403: expired, or revoked from another device), the local sign-out completes instead of offering a pointless retry. Web Push subscription is time-bounded too. `scripts/deploy.sh` builds the interface with `npm run build` itself (output folder via `OPENWLM_BUILD_OUT_DIR`) and does without `mv --exchange` on an older coreutils.
- **Review follow-up**: sign-out checks the server's response (10 s limit); if the session could not be revoked, the app stays signed in and offers to retry instead of acting as if it were done. After "Sign out my other devices" or a password change, this device registers its notifications again (Web Push and Android app) in case reading them failed. Bounded timeouts for notification-related calls. Displayed file names without path separators. `GET /api/health` now requires a local call (loopback address). `scripts/deploy.sh` only records the version after a successful restart, resumes an interrupted deployment, and builds the interface alongside before swapping it with `dist/`.
- **Intermittent "Not sent" messages (mostly on mobile)**: after waking up or a network change, the real-time connection could look open while carrying nothing, for up to 85 s; a message sent in that window failed after 15 s and had to be resent. On returning to the app (or to the network), the connection is now checked within 3 s and re-established at once if it does not answer; a message sent during a reconnection waits for the connection (30 s at most) instead of failing; a missing acknowledgement triggers a reconnection and an automatic resend of the same message (deduplicated, no duplicate for the recipient). No server change.
- **Notifications, review follow-up**: a failed app token registration (offline, server unavailable) is no longer treated as successful: it is retried when the network comes back or on returning to the app, one sync at a time. Signing out no longer waits forever for the service worker (private browsing, failed registration): server-side revocation goes first, local unsubscribes are bounded to a few seconds and keys are purged in every case; password change is no longer blocked either. Changing server from APK v3: the token is now removed from the old server, and registered again if cancelled.
- **Received files**: the name shown in the conversation is stripped of invisible and bidirectional characters (an extension can no longer be disguised).
- **Server**: `/api/logout` returns an error if revocation fails in the database instead of ignoring it; new route `GET /api/health` (database readable), local calls only (404 for a request coming through Cloudflare), used by `openwlm-service.sh`. CI: Android job (JVM tests, Android lint, debug APK).
- **Notifications and sessions**: signing out now removes all of the account's Web Push subscriptions and Android app tokens (it already revokes all its sessions), and changing the password removes those of the other devices, like "Sign out my other sessions". A signed-out device no longer receives sender names or call rings. The device also unsubscribes on its side, including when its session was revoked elsewhere.
- **Android app, after the second review**:
  - The interface adapts to the installed APK: with APK v3, received files are saved again (in one block) and changing server keeps notifications; APK v5 also keeps the old method for a cached interface.
  - The notification token is only registered when notifications are allowed: a call no longer "rings" into the void on a phone that turned them off.
  - Server choice: "trusted server only" warning and confirmation for any server other than the default one (checking the address is not authentication).
  - Files: at most two saves at once, invisible and bidirectional characters removed from names, copy off the UI thread on Android 8-9.
  - The screen can turn off again after a video call; the call timer no longer resets when toggling the speaker.
- **Profile**: in-place editing of the nickname and personal message respects the 50 / 150 visible-character limits (message when too long instead of a silent server refusal); a failed profile save is reported.
- **Previews**: formatting tags no longer show in message notifications and toasts.
- **Escape** in the colour picker no longer also closes the Options window.
- **Server**: clean shutdown on SIGTERM / SIGINT (connections and database closed). `follow-redirects` updated (high vulnerability reported by `npm audit`), `npm audit` check added to CI. `npm run winks:prerender` explains how to restore the `.swf` sources instead of doing nothing.
- **Android app, after code review**:
  - "Answer" only skips the app lock when the phone really required a PIN or fingerprint when the call rang (not during the grace period or with Smart Lock), once, and for the call still ringing; a video call taken behind the app lock screen starts with the camera off.
  - Changing server removes the notification token from the account on the old server and deletes it at Firebase, stops ringing and any ongoing call, and clears notifications: the old server can no longer wake the phone or have a call declined on the new one.
  - Received files are saved in 1.5 MB chunks: a 100 MB file no longer risks crashing the app.
  - The ring duration no longer depends on the phone's clock (5 to 90 s); a call is no longer ignored when the phone's clock runs fast.
  - "Decline" logs the server's response; the internal file sharing (FileProvider) is limited to photos taken from the app.
- **Whole-computer inactivity** (Chrome / Edge): when the browser refused to start the detection although the permission was granted (e.g. a PWA opened at Windows startup or on resume from sleep), the option stayed off until the permission was toggled in the browser, and claimed the permission had been withdrawn. The detection now retries when the window comes back to the foreground (and after 5 s, 15 s and 60 s), Options shows a dedicated message, and the browser's error is logged to the console.
- `scripts/openwlm-service.sh install` refuses a folder without `.env`: run from a development checkout, it pointed the service at that folder (no production secrets or database).

---

## [1.7.0] - 2026-10-19

### Upgrading from 1.6.x
- No database migration, no new environment variable, no new HTTP route (Cloudflare WAF rules unchanged), no new service worker.
- Users get the new version by reloading the app. Until a contact has reloaded, their old version shows formatting tags as typed (`[c=4]Hi[/c]`) and `/me` actions as normal messages; nothing is lost.
- The server now counts only the **visible** characters of nicknames (50) and personal messages (150); tags are allowed on top, up to 300 / 600 characters in all.

### New
- **Formatting** of nicknames, personal messages and messages: bold, italic, underline, strikethrough, 16 classic colors or any `#RRGGBB`, background colors, text and background gradients (`[c=4]red[/c]`, `[c=4]gradient[/c=12]`, `·$4` short codes). 🎨 button next to the conversation input and the nickname / personal message fields (with preview). Rendered by React without any injected HTML; tags are removed wherever they cannot be shown (notifications, titles, tooltips). Option to show everything as plain text (Options → Messages). Nicknames and personal messages keep their limits of 50 and 150 **visible** characters (checked by the server too).
- **`/` commands** in conversations: `/me`, `/clear`, `/online`, `/busy`, `/away`, `/offline`, `/nick`, `/psm`, `/all`, `/signout`, `/help`, with a suggestion list (Tab to complete); `//` sends a message starting with `/`.
- **Quick texts** (Options → Messages): `/shortcut` sends a ready-made message, `(!N)` is replaced by the contact's name. Saved on the device.
- **Recall your messages** with Ctrl+↑ / Ctrl+↓.
- **Search a conversation** with Ctrl+F (highlighted matches, counter, previous / next).
- **Help window**: main menu → Help, **Help** link on the sign-in screen, `/help`. Documentation: [docs/FORMATTING_AND_COMMANDS.md](docs/FORMATTING_AND_COMMANDS.md).

### Fixes
- An input field emptied with Ctrl+A then Delete kept an invisible line break, which was added at the start of the next message.
- **Mobile**: the 🎨 color panel of the conversation was cut off by the toolbar (only its edge showed behind the input field); it is now shown above the whole page. In the help window, the left menu can be folded (☰ button, folded automatically after choosing a topic) to leave the whole width to the text, and wide tables scroll.
- **Right-click on the "OpenWLM" test contact** now opens its menu: send a message, clear the history (on the device only), hide the test contact (shown again from Options → Layout). Delete and Block, meaningless for this virtual contact, are not offered.

### Cleanup
- Removed unused resources.
- **Fix**: the test contact's scene pointed to a file that never existed (`0002.png` instead of `0002.jpg`).

### Tests
- **New E2E scenarios** for this version: `e2e/extras.spec.ts` (formatting, commands, quick texts, recall, search, help, test contact menu, across two accounts) and `e2e/extras-mobile.spec.ts` (phone size: 🎨 panel, help menu). Server: nickname / personal message limits with tags (`tests/test_profile_limits.js`).
- **E2E suite reliability**: scenarios opened one browser session per account without closing it; in the shared browser, dozens of signed-in sessions piled up until a page stopped responding (`unread.spec.ts` failed in the full run, never on its own). A shared fixture (`e2e/test.ts`) now closes them after each test: 27/27, and the full run takes 3.6 min instead of 7.8.
- **New E2E tests for file transfer and voice messages** (`e2e/files-voice.spec.ts`), which had no end-to-end test so far (their end-to-end encryption was already in place). File: sent by A, stored encrypted on the server (the plaintext does not appear in the stored file), downloaded by B with exactly the same content. Voice message: recorded with Chromium's fake microphone, received by B, encrypted in the server history (no audio in clear), and actually played (timer moving).

## [1.6.2] - 2026-10-19

### Fixes
- **Demo accounts (`npm run db:seed`) could not sign in**: the script stored a hash of SHA-256(password), while the app sends a key derived with PBKDF2-SHA256 (600,000 iterations) then HKDF. It now reproduces the app's derivation and the server's storage, uses the server's real schema (`server/db.js`) and no longer inserts a plaintext welcome message (the app only displays signed, encrypted messages). The E2E server now runs the script and `e2e/auth.spec.ts` signs in with the demo account through the interface.
- **Password change with a session revoked meanwhile**: a 401 `session_revoked` was shown as "Current password is incorrect"; the app now goes back to the sign-in screen.
- The password window's automatic close timer is cancelled if the window disappears first.
- Docs: a revoked device deletes its remembered keys and session data; the encrypted local copy is kept (unreadable until the next sign-in), so that a password change or a sign-out on another of your devices does not wipe your private messages.

### Translation (English interface)
- **No more French in the English interface**: 39 browser alerts and 1 confirmation, the system lines in conversations (private mode, nudges, winks), the test contact "OpenWLM" (welcome, echo, help, solo games, its personal message), notification previews ("[File]", "[Voice message]", "[Wink]"), conversation background names, the push test result and the default personal message ("Disponible" is now empty, showing the translated "Enter your personal message") were hard-coded in French. They now go through the translation files (new `notices` and `errors` groups).
- **System lines flagged with `system`** instead of the sender name "Système", which showed up in French in the English interface.
- **Server errors translated**: sign-in, sign-up and invitation errors now carry a code (`invalid_credentials`, `username_taken`, `captcha_wrong`, `invite_self`…) translated by the app; a 429 shows "Too many attempts". Other server errors are still written in French by the server: the French interface shows them as is, the English interface shows its own translated message.
- E2E test `e2e/i18n-en.spec.ts` (English interface: wrong password, test contact, invitation error, private-mode and nudge lines on both sides).

### Main menu and Options window
- **Language**: chosen only in Options → Personal (removed from the contact-list menu).
- **Sessions in the menu**: "Sign out" becomes **Sign out everywhere**, followed by **Sign out my other devices** (with a confirmation; same action as in Options → Security, renamed there too). "Forget this device" becomes **Remove my keys from this device**, which says what it does.
- **Options window**: no more OK / Cancel / Apply, since every setting is saved as soon as it changes; the nickname and personal message are saved when leaving the field (or Enter) and when closing. Closes with ✕, Escape or a click outside. Aero look (gradient title bar, rounded corners, blue tab column) like the other dialogs, with a "Changes are saved automatically" note.
- E2E test: no language in the menu, sign out my other devices from the menu, nickname saved on close, personal message saved when leaving the field.
- **Resizable contact list (computer)**: drag the right edge of the contact list to widen it (260 to 640 px, always leaving at least 420 px to the conversation); the width is remembered on the device (`wlm_prefs`), double-click goes back to the original size, ←/→ keys also work on the focused handle. Not on mobile, where the list takes the whole screen. E2E test.

### Aero dialogs instead of browser pop-ups
- **No more browser pop-ups**: the 41 `alert()` and 2 `window.confirm()` (remove a contact, delete a custom emoticon) are replaced with small Aero windows like the rest of the app (`notify()` / `askConfirm()` in `src/utils/dialogs.ts`, shown by `<DialogHost />` mounted once at the root, so they also work on the sign-in screen). Messages are queued and shown one at a time; Enter confirms, Escape closes or cancels; errors use a ⚠️ icon, destructive confirmations a red button.
- **Sign-up success** is now shown in the form (green message) instead of a pop-up, since you go straight on to signing in.
- E2E: the English-interface test reads the Aero windows, checks the confirmation (Cancel, Escape, Delete) and fails if any native browser pop-up opens.

### Fixes
- **Conversation tabs**: the normal arrow cursor is back on the tabs (they showed an open hand since tabs became draggable); the closed hand only appears while moving a tab, the ✕ keeps its pointer.

## [1.6.1] - 2026-10-19

### Fixes (review of 1.6.0)
- **Private messages received while a conversation loads**: a private message received (or sent) between reading the local copy and the server's answer could be missing from the rewritten copy, and lost at the next reload. Local-only messages saved since the last full rewrite are now kept aside and included in the next one.
- **Local copy deletion**: records are deleted from the list of their keys read first (`getAllKeys`) instead of while iterating an index cursor (account deletion and conversation rewrite).
- **Push after "Sign out my other sessions"**: if this device's push subscription could not be read in time, it was deleted with the others; the app now registers it again afterwards (only when notifications are already allowed).
- **No stale token after a revocation**: after "Sign out my other sessions" or a password change, any token kept in memory is dropped so only the renewed cookie is used (the server does not expose a token to the page today; this prevents a device from revoking itself if that ever changes).
- **`diag_ping` rate-limited** (20 per 10 s per connection), like the other real-time events. Server test added.

## [1.6.0] - 2026-10-18

Calls that reach a sleeping phone and keep going with the screen off, the Options window completed (Layout, Messages, Sounds, Security, Connection), unread indicators, private messages kept across reloads, Minesweeper Flags, and a series of fixes from two code reviews.

**Highlights**
- **Calls**: "ringing" only once a device of the contact confirms; a sleeping phone is woken by a call notification (Answer / Decline) in the app's language; calls keep going with the screen off on Android; screen kept on during video; sound fixed in audio calls.
- **Options**: Layout, Messages and Sounds settings per device; a Security tab (blocked contacts, sign out my other sessions, redesigned password change — which had been broken since 1.4.0…); a Connection tab with a diagnostic and a copyable report.
- **Messages**: unread tab, badge and page title; private messages no longer lost and kept in the encrypted local copy.
- **Presence**: optional whole-computer inactivity (Idle Detection), status restored on restart, contact sign-in notification.
- **Games**: Minesweeper Flags (two-player Minesweeper, mines kept server-side) and sounds for every game.

### Upgrading from 1.5.x
- No database migration, no new environment variable.
- Two new HTTP routes: `POST /api/calls/decline` and `POST /api/sessions/revoke-others`. If you use the Cloudflare WAF rules, re-import `docs/cloudflare-waf.generated.json` (or add both routes), otherwise Cloudflare blocks them.
- New service worker (cache `openwlm-v7`): users must reload the app (on mobile, fully close the installed app) to get the new call notifications.
- Server tests now require a server started with `NODE_ENV=test` from the repository root (see README).

### Calls
- **"Ringing" only when the callee's device confirms**: the server used to tell the caller "ringing" right after forwarding the call, even when the callee's phone was asleep with a stale connection. The call is now delivered with an acknowledgement (4 s); "ringing" is shown only once a device confirms. Otherwise the caller sees "X doesn't seem reachable on their devices" (`call_waking`).
- **Wake-up by call push**: with no acknowledgement (or no connection but a push subscription), the server sends a high-urgency call push notification (TTL 45 s). The service worker shows it with Answer / Decline and re-shows it every 4 s for up to 30 s (system sound and vibration) to mimic a ringtone. Decline calls the new `POST /api/calls/decline` without opening the app; Answer opens the conversation.
- **Call handed over to the device that wakes up**: the pending call (encrypted offer kept for 60 s) is presented to any device of the callee that connects, or that comes back to the foreground without having been disconnected (suspended page whose connection survived: the app sends `call_resync`). That device then rings for real, and the app closes the ringing notification.
- **End of the call notification**: "Missed call" when the caller hangs up, "Answered on another device" / "Declined" when the call is taken or declined elsewhere (nothing shown on the device where the app is open), and "Missed call" on its own when the call expires without an answer (it used to stay displayed).
- **One incoming call at a time**: a second caller gets "busy" while a call is already ringing for the contact.
- **Notifications in the app's language**: the server does not know the app's language (a per-device setting). It sends a key with a French fallback text; the page stores its language in the `openwlm-prefs` cache and the service worker shows the texts, Answer / Decline included, in that language.
- **Calls keep going with the screen off (Android)**: Chromium (Chrome, Brave…) suspended the page a few seconds after the screen turned off, and the call went silent. Like YouTube, the app now plays a near-silent looping track during the call and shows "Conversation audio with X" in the media notification, which keeps the page alive. The notification's pause button is ignored. Not on iPhone (iOS mutes the microphone of web pages when locked).
- **Screen kept on during video**: while video is flowing (my camera, my screen share or the contact's video), the app asks the system to keep the screen on (Screen Wake Lock API), re-requested when returning to the app and released as soon as the video stops. Audio-only calls let the screen turn off.
- **No sound in audio calls (fixed)**: since audio calls reserve a video channel (to turn on the camera later), the remote sound was played by the same `<video>` element as that empty video track. Chrome and Safari (on mobile especially) do not start playback until a first video frame arrives, so the call stayed silent until someone turned on a camera. The remote sound now plays through a dedicated `<audio>` element, independent from the video; speaker selection applies to it. If the browser blocks automatic playback, a "🔊 Turn on sound" button appears in the call window.
- **Limits**: the ringing uses the system notification sound (no looping ringtone on a sleeping phone without a native app); on iPhone, push only works for the app installed on the home screen (iOS 16.4+) and the repetition is unreliable.
- Tests: `tests/test_call_delivery.js` (ringing after acknowledgement, stale device, handover on reconnect and on return to foreground, decline route, hang-up during wake-up, unreachable callee, second caller busy); E2E: remote audio actually playing in an audio-only call on both sides, keep-alive and media notification with an Android user agent, screen kept on only while video flows.

### Messages
- **Unread indicator**: a conversation with unread messages has a blinking orange tab with a counter, its contact is shown in bold with a "✉ n" badge in the contact list, and the page title shows the total ("(2) OpenWLM"). Everything clears when the conversation is shown with the window in the foreground; a message received in the conversation you are looking at is never counted as unread. Blinking is disabled when the system asks for reduced motion.
- **Tab shown even with no conversation open**: a message received while no conversation was open created a tab that stayed invisible behind the welcome screen. The tab bar now stays visible above it.
- Note: the Aero toast only appears when the OpenWLM window has the focus on desktop; otherwise a system notification is used (if allowed), and on mobile the conversation opens directly.
- **Private messages no longer lost**: loading a conversation's history replaced the displayed list with the server history, so local-only messages vanished — a private message received in a tab that had just opened could disappear right away (the sound played, nothing showed), and private messages never survived a reload. History loading now merges the server history with what only exists on the device (private messages, system lines, messages being sent), in chronological order (`src/utils/historyMerge.ts`).
- **Private messages kept across reloads**: they are now part of the encrypted local copy (Options → Messages, on by default). They are still never stored by the server; without the local copy they are lost on reload, as the option says. Sent private messages keep their private flag once confirmed by the server.
- **Local copy written from what is displayed**: it was rebuilt from a list that might not yet include the messages just read from the copy (no render in between), so private messages could disappear from it at the next reload. It is now written from the same merged list as the display.
- **Local copy deleted for this account only, after confirmation**: unchecking the option or "Delete the local copy" emptied the copy of every account used in the browser, immediately. Only this account's copy is now deleted, after a confirmation inside the tab (private messages only exist there).
- Tests: E2E `e2e/unread.spec.ts`, `e2e/private-history.spec.ts` (message received with the tab closed, reload, never stored by the server, option off with confirmation).

### Options
- **Layout, Messages, Sounds**: these tabs, empty and not clickable until now, work. Settings are stored on the device (`wlm_prefs`), not on the server.
  - **Layout**: show/hide offline contacts (blocked contacts always remain visible), personal messages and the "OpenWLM" test contact; sort by status then name, or by name.
  - **Messages**: emoticons as pictures or text; message times; window shake on a received nudge (otherwise a plain line); automatic playback of received winks (otherwise a "Watch" button in the conversation); encrypted local copy of conversations and a "Delete the local copy" button.
  - **Sounds**: master switch, volume with a Test button (it plays even if its category is off or the status is Busy), per-event switches (message, contact sign-in, nudge, wink, call ringtone, games) and "mute while Busy" (the ringtone stays on). Every sound in the app goes through these rules: SoundManager, game sounds, call ringtone, wink audio.
- **Security**: groups what was scattered across the main menu and the right-click menu — change password, the keys remembered on this device ("Forget this device"), global private mode, my safety number, "Reset my keys" — and adds a **list of blocked contacts** with an Unblock button. The main-menu entries stay where they were.
- **Sign out my other sessions** (Security tab): new `POST /api/sessions/revoke-others` (signed in, rate-limited to 10 per 15 min per account). Same mechanism as a password change: the account's session counter goes up, which invalidates every open session, and this device immediately gets a new valid cookie. The other devices' real-time connections receive `session_revoked` and are closed; their push subscriptions are deleted (a lost phone no longer gets notifications), except this device's. Confirmation inside the tab, no password asked. Signing out on one device still signs out all of them.
- **Revoked devices go back to the sign-in screen**: a device whose session had been revoked (password change, sign-out on another device) stayed on a dead screen. The server now returns a `session_revoked` code (HTTP 401 and real-time connection error); the app checks its session: still valid (another tab of the same browser, whose cookie was just renewed) → it reconnects; revoked → local sign-out (remembered keys and session data deleted; the encrypted local copy of conversations is kept but stays unreadable until the next sign-in with the password; without calling `/api/logout`, which would revoke the requesting device too), with an explanation on the sign-in screen.
- **Reset my keys** now deletes only this account's remembered keys and local copy; the other accounts used in the same browser keep theirs.
- **Change password (fixed and redesigned)**: changing the password had failed since 1.4.0 ("invalid key vault"): the app tried to re-encrypt the session's private key, which is non-extractable, and produced an empty vault. The key is now obtained by decrypting the vault with the current password (which also checks that password on the device). The window is redesigned in the Aero style with the current password, the new password with the same rules and strength meter as sign-up (12 characters minimum), a confirmation field, a check that the new password differs from the current one, and errors shown in the window instead of browser alerts. This device stays connected (its real-time connection is kept), the other devices go back to the sign-in screen.
- **Devices disconnected by the server return to the sign-in screen**: after a password change or a sign-out on another device, the server closes the other devices' real-time connections, and Socket.IO does not reconnect on its own in that case; those devices stayed on a dead screen. The app now checks its session whenever the server closes the connection (valid → reconnect, revoked → sign-in screen), with a second check 1.5 s later so that another tab of the same browser has time to receive a renewed cookie.
- **Connection (diagnostics)**: real-time connection (state, WebSocket or HTTP fallback, server response time, **Reconnect** button), notifications (browser permission, push configured on the server, push enabled on this device, service worker version), calls (on demand, a network test with the server's call settings, without calling anyone: TURN relay configured or not, and whether calls should work over the Internet) and browser (app version, HTTPS, local storage, idle detection, screen kept on, call kept alive with the screen off). **Copy report** gives a text to paste when asking for help, without secrets (no TURN credentials, push address or IP address). The response time goes through the existing real-time connection (`diag_ping`): no new HTTP route.
- The Options window can no longer be taller than the screen (the tab content scrolls, OK / Cancel stay visible), and its tab column is narrower on small screens. The "webcam" checkbox, never saved nor used, is removed.
- Code: `src/utils/appPrefs.ts`, `src/components/OptionsModal.tsx`, `src/components/ConnectionDiagnostics.tsx`. Tests: `tests/test_revoke_sessions.js`; E2E `e2e/options-prefs.spec.ts` (each setting checked for its real effect, blocked list, "phone" and "PC" with two tabs, diagnostic, key reset with another account's data on the device).

### Presence status
- **Whole-computer inactivity (Idle Detection API)**: new opt-in option *Detect inactivity of the whole computer*. Instead of activity inside the OpenWLM window, the automatic "Away" follows keyboard/mouse use in any application, and a locked screen switches to "Away" immediately; activity brings back "Available". A status chosen by hand is never changed.
  - Availability: Chromium-based desktop browsers (Chrome, Edge, Opera) and the Electron client; not Firefox or Safari. HTTPS required.
  - Permission: `idle-detection`, requested when the option is ticked; resumed automatically at startup if already granted. Refused or withdrawn — even during the session — → automatic fallback to in-window inactivity, explained in Options; detection resumes on its own if the permission is granted again.
  - Privacy: the page only gets *active/idle* and *locked/unlocked*; only the resulting status reaches the server. The server sends `Permissions-Policy: idle-detection=(self)`; the Electron client allows the `idle-detection` permission.
  - Fix found while testing: the detector was restarted on every profile update, and the restarted detector first reported "active", cancelling the "Away" it had just set.
  - Code: `src/utils/systemIdle.ts`, `src/hooks/useProfile.ts`; E2E test simulating idle, active, locked screen and a withdrawn then restored permission through the Chromium DevTools protocol.
- **Auto-away setting**: the inactivity delay field can be cleared and retyped (it used to snap to 1, giving "15" or "110"), is bounded to 1–120 minutes (a negative value used to switch to Away almost at once) and is disabled when the option is unchecked. Touch, wheel and scrolling inside the conversation or contact list count as activity (mobile). Activity tracking no longer re-renders the whole app on every mouse move.
- **Status restored on restart**: the status you picked by hand (menu or sign-in screen) is remembered on the device and restored when the app restarts. Inactivity auto-away is never remembered, so the app comes back "Available"; an intentional "Away", "Busy" or "Appear offline" is kept.
- **Server**: the client sends the wanted status in the socket handshake and the server applies it, instead of forcing "online" — "Appear offline" no longer shows you online to your contacts on reconnection. Profile updates (nickname, personal message, avatar, scene) no longer resend a stale status.
- **Second device**: a device without a stored preference no longer forces "Available" over the status chosen on another device still connected; it adopts the current status.
- **Shared computer**: the sign-in screen only preselects the remembered account's own status (no global "last status" inherited from another account), and sends it only if the selector was changed. The server's `status` field in the login response is no longer mistaken for a user choice.

### Notifications
- **Contact sign-in notification**: when a contact signs in, an Aero toast "<name> has just signed in" is shown (desktop, app in the foreground), or a system notification when the app is in the background and notifications are allowed — same rules as message notifications. Clicking it opens the conversation. Silent for 10 s after your own (re)connection, so a server restart does not trigger a burst. Only real sign-ins trigger it (`signedIn` flag): editing a nickname, personal message or avatar no longer does. The text follows a language change during the session.
- **Push notifications in the app's language**: message, nudge and push-test notifications follow the app's language, like the call notifications.

### Games
- **Minesweeper Flags (two-player Minesweeper)**: the version where you have to FIND the mines. 16×16 board, 51 mines, first to 26 wins (no draw possible). A mine gives 1 point and you play again; a number or an empty area (flood fill) passes the turn. One 5×5 bomb per round, usable when at least 3 mines behind; you keep the turn if it finds a mine. Central mine counter, rounds score, Aero styling, available from the Games menu, invitations, docked bar and game resume.
- **Minesweeper Flags look**: the board mirrors the original — sky-blue cloud tiles, golden revealed tiles with bold colored numbers, blue/red pennant flags, navy frame, BLUE and RED player panels (avatar, flag count, bomb button crossed out when unavailable, "It's your turn! Make a move."), star-framed mine counter, dashed outline of the last move in the player's color, and a RESIGN button. Drawn in CSS and inline SVG (no copied assets).
- **Anti-cheat**: the board is generated server-side (`crypto.randomInt`) and the mine positions never leave the server — clients only receive revealed cells, including on resync; remaining mines are shown only once the round is over.
- **Sounds**: dedicated Minesweeper sound effects synthesized with the Web Audio API (reveal, cascade, mine found, opponent's mine, bomb — no audio files). Tic-Tac-Toe, Connect Four and Checkers get their own move sounds (chalk mark, disc drop, wooden piece, capture) — their moves were silent, the requested sound file did not exist. All games share a win jingle, a short loss sound and a neutral draw sound, played once per round; message sounds are no longer used in games.
- **Robustness**: every move handler re-checks the contact relationship (a contact blocked or removed mid-game can no longer play) and is rate-limited (40 moves / 10 s per user); the Tic-Tac-Toe handler checks the game type. The Minesweeper board can no longer stay locked after a lost response; the armed bomb is cleared on turn change, new round and error; board rules come from the server state. Game panels no longer show a broken image for a contact without an avatar.
- **Toolbar**: the "Activities" button, which only opened a Checkers invitation, is removed (all games are in the Games menu).
- Tests: `tests/test_minesweeper_logic.js` (rules), `tests/test_minesweeper_server.js` (full game over sockets, no leak before the end), `e2e/minesweeper.spec.ts` (two browsers, synchronized boards, WebSocket frames inspected).

### Internal & tests
- **Tests can no longer write into a production database**: tests that talk to `localhost:3001` used that port even when it was the production server of the same machine, and their sign-ups created real accounts there. A server started with `NODE_ENV=test` now sends a fingerprint of its database (`X-OpenWLM-Test-Db`, test mode only); `scripts/live_server_guard.mjs` (loaded in every test file and by the preflight) stops the tests if the server on :3001 is not the test server of this checkout.
- Two server tests shared the same user id and could interfere when run in parallel; the logout / `manual_disconnect` test has its own id and a complete cleanup.
- E2E: random failures traced to the sign-up proof of work (random duration, sometimes beyond the specs' sign-up delay under load); the E2E server uses difficulty 10 instead of 17, the real difficulty stays covered by `tests/test_signup_guard.js`.
- The legacy `identify` socket event is removed (server handler, client emit and the dead `alwaysBroadcast` path): sessions are registered by the authenticated connection itself. Audio context resume errors are caught; Minesweeper timers are cleared on unmount.
- WAF rules regenerated (two new routes); `npm audit`: no known vulnerability.

## [1.5.1] - 2026-10-16

### Message signatures
- **Unverifiable messages rejected before decryption**: when the sender's public key is unavailable, the message is now rejected right after the signature step, without using the private key (it was previously decrypted, checked, then rejected; its content was never exposed). Its unauthenticated `mid` is no longer returned, so a forged message cannot feed the replay protection. Visible behavior unchanged ("Message rejected" banner).

## [1.5.0] - 2026-10-16

### Interface
- **Version on the sign-in page**: "OpenWLM v1.5.0 · GitHub" footer, with a link to the repository. The version is read from `package.json` at build time (`__APP_VERSION__`).

### Private mode per conversation (server-side)
- **Persisted state**: new `conversation_privacy` table (one row per direction). `toggle_private_mode` writes only the authenticated user's own row (`socket.user.id`), never one named in the payload; the contact and the user's other sessions are notified (`private_mode_changed`, `private_mode_self_sync`).
- **Server decides**: `send_message` ignores the client's `isPrivate` flag and computes privacy from both users' global flag and both conversation rows; either side can impose privacy, nobody can remove the other's.
- **Resync**: `/api/contacts/:userId` returns `my_private` / `their_private`, so the state is correct after a reconnection without toggling again. The toggle is refused with an explanation when the contact has enabled it.

### Server hardening & anti-abuse
- **Bearer fallback**: an `Authorization: Bearer undefined` / `null` header is ignored and the `HttpOnly` cookie is used instead (fixes intermittent "invalid token" errors when sending a file or a custom emoticon).
- **Asynchronous hashing**: `crypto.pbkdf2` (libuv pool) instead of `pbkdf2Sync` — every login attempt blocked the whole event loop (~113 ms); PBKDF2 parameters are unchanged (existing hashes stay valid).
- **Constant-time login**: a full PBKDF2 is computed even for a non-existent account (anti account-enumeration).
- **Signup**: hashcash proof-of-work bound to the captcha and single-use (`POW_DIFFICULTY`, default 17) + per-IP cap on successful signups over a sliding 24 h (`SIGNUP_IP_DAILY_LIMIT`, default 10).
- **E2EE keys**: the password proof (`authKeyHex`) is now required for every key write, including the first install (prevents installing an attacker-controlled identity on a stolen session).
- **Calls**: `call_accept` / `call_reject` are honored only for an actually pending call (anti "busy" DoS).
- **Crash handling**: clean exit (code 1) on an unhandled error so a supervisor restarts it; exceptions inside Socket.IO handlers are confined to the event. A supervisor (systemd/pm2/Docker) is now mandatory in production — see `docs/DEPLOYMENT.md`.
- **`.env` loading fixed**: moved into a module imported first (`server/loadEnv.js`), so a `JWT_SECRET` (or `VAPID_*`) provided in `.env` is honored before modules initialize. Previously `.env` was loaded in the body of `index.js`, i.e. after `middleware/auth.js` evaluated (`SECRET = getJwtSecret()`), which then fell back to a generated `.jwt_secret`.
- Removed the unused `sqlite3` dependency (−18 packages).

### Calls (WebRTC) — reliability & end-to-end
- **Camera or screen share during an audio call**: audio calls reserve a video transceiver in the offer, so either side can turn on their camera or share their screen with `replaceTrack` (no renegotiation; fallback to renegotiation with an older peer). A camera opened mid-call is released when turned off. An encrypted `media-state` signal tells the peer when video starts or stops ("X turned their camera off").
- **Call setup fixes**: the "connected" state set when the peer's tracks arrive was overwritten by a later "connecting" (call stuck on "Connecting..."), and ICE candidates received before the answer were never applied on the caller side.
- **E2EE**: signaling (SDP/ICE) is encrypted with the existing E2EE (the server becomes a blind relay), and the DTLS fingerprint is signed (RSA-PSS) and verified on receipt (anti-MITM).
- **Network**: configurable ICE servers via `GET /api/rtc-config` (STUN/TURN — static or ephemeral TURN credentials); ICE restart on `disconnected`/`failed` and on socket reconnect; bounded bitrate budgets.
- **UI**: mic/camera on-off, timer, quality indicator, mic/camera/speaker pickers, fullscreen/PiP, screen sharing, responsive layout; looping ring and system notification on incoming call.
- **Non-blocking call window**: a call is no longer a full-viewport overlay that swallowed every click. It is a small window you can drag (clamped to the viewport), minimize/expand without unmounting the WebRTC streams, so the contact list and other conversations stay usable during the call (WLM 2009 style). Only the incoming-call accept/reject decision keeps the centered, dimmed modal; on mobile the window starts minimized (bar above the composer) and the ringing dialog keeps accept/reject fully visible (fixed a truncation caused by the video stage collapsing to zero height).
- **Dynamic adaptation** of bitrate/resolution (`getStats`) and *perfect negotiation*.

### Messaging
- **Catch-up after a disconnection**: open conversations resync incrementally on socket reconnect and when the app returns to the foreground; messages received while offline from a contact whose tab is closed reopen that tab (new `GET /api/conversations/pending`). Local-only messages (private mode, system lines) are kept.
- **Drafts per conversation**: unsent text stays with its tab instead of following you into every conversation.
- **History auto-load**: opening a tab only loads that tab (it used to reload every open tab and drop their local-only messages).
- **Rich input**: typed emoticons (`:)`, `:D`, `(L)`, custom) render as inline images while typing and push the text (no more overlap).
- **Rate limiting**: Wizz and Winks counters are now separate (independent 3/min and 7/min); cleanup window aligned with the handlers.
- **"Not sent" + Resend**: sending (text, file, voice) now waits for the server ack (15 s timeout). On refusal, timeout or disconnection the message is marked "⚠ Not sent" (reason as tooltip) with a Resend button instead of staying "pending" forever. Resending re-signs the message with the original `mid` and the current private-mode setting; the plaintext is kept in memory only.
- **Private mode + offline contact**: nothing is stored server-side, so the message is now explicitly refused (`RECIPIENT_OFFLINE_PRIVATE`) instead of being silently lost while the sender saw "sent". Normal messages are unchanged (stored, delivered on reconnection). Winks follow the same rule (an ack now drives the sender's feedback).
- **Voice clips**: encoded at 32 kbit/s with an automatic 90 s stop (system line), keeping the clip under the 1 MB socket frame limit; oversized payloads are marked "too large" without a resend button.
- **Remaining loss window (known limit)**: in private mode, presence is checked at send time; if the contact disconnects right after, the message can still be lost (no queue). Use normal mode for guaranteed delivery. See `docs/SECURITY_E2E.md`.
- **Idempotent resend (no duplicate)**: the 15 s ack timeout is client-side only, so a late ack means the message was actually accepted. The resend now reuses the original `mid` and the server deduplicates by `(sender_id, mid)` (partial unique index), answering "success" with the existing id without re-delivering or re-notifying — a resend no longer produces a second copy. Private mode has nothing to compare (not persisted); there, the recipient's replay protection (unique `mid`) drops any second live copy. See `docs/SECURITY_E2E.md`.

### Message signatures (authenticated E2EE)
- **Unsigned or unverifiable messages rejected**: only signed and verified messages are displayed. Legacy unsigned (v1) messages are rejected without being decrypted, and signed messages whose sender key is unavailable are rejected too (shown with the "Message rejected" banner). The "contacts who sign" anti-downgrade list is removed.
- Messages are now **signed (RSA-PSS)** in addition to being encrypted: the server can no longer forge a message "from" a contact. New v2 envelope (encrypt-then-sign): signature over a domain-separated canonical string (`openwlm-msg-v2`), `from`/`to`/`mid` duplicated inside the ciphertext (anti-stripping), verification before decryption, content-field allowlist.
- **Display**: valid signature = normal; legacy format / sender key unavailable = "⚠ unverified"; invalid signature or plaintext = "⛔ rejected". Replay protection by message id, anti-downgrade.
- **Calls**: the DTLS fingerprint signature is now mandatory (the cases previously tolerated now reject the signaling).

### Winks
- **Pre-render**: the trailing SWF loop (restart) is removed; audio re-aligned (recomputed offsets); added the missing `bow` thumbnail.

### Documentation
- Tone and formatting cleanup of the README, changelog and docs; docs updated for this release.
- New docs: `docs/SECURITY_E2E.md` (real E2E scope and limits), `docs/CALLS.md`, `docs/DEPLOYMENT.md`, `docs/CLOUDFLARE_WAF.md`.
- **WAF rule generator** (`npm run waf:gen` / `waf:check`) driven by route auditing, with a "don't open wide" self-check and a CI guard.

### Internal
- `src/App.tsx` split into components (`ChatWindow`, `ChatMessageLog`, `ChatToolbar`, `ChatTabsBar`, `ContactRoster`, modals) and hooks (`useMessageCrypto`, `useContacts`, `useGames`, `useCalls`, `useWinksAndNudge`, `useProfile`, `useNotifications`); no functional change.
- npm package renamed `openwlm`.
- Tests: isolated suites `tests/test_conversation_privacy.js` and `tests/test_pending_conversations.js`; Playwright E2E `e2e/calls.spec.ts` (two browsers, audio call → camera → screen share) and `e2e/messages.spec.ts`.

### Desktop client (Electron) renderer hardening
- **Renderer isolation**: `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` and `webSecurity: true` (previously `nodeIntegration: true` / `contextIsolation: false`, which let any injected or remotely loaded content execute arbitrary Node code on the host machine).
- Disabled `nodeIntegrationInWorker`, `allowRunningInsecureContent`, `experimentalFeatures` and `webviewTag`.
- External top-level navigation (`will-navigate`) and new windows (`window.open`, `target=_blank`) are blocked inside the app and delegated to the system browser instead.
- Session permissions restricted to the required `media` (WebRTC calls) and `notifications` (push); every other permission request is denied.

### Security & local contact verification (Safety Number / IndexedDB)
- **Public key fingerprint verification (Safety Number)**:
  - Deterministic canonical SHA-256 fingerprint computed from the contact's public key RSA components (`e`, `kty`, `n`).
  - Formatted into 8 blocks of 4 characters for out-of-band verification (e.g. `A1B2 C3D4 ...`).
  - Key change detection, with revocation of the verified status and an alert banner.
  - Aero SVG shield badge in the conversation header (green with `✓` if verified, red with `?` if unverified).
  - Aero dialog to inspect safety numbers and toggle the verification state.
- **Device vault storage in IndexedDB (`WLM_DeviceVault_v1`)**:
  - Local storage migrated from `localStorage['wlm_verified_contacts_v1']` to IndexedDB's `verified_contacts` object store.
  - Automatic, idempotent migration: the legacy key and flags are removed from `localStorage`.
  - Failure handling: legacy data is kept on store write errors, with a fallback if IndexedDB is disabled.

## [1.4.0] - 2026-10-05

### Notifications & PWA Web Push (desktop & mobile)
- **VAPID Web Push configuration (RFC 8291 / RFC 8292)**:
  - Configuration parameters: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`.
  - `web-push` library with RFC 8291 payload encryption (`aes128gcm`) and RFC 8292 VAPID JWT signatures (`ES256`).
  - Startup validation: environment first, with fallback to the local file `.vapid_keys.json` (chmod `0600`, excluded from git); push is disabled without crashing if keys are missing.
  - `VAPID_PRIVATE_KEY` is never exposed in API payloads, responses, or client bundles.
  - Health check endpoint `GET /api/push/status` reports `available`, `hasVapid`, and `publicKey`.
  - Authenticated test route `POST /api/push/test` sends a test push to registered devices.
  - Automatic pruning of expired or unregistered subscriptions (`HTTP 404 / 410 Gone`) in SQLite `push_subscriptions`.
  - Added key generation utility `scripts/generate_vapid_keys.js`, which refuses to overwrite existing keys unintentionally.
- **Android PWA & background support**:
  - Background notification delivery via Service Worker (`push` and `notificationclick`).
  - Clicking a notification opens and focuses the chat window (`OPEN_CHAT`).
  - Added PWA maskable icons (`pwa-maskable-192x192.png` and `pwa-maskable-512x512.png`) with a `#d5e9f8` solid background and 80% safe zone, to avoid white borders on Android.
- **Desktop notifications & in-app toasts**:
  - Arbitration: Aero in-app toast when the app is in the foreground on PC, native OS notification when in the background, no notification for your own messages or for the focused conversation.
  - Guided permission activation for Microsoft Edge and Windows PWAs, which handle notification requests quietly.

### Real-time multi-session sync
- **Messages delivered to every active session of an account**:
  - Server-side multi-socket tracking (`userId → Set<socketId>`) replacing the former single-socket mapping, which overwrote the previous session on each new connection.
  - Per-user Socket.IO rooms (`user:<id>`) joined on handshake authentication and on `identify`.
  - New messages are delivered to **all** recipient sessions and to the sender's other sessions (no duplicate on the originating session).
  - Nudges, winks, private mode, WebRTC calls, games and status updates migrated to user rooms.
  - Offline status is only broadcast when the account's last session closes.
  - Client-side, messages synced from one of your own other sessions are filed under the correct conversation (the recipient's), with no sound, no notification and no replayed nudge/wink. E2EE unchanged (`keySender` already present).
  - Integration test `tests/test_multi_session_sync.js` (real server on an isolated database, 2 sessions × 2 accounts).

### Conversation tabs
- **Drag-and-drop tab reordering**: horizontal dragging with an insertion indicator, order committed on drop, without affecting opening, closing, the active tab or new-message indicators (`src/utils/TabUtils.ts`, `tests/test_tabs_drag_and_drop.js`).

### Secrets provisioning
- Provisioning script `scripts/provision_vapid.sh` and documented `.env.example`; real keys are never written to a Git-tracked file.
- Secret scanner `scripts/check_secrets.js` (run by `npm test`) and an installable Git pre-commit hook via `scripts/install_git_hooks.sh`.

## [1.3.0] - 2026-10-03

### Security & client persistence
- **Client storage**:
  - JWT tokens, raw RSA private keys, JWKs, encrypted key vaults, and cryptographic blobs removed from browser `localStorage` and `sessionStorage`.
  - `wlm_user` in `localStorage` restricted to an explicit whitelist of non-sensitive display fields: `{ id, username, nickname, avatar, scene, status, rememberMe }`.
  - Startup cleanup that removes residual tokens, legacy private keys, and unauthorized storage keys left over from previous versions.
- **E2EE key storage (`IndexedDB + Web Crypto`)**:
  - Device vault `WLM_DeviceVault_v1` using IndexedDB structured clones to persist private RSA keys as non-extractable `CryptoKey` objects (`extractable: false`).
  - Private key material is not exportable through standard Web Crypto APIs (direct calls to `crypto.subtle.exportKey()` are rejected by browser engines), which significantly reduces exfiltration risk and helps contain sensitive material outside Web Storage.
- **Server-side sessions in `HttpOnly; SameSite=Strict` cookies**:
  - The login endpoint (`/api/login`) issues session tokens as `HttpOnly; SameSite=Strict; Path=/; Max-Age=24h` cookies.
  - Authentication fallback across all Express endpoints and Socket.IO handshakes (`io.use`), accepting both cookie headers and in-memory authorization headers.
  - Session revocation and cookie purge on logout (`/api/logout`).
- **"Remember keys on this device"**:
  - New wording, shorter on mobile: *"Remember my E2EE keys on this device"* / *"Mémoriser mes clés E2EE sur cet appareil"*.
  - Non-blocking: if local persistence fails (e.g. storage quota, private browsing), login continues in memory and a toast explains it.
  - *"Forget this device"* (`Oublier cet appareil`): removes cryptographic keys from IndexedDB, purges local markers, and switches the active session to memory-only without logging out.
- **Padlock indicator**:
  - Replaced the textual topbar badge with a 12px SVG padlock icon next to the status selector, with hover tooltips; works on mobile.
- **Service Worker cache upgrade**:
  - Cache bumped to `openwlm-v4` to force browsers to evict the old cache and load the new bundle.

## [1.2.1] - 2026-10-03

### Visual & assets
- **Alpha transparency for all emoticons (PNG & APNG)**:
  - Removed the white rectangular halos, opaque borders, and matte fringes around emoticons on colored (Aero blue `#3B84D1`) or dark backgrounds.
  - Converted all 59 static emoticon assets from 8-bit GIF89a to 32-bit RGBA PNG files with anti-aliased alpha transparency and edge de-matting.
  - Converted all 10 animated emoticon assets (`cry_smile`, `wink_smile`, `party`, `Sleepy`, `thinking`, `eye-rolling`, `idk`, `Lightning`, `bat`, `cake`) to Animated PNG (APNG) with 8-bit per-frame alpha transparency, keeping the original frame counts and millisecond animation timings.
  - Updated the Add Contact modal placeholder from legacy hotmail to `pseudo@openwlm.dev`.
- **Alpha transparency for the OpenWLM butterfly logo**:
  - Removed the opaque off-white rectangular box around `openwlm_logo.png` visible on dark mode and colored backgrounds.
  - Perimeter BFS flood-fill and multi-pass orthogonal edge de-matting against the background, keeping the butterfly's original colors, shapes, gloss reflections, and the negative space between wings.

## [1.2.0] - 2026-10-03

### Features
- **Emoticons in user nicknames & PSM**:
  - Classic late-2000s emoticons supported inside user nicknames, display names, and personal status messages (PSM).
  - Rendered in the profile editor, contact roster (online, offline, pending), chat tabs, conversation header, message sender titles, game invite banners, docked game pill, scoreboard cards, and WebRTC audio/video calls.
  - Parsed into React nodes with no HTML injection (`dangerouslySetInnerHTML` never used).
  - Fast path for plain-text names without emoticons (regex check, no allocation).
  - `em`-based relative scaling (`1.2em`, max 16px, min 11px) with `-0.18em` vertical alignment, so line heights are unchanged.
  - Text fallback for unrecognized codes and ellipsis truncation on narrow mobile screens.

## [1.1.0] - 2026-10-02

### Features
- **Puissance 4 (Connect Four) 1v1 mini-game**:
  - 7x6 board in late-2000s Aero style (molded blue casing, glossy red and yellow discs).
  - Server-side validation: turn enforcement, gravity row calculation, column overflow rejection, win and draw detection.
  - Gravity drop animations, glow on the winning 4 discs, and hover column guides.
  - Bilingual (FR/EN) turn announcements, banners, and tooltips.
  - Available in the chat games menu, invite banners, docked pill, and the bot test assistant (`/p4` or `/puissance4`).
  - Scales on mobile without horizontal clipping.
  - Inline player color indicator next to player nicknames.

## [1.0.0] - 2026-10-02

This release consolidates the recreation of late-2000s instant messaging (Aero theme) with security hardening, a built-in test assistant contact ("OpenWLM"), and automated regression testing.

### Features

- **System assistant & test contact ("OpenWLM")**:
  - Virtual system contact (ID `-1`) so new users can test the application without a second account.
  - Central empty-state screen with a *"Start a test conversation"* button.
  - Collapsible *"Bot (1)"* section in the contact roster with a `BOT` badge.
  - Built-in test commands: Help (`aide`), Echo (`echo`), Emoticons (`emoticones`), Sounds (`sons`), Wizz/Nudge (`wizz`), Solo Tic-Tac-Toe (`morpion`).
  - Runs entirely client-side: no network traffic, no database writes, no interference with real contacts.
- **End-to-end encrypted (E2EE) custom emoticons**:
  - Custom shortcut management with Zero-Knowledge encryption (AES-256-GCM).
  - Static (PNG, WebP, JPEG) and animated (GIF) image formats.
  - Two rendering sizes generated automatically (inline 19px and standard 50px).
- **Multiplayer activities & mini-games**:
  - Tic-Tac-Toe (Morpion) in real time.
  - Real-time Checkers (Jeu de dames) with server-side validation.
  - Collapsible dock banner to minimize active games without leaving the chat.
- **E2EE file transfer**:
  - Encrypted file sharing between contacts with an automatic 4-hour time-to-live (TTL).
  - Images decrypted in the browser, with lightbox preview.
- **Late-2000s Aero look**:
  - Retro sound effects (logon, message, wizz, call, nudge).
  - Full-screen animated winks, screen-shaking wizz.
  - Display nicknames, personal status messages (PSM), retro avatars, and scenes.
- **Bilingual interface (EN / FR)**:
  - `I18nProvider` with live switching between English and French.
  - Localized authentication, contact roster, chat toolbar, top action bar, message headers, and options dialog.
  - Localized mini-games (Checkers, Tic-Tac-Toe), voice clip player, WebRTC audio/video calls, and custom emoticons modal.
  - No clipping or layout breakage in either language.

---

### Security hardening

#### Priority 1 — Authentication & access control
- **Cryptographic JWT secret**:
  - Static fallback secrets removed.
  - Automatic generation of a 256-bit secret stored in `.jwt_secret` with `0600` file permissions and excluded from Git.
- **Centralized authorization helper `canInteract(senderId, targetId)`**:
  - Server-side check of mutual contact status and absence of blocks.
  - Applied to messages, wizz, winks, WebRTC calls, game invites, and file transfers.
- **Anti identity spoofing**:
  - Immediate rejection when `socket.user.id !== senderId`.
  - Display nicknames (`senderNickname`) recomputed from the SQL database (client-supplied strings are never trusted).
- **Server-enforced Off-The-Record (private mode)**:
  - Non-persistence enforced server-side: if either user has enabled global private mode (`global_private = 1`), messages are never persisted to SQLite, regardless of client parameters.

#### Priority 2 — Data isolation & session revocation
- **File transfer hardening (`/api/files/upload`)**:
  - `canInteract` check before accepting file uploads.
  - **1 GB** storage quota per account with automatic deletion when exceeded.
  - Dedicated rate limiter on uploads: at most 5 uploads per minute per IP (HTTP 429).
  - 24-byte hexadecimal cryptographic access tokens with 4-hour expiration.
- **JWT session revocation (`token_version`)**:
  - Database-backed `token_version` validated on every Express request and WebSocket handshake.
  - Invalidated on password change.
  - `POST /api/logout` endpoint and `manual_disconnect` event incrementing the server-side version.
- **Game invite validation (`game_accept`)**:
  - Requires a prior active invitation in memory, with a 60-second TTL.
  - Single-use on acceptance, so a game session cannot be forged.
- **Custom emoticon cache isolation (`CustomEmoticonsDB`)**:
  - Added a `clearAll()` method that purges local IndexedDB stores (AES keys and blobs) and revokes in-memory blob URLs on logout.

#### Priority 3 — Defense in depth
- **Timing attack protection**:
  - Constant-time password hash comparison using `crypto.timingSafeEqual` on PBKDF2 binary buffers during authentication (`/api/login`) and password updates (`/api/user/change-password`).
- **Memory leak & RAM DoS prevention**:
  - Cleanup every 5 minutes of expired captchas and inactive rate-limit entries.

---

### Bug fixes

- Fixed browser caching of deleted custom emoticon shortcuts.
- Fixed file transfer message attribution displaying *"[Contact] sent you a file"* instead of *"[Contact] says"*.
- Fixed missing online notification sound when a contact connects.
- Aligned Content Security Policy (CSP) headers between direct production and Cloudflare Tunnel configurations.

---

### Infrastructure & testing

- **Automated security-test suite (`tests/audit_security_enforcement.js`)**:
  - Headless test suite issuing direct requests to check that the main client-side restrictions are also enforced server-side.
  - Command: `npm test` / `npm run test:security`.
- **Demo database seeder (`scripts/seed-demo.js`)**:
  - `npm run db:seed` creates fictitious local demonstration accounts (Alice & Bob) with no personal data.
- **Rollback procedures**:
  - Documented cold archive snapshot guidelines before sensitive migrations.

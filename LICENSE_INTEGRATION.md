# License Integration

How the Electron-side license client works, and what the future License
Server needs to implement to plug into it.

## Where it lives

```
electron/license/
├── config.js            centralized configuration (API URL, product id, grace period, timeouts)
├── statuses.js           the LICENSE_STATUS enum — the only source of status strings
├── deviceId.js            stable per-device id (persisted UUID, not MAC-based)
├── store.js                local activation-state cache (encrypted via safeStorage when available)
├── client.js               HTTP client for the three License API endpoints
├── service.js              orchestrates activate/validate/deactivate + offline grace
├── activationWindow.js      creates the pre-launch activation BrowserWindow
└── activation/
    ├── activation.html      activation screen UI
    └── activation.js        activation screen logic (calls window.electronAPI.license)

electron/ipc/licenseHandlers.js   IPC bridge (registers license:* channels)
electron/preload/preload.js       exposes window.electronAPI.license to any renderer
electron/main/main.js             gates app startup on license status; runs periodic validation
electron/main/menu.js             "الترخيص" menu — status / deactivate
```

Everything routes through `service.js`. No other file talks to the HTTP
client or the local cache directly, and no file outside `statuses.js`
hardcodes a status string.

## How activation works

1. On launch, `main.js` calls `licenseService.getStatus()` — a local,
   no-network check.
2. If the cached status is already `ACTIVE` or `OFFLINE_GRACE`, the app
   proceeds straight to normal startup. A background `validateIfDue()` runs
   only if the **persisted 24 h schedule** says a check is due (restarting
   the app several times a day sends at most one request).
3. Otherwise, a dedicated activation window (`electron/license/activation/`)
   is shown instead of the main app. It's a plain BrowserWindow with the
   same secure `webPreferences` as the main window (contextIsolation,
   sandbox, no nodeIntegration) and calls `window.electronAPI.license.activate(key)`.
   Activation / re-activation sends `/licenses/activate` immediately.
4. On success, the activation window closes and the normal app startup
   (embedded server + main window) runs.
5. While the app is running (policy v3):
   - **Full validation once every 24 h** (`VALIDATION_INTERVAL_MS`, 86400 s,
     + up to 5 % jitter), anchored to the persisted `lastServerAnswerAt`,
     so it survives restarts. One self-re-arming timer; no `setInterval`.
   - Failures (offline, DNS, timeout, 429, 5xx, bad JSON) never change the
     status; the retry waits 15 min, doubling up to 6 h.
   - Wake-from-sleep and startup validate only when the 24 h schedule is due.
   - Opening the license panel / `license:getStatus` is a **local read**,
     never a request. `license:revalidate` ("check now") is an explicit
     action, spam-limited to one request per 10 s.
   - Optional **push channel** (`push.js`, SSE) for fast revoke/reactivation
     hints. See `docs/LICENSE_PUSH_SERVER_REQUIREMENTS.md`. Without server
     support the client degrades silently to the 24 h check.
6. Temporary licenses (`expiresAt` set) are EXPIRED locally once the date
   passes, using a clock that cannot be rolled back (persisted high-water
   mark + server `Date` header). Limits: a clock set *forward* is not
   detected, and a device that never talked to the server cannot detect a
   rollback; the server verdict is the real authority. Lifetime licenses
   (`expiresAt: null`) are never expired locally.

Deactivation (Settings panel or the "الترخيص" menu) always calls the
server first; local state is only cleared once the server confirms.

## Lifetime license / offline behavior

This product is sold as a permanent, single-device lifetime license. Once
`activate()` has succeeded (status `ACTIVE` persisted locally), the license
stays valid **indefinitely** from the local cache alone — offline, or with
the License Server unreachable, for any length of time:

- A validation request that fails for any connectivity/server reason (no
  internet, DNS failure, timeout, `ECONNREFUSED`/`ECONNRESET`, the server
  being down, or it answering with a non-authoritative response such as
  HTTP `500`/`502`/`503` or malformed JSON) leaves the cached status
  completely untouched. This is not a grace period that can run out — it
  never expires on its own.
- Only an **explicit, recognized** server verdict (`expired`/`revoked`/
  `invalid`/`device_limit_reached`, etc., as sent by the License API) can
  ever move an activated license to a non-usable status. This is what
  `service.js` tags `meta.verdict === 'server'` on, and it's what
  `main.js`'s runtime shutdown watch keys off — a mere connectivity
  failure (`meta.verdict === 'network'`) never triggers reactivation mode.
- A never-activated install still requires a normal, server-confirmed
  activation — offline/server-down behavior only applies once a license
  has already been successfully activated.
- `OFFLINE_GRACE_PERIOD_MS` in `config.js` is no longer read by
  `service.js`; the setting is unused and kept only for backward
  compatibility with existing deployment configs.

## Configuration

All via environment variables at build/run time (see `electron/license/config.js`):

| Variable | Default | Purpose |
|---|---|---|
| `LICENSE_API_BASE_URL` | `http://localhost:3000/api/v1` | Base URL of the License API |
| `PRODUCT_ID` | `school-accreditation` | Product id sent with every request |
| `OFFLINE_GRACE_PERIOD_HOURS` | `72` | Offline grace window |
| `LICENSE_VALIDATION_INTERVAL_SECONDS` | `86400` | Full re-validation interval (24 hours) |
| `LICENSE_RETRY_BASE_SECONDS` / `LICENSE_RETRY_MAX_SECONDS` | `900` / `21600` | Retry delay after a failed attempt (doubles up to the max) |
| `LICENSE_MANUAL_MIN_SECONDS` | `10` | Minimum gap between two manual "check now" requests |
| `LICENSE_PUSH_ENABLED` | `true` | Push channel on/off (self-disables if the server lacks the endpoint) |
| `LICENSE_PUSH_PATH` | `/licenses/events` | Push endpoint path under the base URL |
| `LICENSE_PUSH_SIGNAL_MIN_SECONDS` / `LICENSE_PUSH_SIGNAL_MAX_PER_HOUR` | `5` / `30` | Rate limits for push-triggered validations |
| `LICENSE_PUSH_IDLE_TIMEOUT_SECONDS` | `90` | Drop/reopen a stream with no heartbeat for this long |
| `LICENSE_REQUEST_TIMEOUT_SECONDS` | `15` | Per-request timeout before treating the server as unreachable |

**The production domain is not known yet — do not hardcode one.** Set
`LICENSE_API_BASE_URL` at build time once it exists.

## Expected API endpoints

Relative to `LICENSE_API_BASE_URL`, all `POST`, JSON in/out:

```
POST /licenses/activate     { licenseKey, productId, deviceId, applicationVersion }
POST /licenses/validate     { licenseKey, productId, deviceId, applicationVersion, activationRef }
POST /licenses/deactivate   { licenseKey, productId, deviceId, activationRef }
```

Expected response shape (fields beyond `status` are optional and the
client tolerates unknown/future ones):

```json
{
  "status": "active | expired | revoked | invalid | device_limit_reached",
  "message": "human-readable reason, shown to the user on failure",
  "expiresAt": "ISO 8601 or null for perpetual",
  "activationRef": "opaque token/id the client echoes back on validate/deactivate"
}
```

Non-2xx HTTP responses are read for a `message`/`error` field if present.
Malformed JSON, timeouts, and connection failures are all handled without
crashing the client (see `client.js` / `service.js`).

**HTTP status and license `status` are independent signals.** HTTP status
communicates the transport/request outcome (did the call reach the server
and get processed); the JSON `status` field communicates the license
decision itself. These do not have to agree, and the client must not assume
they do: the server may legitimately answer a repeat/idempotent activation
with a non-2xx HTTP status (e.g. `409 Conflict`) while the body still
reports `"status": "active"` (for example, "License is already activated on
this device."). `service.js` reads the body's `status` whenever it's a known
value and treats it as authoritative **regardless of the HTTP status code**.
Only when the body has no recognizable `status` (malformed JSON, or an
unknown/future value on a non-2xx response) does the client fall back to the
plain HTTP outcome. A genuine network failure (no response reached the
server at all) is always distinct from this and is what feeds
`SERVER_UNAVAILABLE` / offline-grace handling — an explicit server verdict
(active/expired/revoked/invalid/device-limit) always overrides grace.

## Local development

Run a License API on `http://localhost:3000/api/v1` (or point
`LICENSE_API_BASE_URL` elsewhere), then `npm run dev`. If no such server
exists yet, activation will report `SERVER_UNAVAILABLE` — the retry button
on the activation screen re-attempts the request.

## How the future License Server should integrate

Nothing on the server side is implemented here — this is client-only, by
design. The server needs to:

- Implement the three endpoints above with the response shape described.
- Own license expiration, max-devices-per-license, device binding, device
  reset, revocation, and reactivation — the client already forwards
  `deviceId` and `activationRef` on every call so the server can enforce
  all of this without the client needing changes.
- Return one of the known `status` values on `validate` for anything the
  client should treat as a hard block (`revoked`, `expired`, `invalid`,
  `device_limit_reached`); anything else is currently treated as `active`
  if the HTTP call succeeded, to stay forward-compatible with new statuses
  — tighten this mapping in `service.js#normalizeServerStatus` once real
  status values are finalized.

## What's now superseded

The previous fully-offline, HMAC-checksum, machine-locked license system
(`server/services/licenseService.js`, `server/routes/license.js`,
`scripts/generate-license.js`) is no longer used by the app UI — the
in-page overlay in `app/index.html` that called it was already dead code
(`checkLicense()` was hardcoded to return `true`). Those files are left in
place (marked with a superseded-by comment) rather than deleted, since
removing them wasn't necessary to complete this task and there was no
indication anything else depends on them — delete them once the real
License Server is live and nobody needs to reference the old approach.

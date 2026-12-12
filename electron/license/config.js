'use strict';

/**
 * Centralized configuration for the licensing layer.
 *
 * Nothing else in the licensing code should reference an API URL, product
 * id, or timing constant directly — everything goes through here so the
 * eventual production License Server domain (not known yet) is a one-line
 * change, and so other products can reuse this same Electron client by
 * overriding PRODUCT_ID.
 */

const path = require('path');

// The production domain is NOT known yet — do not invent one. Development
// points at the local License API that will be run alongside this app.
// Override via the LICENSE_API_BASE_URL environment variable at build time.
const LICENSE_API_BASE_URL =
  process.env.LICENSE_API_BASE_URL ||
  'https://school-license-server-production.up.railway.app/api/v1';
// Identifies this product to the (shared, multi-product) License Server.
const PRODUCT_ID = process.env.PRODUCT_ID || 'school-accreditation';

// Unused: this product is a permanent lifetime license, so an activated
// license never expires from a local grace-window computation — see the
// "Lifetime license / offline behavior" section of LICENSE_INTEGRATION.md
// and license/service.js. Kept only for backward compatibility with
// existing deployment configs that still set OFFLINE_GRACE_PERIOD_HOURS.
const OFFLINE_GRACE_PERIOD_MS = Number(process.env.OFFLINE_GRACE_PERIOD_HOURS || 72) * 60 * 60 * 1000;

// ── Validation policy (v3) ──────────────────────────────────────────────
// Full re-validation with the License Server happens at most once every
// 24 hours (86400 s) per device. The schedule is anchored to the PERSISTED
// time of the last server answer (see service.js), not to process start, so
// restarting the app repeatedly does not trigger a validation each time.
//
// Fast revoke/reactivation detection is NOT done by polling. It is done by
// an optional server-push channel (see push.js); the 24 h check is the
// guaranteed fallback if that channel is unsupported or down.
// Override with LICENSE_VALIDATION_INTERVAL_SECONDS (tests / support only).
const DEFAULT_VALIDATION_INTERVAL_SECONDS = 24 * 60 * 60;
const VALIDATION_INTERVAL_MS =
  Number(process.env.LICENSE_VALIDATION_INTERVAL_SECONDS || DEFAULT_VALIDATION_INTERVAL_SECONDS) * 1000;
// Random extra delay (0..5 % of the interval, never earlier) so thousands
// of devices that started together do not all hit the server at once.
const VALIDATION_JITTER_RATIO = 0.05;
// After a failed attempt (offline / server down / 5xx / 429 / bad body) the
// next attempt waits RETRY_BASE, doubling up to RETRY_MAX, and never longer
// than the normal interval. A failure never changes the license status.
const RETRY_BASE_MS = Number(process.env.LICENSE_RETRY_BASE_SECONDS || 15 * 60) * 1000;
const RETRY_MAX_MS = Number(process.env.LICENSE_RETRY_MAX_SECONDS || 6 * 60 * 60) * 1000;
// Minimum gap between two requests caused by "soft" triggers (wake from
// sleep, push signal, manual re-check button) so they cannot become a
// stream of requests. Startup / wake use the 24 h "due" rule instead.
const MANUAL_MIN_INTERVAL_MS = Number(process.env.LICENSE_MANUAL_MIN_SECONDS || 10) * 1000;
const PUSH_SIGNAL_MIN_INTERVAL_MS = Number(process.env.LICENSE_PUSH_SIGNAL_MIN_SECONDS || 5) * 1000;
// Hard cap on push-triggered validations per hour (a hostile/buggy stream
// can never turn into a request flood).
const PUSH_SIGNAL_MAX_PER_HOUR = Number(process.env.LICENSE_PUSH_SIGNAL_MAX_PER_HOUR || 30);

// ── Push channel (Server-Sent Events over HTTPS) ────────────────────────
// ENABLED by default but self-disabling: if the server does not expose the
// endpoint (404/405/501/non-event-stream answer) the client records
// "unsupported" and only re-probes at the next 24 h tick, so today's server
// costs at most one cheap request per device per day. Set
// LICENSE_PUSH_ENABLED=false to switch it off entirely.
// The event is only a HINT: the verdict is always read from /licenses/validate.
// On (re)connect, only run a catch-up validation if the last server answer is older than this.
const PUSH_CATCHUP_MIN_AGE_MS = Number(process.env.LICENSE_PUSH_CATCHUP_MIN_AGE_SECONDS || 60 * 60) * 1000;
const PUSH_ENABLED = String(process.env.LICENSE_PUSH_ENABLED || 'true').toLowerCase() !== 'false';
const PUSH_PATH = process.env.LICENSE_PUSH_PATH || '/licenses/events';
const PUSH_RECONNECT_BASE_MS = Number(process.env.LICENSE_PUSH_RECONNECT_BASE_SECONDS || 5) * 1000;
const PUSH_RECONNECT_MAX_MS = Number(process.env.LICENSE_PUSH_RECONNECT_MAX_SECONDS || 15 * 60) * 1000;
// The server must send a heartbeat (": ping") at least this often; if the
// stream is silent for PUSH_IDLE_TIMEOUT_MS it is considered dead (NAT /
// proxy dropped it silently) and reconnected.
const PUSH_IDLE_TIMEOUT_MS = Number(process.env.LICENSE_PUSH_IDLE_TIMEOUT_SECONDS || 90) * 1000;
const PUSH_CONNECT_TIMEOUT_MS = Number(process.env.LICENSE_PUSH_CONNECT_TIMEOUT_SECONDS || 20) * 1000;
const PUSH_UNSUPPORTED_RETRY_MS = Number(process.env.LICENSE_PUSH_UNSUPPORTED_RETRY_SECONDS || 24 * 60 * 60) * 1000;

// How long a single activate/validate/deactivate request waits before
// being treated as "server unavailable".
const REQUEST_TIMEOUT_MS = Number(process.env.LICENSE_REQUEST_TIMEOUT_SECONDS || 15) * 1000;

// Where local activation state is cached. This is only a cache — the
// server is always the source of truth (see LICENSE_INTEGRATION.md).
//
// Deliberately a SIBLING of userDataDir, not a subfolder inside it: Windows
// uninstall (deleteAppDataOnUninstall) removes the userData folder itself
// so that school data (store.json, logs, backups) starts fresh on
// reinstall — see PROJECT_NOTES.md "Uninstall / reinstall data policy".
// The license cache must survive that removal so an existing activation on
// the same machine is still recognized after reinstall, so it lives next
// to userDataDir instead of inside it. Nothing else about this cache
// changes: still just a JSON file (see store.js), still encrypted with
// safeStorage when available, still only ever consulted alongside the
// server as source of truth.
function getLicenseDir(userDataDir) {
  return path.join(path.dirname(userDataDir), `${path.basename(userDataDir)}-license`);
}

// Product folder names earlier builds used under %APPDATA% (the old
// package.json "productName" was "school systme"; the npm package name is
// also what the NSIS uninstaller derives a folder from). Used ONLY by the
// non-destructive upgrade migration (migration.js) to find existing data.
const LEGACY_APP_FOLDER_NAMES = ['school systme', 'school-accreditation-system'];

module.exports = {
  LICENSE_API_BASE_URL,
  PRODUCT_ID,
  OFFLINE_GRACE_PERIOD_MS,
  DEFAULT_VALIDATION_INTERVAL_SECONDS,
  VALIDATION_INTERVAL_MS,
  VALIDATION_JITTER_RATIO,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  MANUAL_MIN_INTERVAL_MS,
  PUSH_SIGNAL_MIN_INTERVAL_MS,
  PUSH_SIGNAL_MAX_PER_HOUR,
  PUSH_ENABLED,
  PUSH_CATCHUP_MIN_AGE_MS,
  PUSH_PATH,
  PUSH_RECONNECT_BASE_MS,
  PUSH_RECONNECT_MAX_MS,
  PUSH_IDLE_TIMEOUT_MS,
  PUSH_CONNECT_TIMEOUT_MS,
  PUSH_UNSUPPORTED_RETRY_MS,
  LEGACY_APP_FOLDER_NAMES,
  REQUEST_TIMEOUT_MS,
  getLicenseDir,
};

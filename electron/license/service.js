'use strict';

/**
 * Orchestrates activation, validation, and deactivation.
 *
 * This is the only module the rest of the app (IPC handlers) talks to.
 * It owns the local cache (store.js) and the HTTP client (client.js), and
 * is what computes the single `status` value everything else reacts to.
 *
 * Lifetime license: once a license has been successfully activated
 * (status ACTIVE persisted locally), it stays valid indefinitely from the
 * local cache alone — offline, or with the License Server unreachable, for
 * any length of time. A failure to reach the server while re-validating
 * (no internet, DNS failure, timeout, ECONNREFUSED/ECONNRESET, HTTP
 * 500/502/503, etc.) NEVER changes the local status; it is not a "grace
 * period" that can run out. The only thing that can ever move an activated
 * license to EXPIRED/REVOKED/INVALID is an explicit, recognized verdict
 * from the server (see resolveServerVerdict()'s `kind: 'status'`) — the
 * existing revocation mechanism is untouched.
 *
 * v3 policy: full server validation at most once per 24 h (persisted
 * schedule, survives restarts), plus an optional push channel (push.js)
 * for fast revoke/reactivation hints. See LICENSE_INTEGRATION.md.
 */

const { app } = require('electron');
const paths = require('../utils/paths');
const log = require('../utils/logger');
const { LICENSE_STATUS } = require('./statuses');
const config = require('./config');
const deviceIdModule = require('./deviceId');
const store = require('./store');
const client = require('./client');
const push = require('./push');

const licenseDir = config.getLicenseDir(paths.getUserDataDir());

let deviceId = null;
let state = null; // in-memory mirror of the persisted store, kept fresh
let listeners = new Set();

function ensureLoaded() {
  if (state) return;
  deviceId = deviceIdModule.getOrCreateDeviceId(licenseDir);
  state = store.load(licenseDir);
}

function applicationVersion() {
  try {
    return app.getVersion();
  } catch (_err) {
    return '0.0.0';
  }
}

/**
 * @param {{verdict?: 'server'|'network'}} [meta] Passed through to listeners
 *   as a second argument. meta.verdict === 'server' means this status change
 *   came from an explicit, recognized server response (revoked/expired/
 *   invalid/etc as sent by the license API) — as opposed to a mere
 *   connectivity failure, which is tagged 'network' and never changes the
 *   persisted status. Consumers that must never react to connectivity loss
 *   (e.g. closing a running app) key off this flag rather than the status
 *   string alone.
 */
function emit(meta) {
  const snapshot = getStatus();
  for (const fn of listeners) {
    try { fn(snapshot, meta || {}); } catch (err) { log.warn('License status listener threw:', err.message); }
  }
}

/** Subscribe to status changes. Returns an unsubscribe function. */
function onStatusChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Computed status from local cache only — no network call. Used for the
 * fast "can the app open?" decision at startup, and by the IPC handler.
 *
 * Lifetime license: an ACTIVE (or legacy OFFLINE_GRACE) persisted status is
 * returned as-is, with no local date/grace-window computation that could
 * downgrade it. Only an explicit server verdict, applied in validate()
 * below, ever changes the persisted status.
 */
/**
 * Clock used for LOCAL expiry decisions only. Never earlier than the highest
 * time this install has ever seen (our own persisted high-water mark and the
 * server's HTTP Date header), so rolling the PC clock back does not extend a
 * temporary license. Limits: it cannot detect a clock set FORWARD, nor a
 * rollback on a device that has never talked to the server; the server's
 * verdict on the next validation is the real authority. Lifetime licenses
 * (expiresAt null) are not affected by any of this.
 */
function trustedNow() {
  let t = Date.now();
  const hw = state && state.clockHighWater ? Date.parse(state.clockHighWater) : NaN;
  if (Number.isFinite(hw) && hw > t) t = hw;
  return t;
}

function locallyExpired() {
  if (!state.expiresAt) return false; // lifetime: never expires locally
  const exp = Date.parse(state.expiresAt);
  if (!Number.isFinite(exp)) return false; // unparsable date: do not guess, let the server decide
  return trustedNow() > exp;
}

function getStatus() {
  ensureLoaded();
  const persisted = state.status;

  if (persisted === LICENSE_STATUS.ACTIVE || persisted === LICENSE_STATUS.OFFLINE_GRACE) {
    if (locallyExpired()) {
      // Temporary license whose end date has passed (by a clock that cannot be rolled back).
      return { status: LICENSE_STATUS.EXPIRED, expiresAt: state.expiresAt, deviceId, message: 'انتهت صلاحية الترخيص.' };
    }
    return { status: persisted, expiresAt: state.expiresAt, deviceId, message: null };
  }

  return { status: persisted || LICENSE_STATUS.NOT_ACTIVATED, expiresAt: state.expiresAt, deviceId, message: state.lastServerData && state.lastServerData.message };
}

function normalizeServerStatus(rawStatus) {
  const s = String(rawStatus || '').toLowerCase();
  if (['active', 'valid', 'ok'].includes(s)) return LICENSE_STATUS.ACTIVE;
  if (['expired'].includes(s)) return LICENSE_STATUS.EXPIRED;
  if (['revoked', 'cancelled', 'canceled', 'suspended'].includes(s)) return LICENSE_STATUS.REVOKED;
  if (['invalid', 'not_found', 'deleted', 'device_limit_reached', 'device_limit'].includes(s)) return LICENSE_STATUS.INVALID;
  return null; // unknown/future status string — let the caller decide a sensible default
}

/**
 * Resolves the server's semantic license verdict from a client.js response,
 * treating HTTP status and JSON license `status` as independent signals:
 * HTTP status describes whether the request/transport succeeded, the body's
 * `status` field describes the license decision. A non-2xx response can
 * still carry an authoritative decision (e.g. HTTP 409 + {status:"active"}
 * for "already activated on this device"), and that decision must win over
 * the transport-level outcome — otherwise a legitimate ACTIVE verdict gets
 * discarded just because the server didn't answer with a 2xx.
 *
 * Returns one of:
 *   { kind: 'status', status: <LICENSE_STATUS>, data }  explicit, known verdict (any HTTP status)
 *   { kind: 'network', data }                            no response reached the server at all
 *   { kind: 'unknown', data }                             server responded, but no known status in the body
 */
function resolveServerVerdict(res) {
  const data = res.data || {};
  const normalized = normalizeServerStatus(data.status);
  if (normalized) return { kind: 'status', status: normalized, data };
  if (res.networkError) return { kind: 'network', data };
  if (res.ok) {
    // HTTP succeeded but the body had no recognizable status — forward
    // compatible default, per LICENSE_INTEGRATION.md: treat as ACTIVE only
    // when the call itself actually succeeded.
    return { kind: 'status', status: LICENSE_STATUS.ACTIVE, data };
  }
  return { kind: 'unknown', data };
}

let consecutiveFailures = 0; // failed validation attempts in a row (drives retry backoff only)

/** New clockHighWater value: max(now, server Date header, previous mark). Does not mutate state. */
function highWaterWith(serverDateIso) {
  const c = [Date.now(), serverDateIso ? Date.parse(serverDateIso) : NaN, state && state.clockHighWater ? Date.parse(state.clockHighWater) : NaN].filter(Number.isFinite);
  return new Date(Math.max(...c)).toISOString();
}

async function activate(licenseKey) {
  ensureLoaded();
  if (!licenseKey || !String(licenseKey).trim()) {
    return { status: LICENSE_STATUS.INVALID, error: 'يرجى إدخال مفتاح الترخيص.' };
  }

  state = store.save(licenseDir, { ...state, status: LICENSE_STATUS.ACTIVATING });
  emit();

  const res = await client.activate({
    licenseKey: licenseKey.trim(),
    productId: config.PRODUCT_ID,
    deviceId,
    applicationVersion: applicationVersion(),
  });

  const verdict = resolveServerVerdict(res);

  if (verdict.kind === 'network') {
    state = store.save(licenseDir, { ...state, status: LICENSE_STATUS.NOT_ACTIVATED });
    emit();
    return { status: LICENSE_STATUS.SERVER_UNAVAILABLE, error: res.error || 'تعذر تفعيل الترخيص.' };
  }

  if (verdict.kind === 'unknown') {
    // Server responded (2xx or not) but with no recognizable license
    // status — e.g. malformed JSON. Don't silently grant access.
    state = store.save(licenseDir, { ...state, status: LICENSE_STATUS.NOT_ACTIVATED });
    emit();
    return { status: LICENSE_STATUS.INVALID, error: res.error || verdict.data.message || 'تعذر تفعيل الترخيص.' };
  }

  const { status: normalized, data } = verdict;

  if (normalized !== LICENSE_STATUS.ACTIVE) {
    state = store.save(licenseDir, { ...state, status: LICENSE_STATUS.NOT_ACTIVATED });
    emit();
    return { status: normalized, error: data.message || 'تعذر تفعيل الترخيص.' };
  }

  const now = new Date().toISOString();
  state = store.save(licenseDir, {
    ...state,
    status: LICENSE_STATUS.ACTIVE,
    licenseKey: licenseKey.trim(),
    productId: config.PRODUCT_ID,
    deviceId,
    activationRef: data.activationRef || data.token || data.activationId || null,
    expiresAt: data.expiresAt || null,
    lastValidatedAt: now,
    lastServerAnswerAt: now,
    lastValidationAttemptAt: now,
    clockHighWater: highWaterWith(res.serverDate),
    lastServerData: data,
  });
  consecutiveFailures = 0;
  if (periodicRunning) ensurePush();
  emit();
  return { status: LICENSE_STATUS.ACTIVE, expiresAt: state.expiresAt };
}

/**
 * Contact the server to re-check the license. Called on startup, on an
 * interval while running, and after reconnecting to the internet. Purely
 * best-effort for an already-activated (lifetime) license: a network/server
 * failure leaves the cached status untouched; only an explicit server
 * verdict ever changes it.
 */
async function runValidation() {
  ensureLoaded();
  if (!state.licenseKey) {
    return getStatus(); // never activated — nothing to validate
  }

  // Persist the attempt time BEFORE the request: this is what stops a
  // crash-looping / frequently restarted app from hammering the server.
  state = store.save(licenseDir, { ...state, lastValidationAttemptAt: new Date().toISOString(), clockHighWater: highWaterWith(null) });

  const res = await client.validate({
    licenseKey: state.licenseKey,
    productId: state.productId || config.PRODUCT_ID,
    deviceId,
    applicationVersion: applicationVersion(),
    activationRef: state.activationRef,
  });

  const verdict = resolveServerVerdict(res);

  // Always log what validate() actually resolved to — this is the single
  // most useful trace point for "why didn't the app react to a revoke":
  // if a real revocation never shows up here as kind=status/REVOKED, the
  // break is upstream of this file (wrong LICENSE_API_BASE_URL, the
  // request never reaching the real License Server, or an unexpected
  // response shape), not in how main.js reacts to it.
  log.info(
    `License validate() resolved: kind=${verdict.kind}` +
    (verdict.status ? `, status=${verdict.status}` : '') +
    `, http=${res.httpStatus === undefined ? 'n/a' : res.httpStatus}` +
    (res.networkError ? ', networkError=true' : '')
  );

  if (verdict.kind === 'network' || verdict.kind === 'unknown') {
    // Lifetime license: no internet, DNS failure, timeout, ECONNREFUSED/
    // ECONNRESET, the License Server being down, or it responding with a
    // non-authoritative body (HTTP 500/502/503, malformed JSON, etc.) must
    // never deactivate or lock an already-activated license. Leave the
    // cached status exactly as it is — do not persist any change — and let
    // the caller keep using it. This is not a bypass: only an explicit,
    // recognized server verdict (the branch below) can ever move the
    // license to EXPIRED/REVOKED/INVALID.
    if (verdict.kind === 'unknown') {
      log.warn('License validation request failed (non-network, no recognizable status):', res.error);
    }
    consecutiveFailures++;
    emit({ verdict: 'network' });
    return getStatus();
  }

  const { status: normalized, data } = verdict;
  consecutiveFailures = 0;
  const answeredAt = new Date().toISOString();

  if (normalized === LICENSE_STATUS.ACTIVE) {
    const now = answeredAt;
    state = store.save(licenseDir, {
      ...state,
      lastServerAnswerAt: now,
      clockHighWater: highWaterWith(res.serverDate),
      status: LICENSE_STATUS.ACTIVE,
      expiresAt: data.expiresAt !== undefined ? data.expiresAt : state.expiresAt,
      activationRef: data.activationRef || data.token || state.activationRef,
      lastValidatedAt: now,
      lastServerData: data,
    });
  } else {
    // Explicit non-active verdict (expired/revoked/invalid/device limit)
    // always overrides any local grace state — no hidden bypass.
    state = store.save(licenseDir, { ...state, status: normalized, lastServerData: data, lastServerAnswerAt: answeredAt, clockHighWater: highWaterWith(res.serverDate) });
  }
  // This branch (verdict.kind === 'status') is always an explicit, known
  // verdict from the server, whether ACTIVE or not.
  emit({ verdict: 'server' });
  return getStatus();
}

async function deactivate() {
  ensureLoaded();
  if (!state.licenseKey) {
    state = store.clear(licenseDir);
    push.stop();
    emit();
    return { status: LICENSE_STATUS.NOT_ACTIVATED, error: null };
  }

  const res = await client.deactivate({
    licenseKey: state.licenseKey,
    productId: state.productId || config.PRODUCT_ID,
    deviceId,
    activationRef: state.activationRef,
  });

  // Same HTTP-status-vs-license-status separation as activate()/validate():
  // an explicit, known license status in the body is authoritative even on
  // a non-2xx response. If the server says this device is still ACTIVE,
  // deactivation did not take effect regardless of HTTP status. If it says
  // the license is no longer valid for this device (expired/revoked/
  // invalid/device-limit), that is itself confirmation it's safe to clear
  // the local copy. Only when the body carries no recognizable status do we
  // fall back to the plain transport-level outcome, as before.
  const data = res.data || {};
  const normalized = normalizeServerStatus(data.status);

  if (normalized === LICENSE_STATUS.ACTIVE) {
    return { status: getStatus().status, error: data.message || 'تعذر إلغاء تفعيل الترخيص.' };
  }
  if (normalized) {
    state = store.clear(licenseDir);
    push.stop();
    emit();
    return { status: LICENSE_STATUS.NOT_ACTIVATED, error: null };
  }

  if (!res.ok) {
    // Server-first: local state is only cleared after server confirmation.
    return { status: getStatus().status, error: res.error || 'تعذر إلغاء تفعيل الترخيص. تحقق من الاتصال بالإنترنت وحاول مجددًا.' };
  }

  state = store.clear(licenseDir);
  push.stop();
  emit();
  return { status: LICENSE_STATUS.NOT_ACTIVATED, error: null };
}

// ── Scheduling & request de-duplication ──────────────────────────────────
// Triggers: persisted 24 h schedule (this file), app startup and wake from
// sleep (both only when a validation is DUE), push hints (push.js), and the
// manual "re-check" action. Opening the license panel / asking for the
// status is a pure local read and never touches the network.
let inFlight = null;
let lastValidateStartedAt = 0;

function validate() {
  if (inFlight) return inFlight;
  ensureLoaded();
  if (state.licenseKey) lastValidateStartedAt = Date.now();
  inFlight = runValidation().finally(() => { inFlight = null; });
  return inFlight;
}

/** Like validate(), but resolves with the cached status (no request) if a
 *  validation was started less than `minAgeMs` ago. */
function validateIfStale(minAgeMs = config.MANUAL_MIN_INTERVAL_MS) {
  if (inFlight) return inFlight;
  if (Date.now() - lastValidateStartedAt < minAgeMs) return Promise.resolve(getStatus());
  return validate();
}

/** Milliseconds until the next validation is due (0 = due now). Based on PERSISTED timestamps. */
function msUntilDue(now = Date.now()) {
  ensureLoaded();
  const answered = Math.max(Date.parse(state.lastServerAnswerAt) || 0, Date.parse(state.lastValidatedAt) || 0);
  const attempted = Date.parse(state.lastValidationAttemptAt) || 0;
  const dueByAnswer = answered ? answered + config.VALIDATION_INTERVAL_MS : 0;
  // After a failed attempt wait the (shorter) retry delay measured from that attempt.
  const retryDelay = consecutiveFailures > 0 ? retryDelayMs() : 0;
  const dueByRetry = attempted && consecutiveFailures > 0 ? attempted + retryDelay : 0;
  // Within one run a failure schedules a retry; across restarts the persisted
  // attempt time alone throttles (never re-ask sooner than the base retry delay).
  const dueByRestartGuard = attempted ? attempted + Math.min(config.RETRY_BASE_MS, config.VALIDATION_INTERVAL_MS) : 0;
  return Math.max(0, Math.max(dueByAnswer, dueByRetry, dueByRestartGuard) - now);
}

function retryDelayMs() {
  const exp = config.RETRY_BASE_MS * 2 ** Math.max(0, consecutiveFailures - 1);
  return Math.min(exp, config.RETRY_MAX_MS, config.VALIDATION_INTERVAL_MS);
}

/**
 * Validate only if the persisted 24 h schedule says so. Used for app
 * startup and wake-from-sleep: restarting the app N times in a day sends at
 * most one request, not N.
 */
function validateIfDue() {
  ensureLoaded();
  if (!state.licenseKey) return Promise.resolve(getStatus());
  if (inFlight) return inFlight;
  if (msUntilDue() > 0) return Promise.resolve(getStatus());
  return validate();
}

let validationTimer = null;
let periodicRunning = false;

function nextDelayMs() {
  const base = msUntilDue();
  // Jitter is proportional to the wait (never negative => never earlier than due).
  const basis = base > 0 ? base : Math.min(config.RETRY_BASE_MS, config.VALIDATION_INTERVAL_MS);
  const jitter = Math.random() * config.VALIDATION_JITTER_RATIO * basis;
  // floor protects against a 0 ms busy loop.
  return Math.max(base + jitter, 20);
}

function armTimer() {
  if (!periodicRunning) return;
  if (validationTimer) clearTimeout(validationTimer);
  validationTimer = setTimeout(async () => {
    validationTimer = null;
    try {
      await validateIfDue();
      push.reprobe();
    } catch (err) {
      log.error('Periodic license validation failed:', err.message);
    }
    armTimer();
  }, Math.min(nextDelayMs(), 2 ** 31 - 1));
  validationTimer.unref();
}

function pushCredentials() {
  ensureLoaded();
  if (!state.licenseKey) return null;
  return { licenseKey: state.licenseKey, productId: state.productId || config.PRODUCT_ID, deviceId, activationRef: state.activationRef };
}

function ensurePush() {
  push.start({
    getCredentials: pushCredentials,
    // A push event is only a HINT: ask the server (rate-limited). A reconnect
    // "catch-up" only validates if the last server answer is already old, so
    // restarting the app never causes a validation just because the stream opened.
    onSignal: (evt) => {
      if (evt && evt.catchUp) {
        const answered = Math.max(Date.parse(state && state.lastServerAnswerAt) || 0, Date.parse(state && state.lastValidatedAt) || 0);
        if (Date.now() - answered < config.PUSH_CATCHUP_MIN_AGE_MS) return;
      }
      validateIfStale(config.PUSH_SIGNAL_MIN_INTERVAL_MS)
        .catch((err) => log.warn('Push-triggered license validation failed:', err.message));
    },
  });
}

/**
 * Start background validation: ONE self-re-arming timer anchored to the
 * persisted schedule (24 h + up to 5 % jitter), plus the optional push
 * channel. Safe to call more than once. Sends nothing immediately.
 */
function startPeriodicValidation() {
  if (periodicRunning) return;
  periodicRunning = true;
  armTimer();
  ensurePush();
}

function stopPeriodicValidation() {
  periodicRunning = false;
  if (validationTimer) clearTimeout(validationTimer);
  validationTimer = null;
  push.stop();
}

module.exports = {
  getStatus,
  activate,
  validate,
  validateIfStale,
  validateIfDue,
  msUntilDue,
  deactivate,
  onStatusChange,
  startPeriodicValidation,
  stopPeriodicValidation,
};

'use strict';

/**
 * The ONE place that knows how to talk HTTP/JSON to the future License API.
 *
 * The rest of the app (and the licensing service itself) never sees a URL,
 * a fetch call, or an HTTP status code — it calls activate()/validate()/
 * deactivate() and gets back a normalized { ok, status, data, error } shape.
 * This is what lets the real License Server slot in later without touching
 * anything above this file.
 *
 * Expected (future) endpoints, relative to LICENSE_API_BASE_URL:
 *   POST /licenses/activate
 *   POST /licenses/validate
 *   POST /licenses/deactivate
 * Request body fields: licenseKey, productId, deviceId, applicationVersion.
 */

const { LICENSE_API_BASE_URL, REQUEST_TIMEOUT_MS, PUSH_PATH } = require('./config');
const log = require('../utils/logger');

/** The server's own clock from the HTTP Date header (ISO string) or null. Used only as a clock-rollback reference. */
function headerDate(res) {
  try {
    const raw = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('date') : null;
    const t = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  } catch (_e) { return null; }
}

async function post(endpoint, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${LICENSE_API_BASE_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    let data = null;
    let parseError = null;
    try {
      data = await res.json();
    } catch (err) {
      parseError = err;
    }

    if (parseError) {
      return { ok: false, networkError: false, malformed: true, httpStatus: res.status, data: null, serverDate: headerDate(res), error: 'استجابة غير صالحة من خادم التراخيص.' };
    }

    if (!res.ok) {
      // `ok: false` here reflects the HTTP status only. `data` (the parsed
      // JSON body) is still returned as-is — a non-2xx response can carry a
      // meaningful license `status` (e.g. HTTP 409 + {status:"active"} for
      // "already activated on this device"), and it's up to service.js, not
      // this layer, to decide whether that body's status overrides the
      // transport-level outcome.
      return {
        ok: false,
        networkError: false,
        malformed: false,
        httpStatus: res.status,
        data,
        serverDate: headerDate(res),
        error: (data && (data.message || data.error)) || `فشل الطلب (HTTP ${res.status}).`,
      };
    }

    return { ok: true, networkError: false, malformed: false, httpStatus: res.status, data, serverDate: headerDate(res), error: null };
  } catch (err) {
    // Covers connection refused, DNS failure, and our own abort-on-timeout.
    log.warn(`License API request to ${endpoint} failed:`, err.message);
    return { ok: false, networkError: true, malformed: false, httpStatus: null, data: null, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

function activate({ licenseKey, productId, deviceId, applicationVersion }) {
  return post('/licenses/activate', { licenseKey, productId, deviceId, applicationVersion });
}

function validate({ licenseKey, productId, deviceId, applicationVersion, activationRef }) {
  return post('/licenses/validate', { licenseKey, productId, deviceId, applicationVersion, activationRef });
}

function deactivate({ licenseKey, productId, deviceId, activationRef }) {
  return post('/licenses/deactivate', { licenseKey, productId, deviceId, activationRef });
}

/**
 * Opens the optional server-push event stream (SSE over a POST so the
 * license key never appears in a URL/log). Returns the raw fetch Response;
 * push.js owns parsing, timeouts and reconnects. Throws on network failure.
 */
function openEventStream({ licenseKey, productId, deviceId, activationRef, lastEventId }, signal) {
  return fetch(`${LICENSE_API_BASE_URL}${PUSH_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Cache-Control': 'no-cache' },
    body: JSON.stringify({ licenseKey, productId, deviceId, activationRef, lastEventId: lastEventId || null }),
    signal,
  });
}

module.exports = { activate, validate, deactivate, openEventStream };

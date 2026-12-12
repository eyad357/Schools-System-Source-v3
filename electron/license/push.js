'use strict';

/**
 * Optional server-push channel ("something changed about my license").
 *
 * What it is: one long-lived HTTPS request (Server-Sent Events) opened by
 * the app to the License Server. NAT/firewall friendly because the app
 * dials OUT over ordinary HTTPS on 443 — no inbound port is needed.
 *
 * What it is NOT: a source of truth. An event only wakes the client up; the
 * client then asks the normal /licenses/validate endpoint (over the same
 * trusted HTTPS base URL) and applies THAT response with the existing,
 * unchanged rules. So a forged, duplicated, malformed or unknown event can
 * never revoke anything by itself — worst case it causes one rate-limited
 * validate request.
 *
 * Self-protection:
 *  - capability probe: 404/405/501/other 4xx or a non-event-stream answer
 *    => "unsupported", no retry until PUSH_UNSUPPORTED_RETRY_MS (24 h);
 *  - exponential backoff + jitter on 429/5xx/network errors;
 *  - idle watchdog: a stream silent for PUSH_IDLE_TIMEOUT_MS is dropped and
 *    reopened (silent NAT / proxy timeouts);
 *  - signal rate limiting (min gap + max per hour) and event-id de-dupe;
 *  - plain http:// is refused except for loopback (tests), so a downgraded
 *    URL can never carry the license key in clear text.
 *
 * The 24 h periodic validation in service.js always runs regardless.
 * Server requirements are in docs/LICENSE_PUSH_SERVER_REQUIREMENTS.md.
 */

const config = require('./config');
const client = require('./client');
const log = require('../utils/logger');

const KNOWN_EVENT_TYPES = new Set([
  'license.changed', 'license.revoked', 'license.suspended', 'license.reactivated',
  'license.updated', 'license.expired', 'license.deleted', 'changed', 'revoked',
]);

let handlers = null; // { getCredentials, onSignal }
let running = false;
let abort = null;
let reconnectTimer = null;
let idleTimer = null;
let failures = 0;
let unsupportedUntil = 0;
let generation = 0; // invalidates callbacks of an older connection
const seenIds = [];
let lastEventId = null; // sent on reconnect so the server can replay missed events
let signalTimes = [];

const stats = { opened: 0, events: 0, signals: 0, ignored: 0, duplicates: 0, rateLimited: 0, unsupported: false, connected: false };

function isSafeUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname);
  } catch (_e) { return false; }
}

function clearTimers() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (idleTimer) clearTimeout(idleTimer);
  reconnectTimer = idleTimer = null;
}

function backoffDelay() {
  const exp = Math.min(config.PUSH_RECONNECT_MAX_MS, config.PUSH_RECONNECT_BASE_MS * 2 ** Math.max(0, failures - 1));
  return Math.round(exp * (0.75 + Math.random() * 0.5)); // ±25 % jitter
}

function scheduleReconnect(delay) {
  if (!running) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, delay);
  if (reconnectTimer.unref) reconnectTimer.unref();
}

function armIdleWatchdog(myGen) {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (myGen !== generation) return;
    log.warn('License push stream idle too long; reconnecting.');
    if (abort) abort.abort();
  }, config.PUSH_IDLE_TIMEOUT_MS);
  if (idleTimer.unref) idleTimer.unref();
}

/** Parses one SSE message block into {event, data, id}. Comments (": ping") yield null. */
function parseBlock(block) {
  let event = 'message', id = null; const data = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const i = line.indexOf(':');
    const field = i === -1 ? line : line.slice(0, i);
    const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    else if (field === 'id') id = value;
  }
  if (!data.length && event === 'message') return null;
  return { event, id, data: data.join('\n') };
}

/**
 * Decides whether one received message is a valid license-change hint.
 * Anything unknown / malformed / repeated is ignored and counted.
 */
function handleMessage(msg) {
  stats.events++;
  let payload = null;
  try { payload = msg.data ? JSON.parse(msg.data) : null; } catch (_e) { payload = null; }
  const type = (payload && typeof payload.type === 'string' && payload.type) || msg.event;
  if (!KNOWN_EVENT_TYPES.has(type)) { stats.ignored++; return false; }

  const eventId = msg.id || (payload && (payload.id || payload.seq)) || null;
  if (eventId != null) {
    const key = String(eventId);
    if (seenIds.includes(key)) { stats.duplicates++; return false; }
    seenIds.push(key); if (seenIds.length > 100) seenIds.shift();
    lastEventId = key;
  }

  const now = Date.now();
  signalTimes = signalTimes.filter((t) => now - t < 3600 * 1000);
  if (signalTimes.length >= config.PUSH_SIGNAL_MAX_PER_HOUR) { stats.rateLimited++; log.warn('License push signals rate-limited (hourly cap).'); return false; }
  signalTimes.push(now);

  stats.signals++;
  try { handlers.onSignal({ type, id: eventId }); } catch (err) { log.warn('License push signal handler threw:', err.message); }
  return true;
}

async function connect() {
  if (!running) return;
  const myGen = ++generation;
  const creds = handlers.getCredentials();
  if (!creds || !creds.licenseKey) return; // nothing to listen for

  if (!isSafeUrl(config.LICENSE_API_BASE_URL)) { log.warn('License push disabled: base URL is not https.'); stats.unsupported = true; return; }

  abort = new AbortController();
  const connectTimer = setTimeout(() => abort.abort(), config.PUSH_CONNECT_TIMEOUT_MS);
  let opened = false;
  try {
    const res = await client.openEventStream({ ...creds, lastEventId }, abort.signal);
    clearTimeout(connectTimer);
    if (myGen !== generation) { try { abort.abort(); } catch (_e) { /* */ } return; }

    const type = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
    if (!res.ok || !type.includes('text/event-stream')) {
      const retryable = res.status === 429 || res.status >= 500;
      try { abort.abort(); } catch (_e) { /* */ }
      if (retryable) { failures++; scheduleReconnect(backoffDelay()); return; }
      // 404/405/501/other 4xx or an unexpected body: this server has no push endpoint (yet).
      stats.unsupported = true; stats.connected = false;
      unsupportedUntil = Date.now() + config.PUSH_UNSUPPORTED_RETRY_MS;
      log.info(`License push not supported by server (http=${res.status}, type=${type || 'n/a'}); relying on the 24 h check.`);
      scheduleReconnect(config.PUSH_UNSUPPORTED_RETRY_MS);
      return;
    }

    opened = true; failures = 0; stats.opened++; stats.connected = true; stats.unsupported = false;
    log.info('License push stream connected.');
    armIdleWatchdog(myGen);
    // Events may have been missed while we were disconnected: ask once (rate-limited by the caller).
    try { handlers.onSignal({ type: 'reconnected', id: null, catchUp: true }); } catch (_e) { /* */ }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (myGen !== generation) return;
      armIdleWatchdog(myGen);
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
        const msg = parseBlock(block);
        if (msg) handleMessage(msg);
      }
      if (buf.length > 64 * 1024) buf = ''; // never let a hostile stream grow memory
    }
  } catch (err) {
    clearTimeout(connectTimer);
    if (myGen !== generation) return;
    log.warn('License push stream error:', err && err.message);
  }
  if (myGen !== generation || !running) return;
  stats.connected = false;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  failures = opened ? 1 : failures + 1;
  scheduleReconnect(backoffDelay());
}

/**
 * @param {{getCredentials: () => object|null, onSignal: (e: object) => void}} h
 */
function start(h) {
  if (!config.PUSH_ENABLED) return false;
  handlers = h;
  if (running) return true;
  running = true;
  failures = 0;
  if (Date.now() < unsupportedUntil) { scheduleReconnect(unsupportedUntil - Date.now()); return true; }
  connect();
  return true;
}

/** Called by the 24 h tick: lets an "unsupported" server be re-probed (it may have been upgraded). */
function reprobe() {
  if (!running || stats.connected) return;
  unsupportedUntil = 0;
  failures = 0;
  scheduleReconnect(1000);
}

function stop() {
  running = false;
  generation++;
  clearTimers();
  if (abort) { try { abort.abort(); } catch (_e) { /* */ } abort = null; }
  stats.connected = false;
}

function getState() { return { running, ...stats, failures }; }

module.exports = { start, stop, reprobe, getState, _parseBlock: parseBlock, _handleMessage: handleMessage, _isSafeUrl: isSafeUrl };

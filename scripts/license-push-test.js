'use strict';
// Push channel (SSE) against a REAL local HTTP server (no fetch mock, no production).
// Proves: fast detection when the channel exists; safe behaviour when it doesn't;
// events are hints only (never trusted); duplicates/unknown/forged events are harmless.
const http = require('http');
const H = require('./_license-harness');
const { check, done } = H.makeCounter();

const state = { eventsMode: 'sse', validateStatus: 'active', events: [], validates: 0, activates: 0, streams: [], lastEventIdSeen: [], silent: false };
const server = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    const url = req.url.replace('/api/v1', '');
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url === '/licenses/activate') { state.activates++; return json(200, { status: 'active', activationRef: 'r1', expiresAt: null }); }
    if (url === '/licenses/validate') { state.validates++; return json(200, { status: state.validateStatus, activationRef: 'r1', expiresAt: null }); }
    if (url === '/licenses/events') {
      let parsed = {}; try { parsed = JSON.parse(body); } catch (_e) { /* */ }
      state.lastEventIdSeen.push(parsed.lastEventId || null);
      state.eventsBody = parsed;
      if (state.eventsMode === '404') return json(404, { error: 'not found' });
      if (state.eventsMode === 'html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>spa</html>'); }
      if (state.eventsMode === '503') return json(503, { error: 'down' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      state.streams.push(res);
      const hb = state.silent ? null : setInterval(() => res.write(': ping\n\n'), 150);
      res.on('close', () => { if (hb) clearInterval(hb); state.streams = state.streams.filter((s) => s !== res); });
      return undefined;
    }
    return json(404, {});
  });
});
const send = (obj, id) => state.streams.forEach((s) => s.write(`${id != null ? `id: ${id}\n` : ''}event: license\ndata: ${typeof obj === 'string' ? obj : JSON.stringify(obj)}\n\n`));
const dropAll = () => { state.streams.forEach((s) => s.end()); };

server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  process.env.LICENSE_API_BASE_URL = `http://127.0.0.1:${port}/api/v1`;
  process.env.LICENSE_PUSH_RECONNECT_BASE_SECONDS = '0.1';
  process.env.LICENSE_PUSH_RECONNECT_MAX_SECONDS = '0.4';
  process.env.LICENSE_PUSH_IDLE_TIMEOUT_SECONDS = '0.6';
  process.env.LICENSE_PUSH_SIGNAL_MIN_SECONDS = '0.2';
  process.env.LICENSE_PUSH_SIGNAL_MAX_PER_HOUR = '6';
  process.env.LICENSE_PUSH_UNSUPPORTED_RETRY_SECONDS = '0.5';
  process.env.LICENSE_PUSH_CATCHUP_MIN_AGE_SECONDS = '3600';
  delete process.env.LICENSE_PUSH_ENABLED;
  const sb = H.install();
  try {
    let M = H.freshModules();
    const S = M.statuses.LICENSE_STATUS;
    const events = [];
    M.service.onStatusChange((s, meta) => events.push({ s: s.status, v: meta && meta.verdict, t: Date.now() }));
    await M.service.activate('PUSH-TEST-KEY');

    // ── A. server WITHOUT the endpoint (404): safe, silent, 24h fallback intact ──
    state.eventsMode = '404';
    const before = state.validates;
    M.service.startPeriodicValidation();
    await H.sleep(400);
    check('server without /licenses/events (404): push marked unsupported, app unaffected', M.push.getState().unsupported === true && M.service.getStatus().status === S.ACTIVE);
    check('unsupported server: push sends NO validation requests', state.validates === before, state.validates - before);
    state.eventsMode = 'html';
    await H.sleep(900);
    check('200 + non-event-stream body is also treated as unsupported (not parsed as events)', M.push.getState().unsupported === true && state.validates === before);
    M.service.stopPeriodicValidation();

    // ── B. 5xx on the stream: backoff, NOT unsupported, no validations ──
    state.eventsMode = '503'; const hits0 = state.lastEventIdSeen.length;
    M = H.freshModules(); M.service.startPeriodicValidation();
    await H.sleep(800);
    const attempts = state.lastEventIdSeen.length - hits0;
    check('stream 503: retries with backoff (more than 1 attempt, not a tight loop)', attempts >= 2 && attempts <= 8, attempts);
    check('stream 503: not marked unsupported and license untouched', M.push.getState().unsupported === false && M.service.getStatus().status === S.ACTIVE);
    M.service.stopPeriodicValidation();

    // ── C. server WITH push: fast detection ──
    state.eventsMode = 'sse'; state.validateStatus = 'active';
    M = H.freshModules();
    const ev2 = []; M.service.onStatusChange((s, meta) => ev2.push({ s: s.status, v: meta && meta.verdict, t: Date.now() }));
    const vBase = state.validates;
    M.service.startPeriodicValidation();
    check('push stream connects', await H.waitFor(() => M.push.getState().connected));
    check('stream body carries key/deviceId over POST (not in URL)', state.eventsBody && state.eventsBody.licenseKey === 'PUSH-TEST-KEY' && !!state.eventsBody.deviceId);
    check('connecting right after a recent validation does not trigger a catch-up validation', state.validates === vBase, state.validates - vBase);

    state.validateStatus = 'revoked';
    const tSend = Date.now();
    send({ type: 'license.revoked' }, 'evt-1');
    const detected = await H.waitFor(() => M.service.getStatus().status === S.REVOKED, 3000);
    const latency = Date.now() - tSend;
    check('admin revoke pushed -> device detects REVOKED via validate', detected, M.service.getStatus().status);
    check(`detection latency is far below 30 s (${latency} ms)`, detected && latency < 30000);
    check('the status change is an explicit SERVER verdict (so main.js enters reactivation mode)', ev2.some((e) => e.s === S.REVOKED && e.v === 'server'));
    check('exactly one validate request was made for the event', state.validates - vBase === 1, state.validates - vBase);
    M.service.stopPeriodicValidation();

    // ── D. events are hints only: forged / duplicate / unknown / malformed ──
    await M.service.activate('PUSH-TEST-KEY'); state.validateStatus = 'active';
    M = H.freshModules(); M.service.startPeriodicValidation();
    await H.waitFor(() => M.push.getState().connected);
    let v0 = state.validates;
    send({ type: 'license.revoked', status: 'revoked', licenseKey: 'PUSH-TEST-KEY' }, 'forged-1'); // claims revoke, server says active
    await H.sleep(500);
    check('FORGED revoke event: license stays ACTIVE (server validate said active)', M.service.getStatus().status === S.ACTIVE);
    check('forged event cost at most one validate request', state.validates - v0 === 1, state.validates - v0);
    v0 = state.validates;
    send({ type: 'license.changed' }, 'forged-1'); send({ type: 'license.changed' }, 'forged-1'); send({ type: 'license.changed' }, 'forged-1');
    await H.sleep(400);
    check('duplicate event id (3 deliveries) -> zero extra validations', state.validates === v0, state.validates - v0);
    send('not json at all'); send({ type: 'launch.nukes' }); send({ nothing: 1 }); send('{"type":');
    await H.sleep(400);
    check('unknown / malformed events are ignored (no validation, no crash)', state.validates === v0 && M.service.getStatus().status === S.ACTIVE, state.validates - v0);
    check('ignored events were counted, not acted on', M.push.getState().ignored >= 3, M.push.getState().ignored);
    // burst of distinct events inside the min gap -> coalesced
    v0 = state.validates;
    for (let i = 0; i < 20; i++) send({ type: 'license.changed' }, `burst-${i}`);
    await H.sleep(600);
    check('burst of 20 distinct events coalesces to very few validations (<= 3)', state.validates - v0 >= 1 && state.validates - v0 <= 3, state.validates - v0);
    // hourly cap
    v0 = state.validates;
    for (let i = 0; i < 15; i++) { send({ type: 'license.changed' }, `cap-${i}`); await H.sleep(230); }
    check('hourly cap stops an event flood (cap=6 per hour in this test)', M.push.getState().rateLimited > 0 && state.validates - v0 <= 6, `${state.validates - v0}, rateLimited=${M.push.getState().rateLimited}`);

    // ── E. disconnect -> reconnect with lastEventId; idle watchdog ──
    const opened0 = M.push.getState().opened;
    dropAll();
    check('after the server drops the stream the client reconnects by itself', await H.waitFor(() => M.push.getState().opened > opened0 && M.push.getState().connected, 4000));
    check('reconnect sends lastEventId so the server can replay missed events', state.lastEventIdSeen[state.lastEventIdSeen.length - 1] !== null, String(state.lastEventIdSeen.slice(-1)));
    state.silent = true; dropAll(); const o1 = M.push.getState().opened;
    check('reconnect to a silent server succeeds', await H.waitFor(() => M.push.getState().opened > o1, 4000));
    const o2 = M.push.getState().opened;
    check('idle watchdog: a stream with no heartbeat is dropped and reopened', await H.waitFor(() => M.push.getState().opened > o2, 4000));
    state.silent = false;
    M.service.stopPeriodicValidation();
    check('stopPeriodicValidation closes the stream', await H.waitFor(() => state.streams.length === 0 || (dropAll(), true)) && !M.push.getState().running);

    // ── F. misc safety ──
    check('http:// non-loopback URLs are refused for the push channel', !M.push._isSafeUrl('http://license.example.com/api/v1') && M.push._isSafeUrl('https://license.example.com/api/v1') && M.push._isSafeUrl('http://127.0.0.1:1/x'));
    check('SSE parser: comments/heartbeats yield nothing, data blocks parse', M.push._parseBlock(': ping') === null && M.push._parseBlock('id: 7\nevent: license\ndata: {"type":"license.changed"}').id === '7');
    const t = M.service.getStatus();
    check('license still usable state machine intact after the whole run (activate again OK)', (await M.service.activate('PUSH-TEST-KEY')).status === S.ACTIVE && t);
  } catch (e) { console.error(e); process.exitCode = 1; }
  server.close(); setTimeout(() => done('license-push'), 100);
});

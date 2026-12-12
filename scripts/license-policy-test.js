'use strict';
// Policy v3: 24 h validation, persisted schedule, offline-safe lifetime license,
// activation/re-activation immediacy, storage-corruption recovery, local expiry.
delete process.env.LICENSE_VALIDATION_INTERVAL_SECONDS;
delete process.env.LICENSE_PUSH_ENABLED;
process.env.LICENSE_PUSH_ENABLED = 'false'; // push has its own test file
const fs = require('fs');
const path = require('path');
const H = require('./_license-harness');
const sb = H.install();
const { check, done } = H.makeCounter();

let reqs = []; let mode = 'active'; let serverDate = null;
global.fetch = async (url, o) => {
  const p = String(url).split('/api/v1')[1] || String(url);
  reqs.push({ p, body: JSON.parse(o.body) });
  if (mode === 'network') throw new Error('ENOTFOUND simulated DNS');
  if (mode === 'timeout') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  const headers = { get: (k) => (k.toLowerCase() === 'date' ? serverDate : null) };
  if (mode === '503') return { ok: false, status: 503, headers, json: async () => ({ error: 'down' }) };
  if (mode === '429') return { ok: false, status: 429, headers, json: async () => ({ error: 'slow down' }) };
  if (mode === 'garbage') return { ok: true, status: 200, headers, json: async () => { throw new Error('bad json'); } };
  if (mode === 'revoked') return { ok: true, status: 200, headers, json: async () => ({ status: 'revoked', message: 'revoked' }) };
  if (/deactivate/.test(p)) return { ok: true, status: 200, headers, json: async () => ({ success: true }) };
  const extra = mode === 'temp' ? { expiresAt: new Date(Date.now() + 3600e3).toISOString() } : { expiresAt: null };
  return { ok: true, status: 200, headers, json: async () => ({ status: 'active', activationRef: 'ref-1', ...extra }) };
};
const count = (re) => reqs.filter((r) => re.test(r.p)).length;

(async () => {
  let M = H.freshModules();
  const { LICENSE_STATUS: S } = M.statuses;

  // 1 ─ policy values
  check('periodic validation interval is 24 h (86400 s)', M.config.VALIDATION_INTERVAL_MS === 86400000, M.config.VALIDATION_INTERVAL_MS);
  check('no 30 s / 15 min default remains in config', M.config.DEFAULT_VALIDATION_INTERVAL_SECONDS === 86400);

  // Static scan: there is exactly one recurring-timer mechanism and nothing at 30 s.
  const files = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const a = path.join(d, f); if (fs.statSync(a).isDirectory()) walk(a); else if (/\.js$/.test(a)) files.push(a); } })(path.join(__dirname, '..', 'electron', 'license'));
  files.push(path.join(__dirname, '..', 'electron/main/main.js'), path.join(__dirname, '..', 'electron/ipc/licenseHandlers.js'));
  const intervalHits = files.filter((f) => /setInterval\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.basename(f));
  check('static scan: no setInterval anywhere in license code / main / IPC', intervalHits.length === 0, JSON.stringify(intervalHits));
  check('static scan: no 30-second constant left', !files.some((f) => /\|\|\s*30\s*\)\s*\*\s*1000|30\s*\*\s*1000/.test(fs.readFileSync(f, 'utf8'))));

  // Observe real timers created by startPeriodicValidation.
  const timers = []; const realST = global.setTimeout;
  global.setTimeout = function (fn, ms, ...a) { const t = realST(fn, ms, ...a); timers.push({ ms, t }); return t; };

  // 2 ─ NEW activation: request sent immediately, no waiting for any interval
  const t0 = Date.now();
  const act = await M.service.activate('TEST-KEY-0001');
  check('new activation sends /activate immediately and returns ACTIVE', act.status === S.ACTIVE && count(/activate$/) === 1 && Date.now() - t0 < 2000, JSON.stringify(reqs.map((r) => r.p)));
  check('activation does not call /validate', count(/validate/) === 0);

  // 3 ─ schedule: one timer, 24 h + jitter (never earlier), nothing sent at start
  reqs = []; timers.length = 0;
  M.service.startPeriodicValidation(); M.service.startPeriodicValidation();
  const big = timers.filter((t) => t.ms > 1000);
  check('startPeriodicValidation arms exactly one timer (idempotent)', big.length === 1, big.length);
  check('timer delay is 24 h plus 0..5 % jitter (never earlier than 24 h)', big[0] && big[0].ms >= 86400000 - 5000 && big[0].ms <= 86400000 * 1.05 + 1000, big[0] && big[0].ms);
  await H.sleep(100);
  check('starting background validation sends no request', reqs.length === 0, reqs.length);
  M.service.stopPeriodicValidation();

  // 4 ─ restarts: no full validation at every launch
  reqs = [];
  for (let i = 1; i <= 5; i++) { M = H.freshModules(); await M.service.validateIfDue(); }
  check('restarting the app 5 times within 24 h sends 0 validations', count(/validate/) === 0, count(/validate/));
  check('wake-from-sleep (validateIfDue) within 24 h sends nothing', (await M.service.validateIfDue(), count(/validate/) === 0));
  check('getStatus (panel / UI query) never touches the network', (M.service.getStatus(), reqs.length === 0));

  // 5 ─ 24 h later it IS due: exactly one validation, then quiet again
  const st = M.store.load(M.config.getLicenseDir(sb.userData));
  const old = new Date(Date.now() - 25 * 3600e3).toISOString();
  M.store.save(M.config.getLicenseDir(sb.userData), { ...st, lastValidatedAt: old, lastServerAnswerAt: old, lastValidationAttemptAt: old });
  M = H.freshModules(); reqs = [];
  check('after 25 h the persisted schedule reports a validation as DUE', M.service.msUntilDue() === 0);
  const r1 = await M.service.validateIfDue(); await M.service.validateIfDue(); await M.service.validateIfDue();
  check('periodic check after 24 h: exactly one /validate (and it is not /activate)', count(/validate/) === 1 && count(/activate$/) === 0 && r1.status === S.ACTIVE, JSON.stringify(reqs.map((r) => r.p)));
  check('after a successful check the next one is ~24 h away', M.service.msUntilDue() > 23.9 * 3600e3, M.service.msUntilDue());
  check('validation does not re-activate or consume a slot (no /activate during validate)', count(/activate$/) === 0);

  // 6 ─ offline / server errors never invalidate a lifetime license
  M.store.save(M.config.getLicenseDir(sb.userData), { ...M.store.load(M.config.getLicenseDir(sb.userData)), lastServerAnswerAt: old, lastValidatedAt: old, lastValidationAttemptAt: old });
  M = H.freshModules();
  for (const m of ['network', 'timeout', '503', '429', 'garbage']) {
    mode = m; reqs = [];
    const r = await M.service.validate();
    check(`failure kind "${m}" keeps the lifetime license ACTIVE`, r.status === S.ACTIVE && M.service.getStatus().status === S.ACTIVE, r.status);
  }
  mode = 'network';
  check('offline: license still ACTIVE from local cache after all failures', M.service.getStatus().status === S.ACTIVE);
  const afterFail = M.store.load(M.config.getLicenseDir(sb.userData));
  check('failures do not alter licenseKey / deviceId / activationRef', afterFail.licenseKey === 'TEST-KEY-0001' && afterFail.activationRef === 'ref-1' && afterFail.status === 'ACTIVE');
  // retry after failure is delayed (base 15 min), not a tight loop; and survives restart
  reqs = []; M = H.freshModules();
  await M.service.validateIfDue(); await M.service.validateIfDue();
  check('after failed attempts a restart does not immediately re-send (restart guard)', count(/validate/) === 0, count(/validate/));
  check('retry is scheduled soon but not instantly (>= ~15 min)', M.service.msUntilDue() > 10 * 60e3 && M.service.msUntilDue() <= 24 * 3600e3, M.service.msUntilDue());

  // 7 ─ explicit revoke from server is still honoured; re-activation is immediate
  mode = 'revoked'; reqs = [];
  const rv = await M.service.validate();
  check('explicit server revoke -> REVOKED (existing behaviour)', rv.status === S.REVOKED, rv.status);
  let notified = 0; M.service.onStatusChange((s, meta) => { if (meta && meta.verdict === 'server') notified++; });
  mode = 'active'; reqs = [];
  const t1 = Date.now(); const re = await M.service.activate('TEST-KEY-0001');
  check('re-activation after a revoke sends /activate immediately', re.status === S.ACTIVE && count(/activate$/) === 1 && Date.now() - t1 < 2000);

  // 8 ─ state-file corruption: restore from backup, deviceId unchanged
  const dir = M.config.getLicenseDir(sb.userData);
  const idBefore = JSON.parse(fs.readFileSync(path.join(dir, 'device-id.json'), 'utf8')).deviceId;
  M.store.save(dir, { ...M.store.load(dir) }); // ensures a .bak of the ACTIVE state exists
  check('a backup copy of the ACTIVE state exists', fs.existsSync(path.join(dir, 'state.dat.bak')));
  fs.writeFileSync(path.join(dir, 'state.dat'), Buffer.from('\u0000\u0001garbage-not-json'));
  M = H.freshModules(); reqs = [];
  check('corrupted state.dat: license restored from backup (ACTIVE, same key)', M.service.getStatus().status === S.ACTIVE && M.store.load(dir).licenseKey === 'TEST-KEY-0001');
  fs.unlinkSync(path.join(dir, 'state.dat'));
  M = H.freshModules();
  check('missing state.dat: license restored from backup', M.service.getStatus().status === S.ACTIVE);
  fs.writeFileSync(path.join(dir, 'device-id.json'), '{broken');
  M = H.freshModules(); M.service.getStatus();
  const idAfter = JSON.parse(fs.readFileSync(path.join(dir, 'device-id.json'), 'utf8')).deviceId;
  check('corrupted device-id.json: SAME deviceId restored from backup (no new slot)', idAfter === idBefore, `${idBefore} -> ${idAfter}`);
  check('recovery sent no server requests at all', reqs.length === 0, reqs.length);
  // deactivate must not leave a resurrectable backup
  mode = 'active'; await M.service.deactivate();
  check('deactivate removes the backup (cannot resurrect a cleared license)', !fs.existsSync(path.join(dir, 'state.dat.bak')));
  fs.writeFileSync(path.join(dir, 'state.dat'), 'corrupt');
  M = H.freshModules();
  check('after deactivate + corruption: NOT_ACTIVATED (no resurrection)', M.service.getStatus().status === S.NOT_ACTIVATED);

  // 9 ─ temporary license: expiry honoured, clock rollback does not extend it
  mode = 'temp'; await M.service.activate('TEMP-KEY-0001');
  check('temporary license is ACTIVE before its end date', M.service.getStatus().status === S.ACTIVE);
  const dir2 = M.config.getLicenseDir(sb.userData);
  let cur = M.store.load(dir2);
  M.store.save(dir2, { ...cur, expiresAt: new Date(Date.now() - 1000).toISOString() });
  M = H.freshModules();
  check('temporary license past its end date is EXPIRED locally (not valid forever)', M.service.getStatus().status === S.EXPIRED, M.service.getStatus().status);
  // rollback: end date in 1 h, but high-water mark says we already saw a time 2 h in the future
  cur = M.store.load(dir2);
  M.store.save(dir2, { ...cur, expiresAt: new Date(Date.now() + 3600e3).toISOString(), clockHighWater: new Date(Date.now() + 2 * 3600e3).toISOString() });
  M = H.freshModules();
  check('clock rolled back (high-water mark later than expiry): still EXPIRED', M.service.getStatus().status === S.EXPIRED);
  cur = M.store.load(dir2);
  M.store.save(dir2, { ...cur, expiresAt: null, clockHighWater: new Date(Date.now() + 99 * 86400e3).toISOString() });
  M = H.freshModules();
  check('lifetime license (expiresAt null) is unaffected by clock values', M.service.getStatus().status === S.ACTIVE);
  mode = 'active';
  done('license-policy');
})().catch((e) => { console.error(e); process.exit(1); });

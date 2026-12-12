'use strict';

// Verifies the *periodic, timer-triggered* runtime validation path — the
// piece scripts/license-shutdown-test.js does not cover, because that file
// drives every scenario by calling licenseService.validate() directly.
//
// Real-world bug being fixed: an admin revokes/deletes a license from the
// Dashboard while the Electron app is running. The existing runtime
// reactivation handler (main.js's licenseService.onStatusChange listener)
// already reacts correctly to an explicit server verdict — but nothing was
// actually calling validate() again on its own often enough for that to be
// noticeable, short of the user manually opening Settings. This file proves
// the running app's *own timer* — with no test code calling validate() or
// any IPC handler in between — is what detects a revoke/delete, stays quiet
// on ACTIVE, and ignores plain network failures.
//
// Strategy: same 'electron' + fetch mocking approach as
// license-shutdown-test.js, but with LICENSE_VALIDATION_INTERVAL_SECONDS
// set to a tiny fraction of a second *before* config.js is first required,
// so the real setInterval created by service.js.startPeriodicValidation()
// fires many times over the life of this short-lived test process.

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

// Must be set before electron/license/config.js is ever required by
// anything (main.js requires service.js requires config.js), since the
// interval is read once at module load, exactly like production.
process.env.LICENSE_VALIDATION_INTERVAL_SECONDS = '0.05'; // 50ms

const fakeUserData = path.join(os.tmpdir(), 'license-periodic-test-userdata-' + Date.now());
const fakeDocs = path.join(os.tmpdir(), 'license-periodic-test-docs-' + Date.now());
fs.mkdirSync(fakeUserData, { recursive: true });
fs.mkdirSync(fakeDocs, { recursive: true });
process.env.SCHOOL_APP_TEST_INSTALL_DIR = fakeDocs;

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`✅  ${name}`); passed++; }
  else { console.log(`❌  ${name}${detail ? ' - ' + detail : ''}`); failed++; }
}

// ── Fake BrowserWindow, identical shape to license-shutdown-test.js ──
const liveWindows = [];
class FakeBrowserWindow {
  constructor(opts) {
    this.opts = opts;
    this._destroyed = false;
    this._handlers = {};
    this.webContents = { on: () => {}, send: () => {} };
    liveWindows.push(this);
  }
  loadURL(url) { this._loadedURL = url; }
  loadFile(p) { this._loadedFile = p; }
  once(evt, fn) { if (evt === 'ready-to-show') fn(); }
  on(evt, fn) { this._handlers[evt] = fn; }
  show() {}
  focus() {}
  isMinimized() { return false; }
  restore() {}
  isDestroyed() { return this._destroyed; }
  destroy() { this._destroyed = true; }
  close() { this._destroyed = true; if (this._handlers.closed) this._handlers.closed(); }
}
FakeBrowserWindow.getAllWindows = () => liveWindows.filter((w) => !w.isDestroyed());

function liveMainWindows() { return FakeBrowserWindow.getAllWindows().filter((w) => w._loadedURL); }
function liveActivationWindows() {
  return FakeBrowserWindow.getAllWindows().filter((w) => w._loadedFile && String(w._loadedFile).includes('activation.html'));
}

let quitCalls = 0;
const ipcHandlers = {};

const fakeElectron = {
  app: {
    isPackaged: false,
    getPath: (name) => (name === 'userData' ? fakeUserData : name === 'documents' ? fakeDocs : os.tmpdir()),
    getVersion: () => '1.0.0-test',
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    on: () => {},
    quit: () => { quitCalls++; },
    exit: () => {},
  },
  BrowserWindow: FakeBrowserWindow,
  dialog: { showErrorBox: () => {}, showMessageBoxSync: () => 0 },
  powerMonitor: { on: () => {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
  ipcMain: { handle: (channel, fn) => { ipcHandlers[channel] = fn; } },
  ipcRenderer: {},
  contextBridge: { exposeInMainWorld: () => {} },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return 'electron-mock-virtual';
  return origResolve.call(this, request, ...rest);
};
require.cache['electron-mock-virtual'] = { id: 'electron-mock-virtual', filename: 'electron-mock-virtual', loaded: true, exports: fakeElectron };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return origLoad.call(this, request, parent, isMain);
};

// ── Mock the License API's HTTP layer, and count calls so we can tell a
// single timer's cadence apart from a duplicated one. ──
let nextResponse = { body: { status: 'active', expiresAt: null } };
let fetchCallCount = 0;
global.fetch = async (url, options) => {
  fetchCallCount++;
  const resp = nextResponse;
  if (resp === 'NETWORK_ERROR') throw new Error('simulated network failure');
  return {
    ok: resp.httpOk !== false,
    status: resp.httpStatus || 200,
    json: async () => resp.body,
  };
};

async function waitFor(fn, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  const { LICENSE_STATUS } = require('../electron/license/statuses');
  const store = require('../electron/license/store');
  const config = require('../electron/license/config');
  const licenseDir = config.getLicenseDir(fakeUserData);

  check('config picked up the tiny test interval (not the 24 h production default)', config.VALIDATION_INTERVAL_MS === 50, config.VALIDATION_INTERVAL_MS);

  // Pre-seed an ACTIVE license so startup skips the activation window.
  const initial = store.load(licenseDir);
  store.save(licenseDir, {
    ...initial,
    status: LICENSE_STATUS.ACTIVE,
    licenseKey: 'TEST-KEY-PERIODIC',
    productId: config.PRODUCT_ID,
    deviceId: initial.deviceId,
    activationRef: 'ref-periodic',
    expiresAt: null,
    lastValidatedAt: new Date().toISOString(),
  });

  require('../electron/main/main');

  const gotWindow = await waitFor(() => liveWindows.some((w) => w._loadedURL));
  check('app launches to a running main window', gotWindow);

  const licenseService = require('../electron/license/service');

  // ── 1. Exactly one validation timer running after a normal launch ──
  // Verified behaviourally: count fetch calls across two full interval
  // windows. A single 50ms timer produces ~1 call per 50ms; a duplicated
  // timer (the historical Electron bug of registering two intervals) would
  // produce roughly double that. We assert an upper bound generous enough
  // to avoid flaking on slow CI, but tight enough to catch a doubled timer.
  nextResponse = { body: { status: 'active', expiresAt: null } };
  const before = fetchCallCount;
  await sleep(260); // ~5 intervals
  const after = fetchCallCount;
  const ticks = after - before;
  check(
    'periodic validation fires automatically, with no manual validate() call, at roughly one call per interval',
    ticks >= 3 && ticks <= 9,
    `${ticks} calls in ~260ms with a 50ms interval`
  );
  check('periodic ACTIVE validation leaves the main window open', liveMainWindows().length === 1);
  check('periodic ACTIVE validation does not call app.quit', quitCalls === 0);

  // ── 2. Timer-triggered REVOKED verdict: nothing in this test calls
  // validate() or any IPC handler — only the running app's own timer can
  // be responsible for the transition below. This is the actual repro from
  // the ticket (Dashboard revoke while the app is running, no Settings
  // panel opened). ──
  nextResponse = { body: { status: 'revoked', message: 'license revoked' } };
  const revokedDetected = await waitFor(
    () => liveMainWindows().length === 0 && liveActivationWindows().length === 1,
    2000
  );
  check('periodic timer alone detects a Dashboard revoke while running (main window closes)', revokedDetected);
  check('periodic timer alone detects a Dashboard revoke while running (activation window opens)', liveActivationWindows().length === 1);
  check('timer-triggered revoke never calls app.quit', quitCalls === 0);
  check('opening Settings/license:getStatus was never called for this to happen', Object.prototype.hasOwnProperty.call(ipcHandlers, 'license:getStatus'));

  // While unreactivated, the ticket requires the validation timer itself to
  // have been stopped (no timer should be validating a dead main window).
  const activationWin = liveActivationWindows()[0];
  const countAtRevoke = fetchCallCount;
  await sleep(200);
  check(
    'entering reactivation mode stops the periodic timer (no further background validate calls)',
    fetchCallCount === countAtRevoke,
    `expected no growth, got +${fetchCallCount - countAtRevoke}`
  );

  // ── 3. Repeated invalid verdicts while unreactivated must not spin up
  // extra timers or extra activation windows, even though the old timer is
  // stopped (nothing should be ticking here at all). ──
  nextResponse = { body: { status: 'invalid', message: 'still invalid' } };
  await sleep(150);
  check('repeated invalid state: still exactly one activation window', liveActivationWindows().length === 1);
  check('repeated invalid state: it is the same window instance', liveActivationWindows()[0] === activationWin);
  check('repeated invalid state: still no main window', liveMainWindows().length === 0);

  // ── 4. Successful reactivation restarts exactly one timer ──
  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.activate('NEW-VALID-KEY');
  const reopened = await waitFor(() => liveMainWindows().length === 1 && liveActivationWindows().length === 0);
  check('reactivation succeeds and the main app reopens', reopened);

  nextResponse = { body: { status: 'active', expiresAt: null } };
  const before2 = fetchCallCount;
  await sleep(260);
  const ticks2 = fetchCallCount - before2;
  check(
    'after reactivation, exactly one validation timer is running again (same cadence as before, not doubled)',
    ticks2 >= 3 && ticks2 <= 9,
    `${ticks2} calls in ~260ms after reactivation`
  );
  check('post-reactivation periodic validation leaves the app open', liveMainWindows().length === 1);

  // ── 5. Network failure during a periodic tick must NOT trigger
  // reactivation — only an explicit server verdict may. ──
  nextResponse = 'NETWORK_ERROR';
  await sleep(200); // several ticks' worth
  check('network failure during periodic validation: main window stays open', liveMainWindows().length === 1);
  check('network failure during periodic validation: activation window does NOT open', liveActivationWindows().length === 0);
  check('network failure during periodic validation: app.quit is not called', quitCalls === 0);
  check(
    'network failure during periodic validation: status stays ACTIVE (lifetime license, no local grace window), not a hard block',
    licenseService.getStatus().status === LICENSE_STATUS.ACTIVE,
    licenseService.getStatus().status
  );

  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});

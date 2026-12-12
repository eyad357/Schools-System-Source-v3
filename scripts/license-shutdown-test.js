'use strict';

// Verifies the *runtime reactivation* path when a running app's license
// becomes unusable (electron/main/main.js), not just the status
// normalization already covered by scripts/license-service-test.js.
//
// Strategy: mock 'electron' (BrowserWindow, app, dialog, powerMonitor, etc.)
// before requiring main.js, drive it through the exact same
// app.whenReady().then(bootstrap) -> ensureLicensed() -> launchApp() path a
// real launch takes (license already ACTIVE so no activation window is
// needed), then use the *real* license/service.js (with client.js's fetch
// mocked, same as license-service-test.js) to fire validate()/activate()
// calls that produce explicit server verdicts, pure network failures, and a
// successful reactivation, and assert on what happened to the mocked
// BrowserWindow instances and app.quit/exit.
//
// Required behavior under test (see ticket): an explicit unusable verdict
// while running must close the main window, open the existing activation
// window, and NEVER call app.quit() — the process stays alive so the user
// can enter a new license. A network failure alone must never trigger any
// of this — the license is a permanent lifetime activation, so a
// connectivity/server failure leaves it ACTIVE indefinitely.

// v3: the manual re-check action is spam-limited in production (10 s); this
// test drives several back-to-back explicit checks, so lift the limit here only.
process.env.LICENSE_MANUAL_MIN_SECONDS = '0';
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

const fakeUserData = path.join(os.tmpdir(), 'license-shutdown-test-userdata-' + Date.now());
const fakeDocs = path.join(os.tmpdir(), 'license-shutdown-test-docs-' + Date.now());
fs.mkdirSync(fakeUserData, { recursive: true });
fs.mkdirSync(fakeDocs, { recursive: true });
process.env.SCHOOL_APP_TEST_INSTALL_DIR = fakeDocs;

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`✅  ${name}`); passed++; }
  else { console.log(`❌  ${name}${detail ? ' - ' + detail : ''}`); failed++; }
}

// ── Fake BrowserWindow that tracks destroy() calls ──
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

// Distinguish window kinds the same way the real app does: the main window
// is the only one that ever calls loadURL(); the activation window is the
// only one that loads activation.html (vs splash.html for the splash).
function liveMainWindows() { return FakeBrowserWindow.getAllWindows().filter((w) => w._loadedURL); }
function liveActivationWindows() {
  return FakeBrowserWindow.getAllWindows().filter((w) => w._loadedFile && String(w._loadedFile).includes('activation.html'));
}

let quitCalls = 0;
let exitCalls = 0;
let messageBoxCalls = [];
const ipcHandlers = {}; // channel -> handler, captured from ipcMain.handle()

const fakeElectron = {
  app: {
    isPackaged: false,
    getPath: (name) => (name === 'userData' ? fakeUserData : name === 'documents' ? fakeDocs : os.tmpdir()),
    getVersion: () => '1.0.0-test',
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    on: () => {},
    quit: () => { quitCalls++; },
    exit: () => { exitCalls++; },
  },
  BrowserWindow: FakeBrowserWindow,
  dialog: {
    showErrorBox: () => {},
    showMessageBoxSync: (win, opts) => { messageBoxCalls.push(opts); return 0; },
  },
  powerMonitor: { on: () => {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
  ipcMain: {
    handle: (channel, fn) => { ipcHandlers[channel] = fn; },
  },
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

// ── Mock the license API's HTTP layer, exactly like license-service-test.js ──
let nextResponse = null;
let fetchCount = 0;
global.fetch = async (url, options) => {
  fetchCount++;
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
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

async function main() {
  const { LICENSE_STATUS } = require('../electron/license/statuses');
  const store = require('../electron/license/store');
  const config = require('../electron/license/config');
  const licenseDir = config.getLicenseDir(fakeUserData);

  // Pre-seed an ACTIVE license so startup does not need the activation
  // window at all — mirrors "app is already running" from the ticket.
  const initial = store.load(licenseDir);
  store.save(licenseDir, {
    ...initial,
    status: LICENSE_STATUS.ACTIVE,
    licenseKey: 'TEST-KEY-RUNNING',
    productId: config.PRODUCT_ID,
    deviceId: initial.deviceId,
    activationRef: 'ref-running',
    expiresAt: null,
    lastValidatedAt: new Date().toISOString(),
  });

  nextResponse = { body: { status: 'active', expiresAt: null } }; // background startup re-validation
  require('../electron/main/main');

  // Let bootstrap()/launchApp() run to completion (startServer is async:
  // it spins up the real embedded Express app). Waiting for a window whose
  // loadURL() was actually called distinguishes the real main window from
  // the earlier splash window (which uses loadFile()), and guarantees
  // launchApp() reached the point where setupLicenseShutdownWatch() runs.
  const gotWindow = await waitFor(() => liveWindows.some((w) => w._loadedURL));
  check('app launches to a running main window', gotWindow);
  check('exactly one window created at startup', liveWindows.filter((w) => !w.isDestroyed()).length === 1);

  const licenseService = require('../electron/license/service');

  // ── 1. Running app + ACTIVE -> main window remains open ──
  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.validate();
  check('ACTIVE verdict leaves the main window open', liveMainWindows().length === 1);
  check('ACTIVE verdict does not call app.quit', quitCalls === 0);

  // Reusable driver for the "explicit verdict while running" scenarios
  // (2-6 below): fires the verdict, asserts the required transition, then
  // resets back to a single running main window with ACTIVE for the next
  // case using the real reactivation success path (not a shortcut), so
  // each case starts from a genuinely fresh, valid state.
  async function checkExplicitVerdictClosesAndReactivates(label, statusBody) {
    nextResponse = { body: statusBody };
    await licenseService.validate();
    check(`${label}: main window is closed`, liveMainWindows().length === 0);
    check(`${label}: activation window opens`, liveActivationWindows().length === 1);
    check(`${label}: app.quit is NOT called`, quitCalls === 0);
    check(`${label}: no blocking native dialog is shown`, messageBoxCalls.length === 0);

    // Reactivate with a valid key so the next case starts clean, exactly
    // like a real user re-entering a license in the activation window.
    nextResponse = { body: { status: 'active', expiresAt: null } };
    await licenseService.activate('NEW-VALID-KEY');
    const backUp = await waitFor(() => liveMainWindows().length === 1 && liveActivationWindows().length === 0);
    check(`${label}: main app re-opens after reactivating`, backUp);
    check(`${label}: app.quit was never called throughout`, quitCalls === 0);
  }

  // ── 2. Running app + REVOKED -> main window closes, activation window opens, no app.quit ──
  await checkExplicitVerdictClosesAndReactivates('REVOKED', { status: 'revoked', message: 'license revoked' });

  // ── 3. Running app + EXPIRED (explicit) -> same transition ──
  await checkExplicitVerdictClosesAndReactivates('EXPIRED', { status: 'expired', message: 'license expired' });

  // ── 4. Running app + INVALID -> same transition ──
  await checkExplicitVerdictClosesAndReactivates('INVALID', { status: 'invalid', message: 'invalid license' });

  // ── 5. Running app + NOT_FOUND / DELETED -> same transition ──
  await checkExplicitVerdictClosesAndReactivates('NOT_FOUND', { status: 'not_found', message: 'no such license' });
  await checkExplicitVerdictClosesAndReactivates('DELETED', { status: 'deleted', message: 'license deleted' });

  // ── 6. Running app + DEVICE_LIMIT_REACHED -> same transition ──
  await checkExplicitVerdictClosesAndReactivates('DEVICE_LIMIT_REACHED', { status: 'device_limit_reached', message: 'too many devices' });

  // ── 7. Running app + NETWORK FAILURE -> main window stays open, activation window does NOT open ──
  nextResponse = 'NETWORK_ERROR';
  await licenseService.validate();
  check('network failure: main window stays open', liveMainWindows().length === 1);
  check('network failure: activation window does NOT open', liveActivationWindows().length === 0);
  check('network failure: does not call app.quit', quitCalls === 0);
  check('network failure: license stays ACTIVE (lifetime license, no offline expiry)', licenseService.getStatus().status === LICENSE_STATUS.ACTIVE, licenseService.getStatus().status);

  // Re-activate cleanly before the dedicated reactivation-flow test below.
  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.validate();

  // ── 8. Full reactivation flow, asserted step by step ──
  nextResponse = { body: { status: 'revoked', message: 'license revoked' } };
  await licenseService.validate();
  check('reactivation flow: running app becomes revoked -> main window closed', liveMainWindows().length === 0);
  const activationWin = liveActivationWindows()[0];
  check('reactivation flow: activation window opens', !!activationWin && !activationWin.isDestroyed());
  check('reactivation flow: app.quit is NOT called', quitCalls === 0);

  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.activate('NEW-VALID-KEY');
  check('reactivation flow: activation window closes on success', activationWin.isDestroyed());
  const reopened = await waitFor(() => liveMainWindows().length === 1);
  check('reactivation flow: main app opens again', reopened);
  check('reactivation flow: only one main window exists', liveMainWindows().length === 1);
  check('reactivation flow: app.quit was never called', quitCalls === 0);

  // ── 9. Repeated invalid verdicts do not create duplicate activation windows ──
  nextResponse = { body: { status: 'revoked', message: 'license revoked' } };
  await licenseService.validate();
  check('repeated verdict setup: activation window opened once', liveActivationWindows().length === 1);
  const firstActivationWin = liveActivationWindows()[0];

  // A second explicit invalid verdict arrives while still unreactivated
  // (e.g. a periodic re-check landing mid-transition) — must be a no-op.
  nextResponse = { body: { status: 'invalid', message: 'still invalid' } };
  await licenseService.validate();
  check('repeated invalid verdicts: still exactly one activation window', liveActivationWindows().length === 1);
  check('repeated invalid verdicts: it is the same window instance (not recreated)', liveActivationWindows()[0] === firstActivationWin);
  check('repeated invalid verdicts: still no main window', liveMainWindows().length === 0);
  check('repeated invalid verdicts: app.quit is NOT called', quitCalls === 0);

  // Clean up by reactivating so the process would exit tidily if this were
  // the last check (not strictly required, but keeps intent obvious).
  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.activate('NEW-VALID-KEY');
  await waitFor(() => liveMainWindows().length === 1);

  // ── 10. Revoke while the app is running (policy v3). Opening the license
  // panel (license:getStatus) is a pure LOCAL read and must NOT hit the server
  // (no validation on every window open / UI query). The revoke is picked up by
  // the explicit "check now" action (license:revalidate), the persisted 24 h
  // schedule, a push hint, or startup/wake when due - the periodic/push paths
  // are covered by license-periodic-validation-test / license-push-test.
  check('ipcMain captured a handler for license:getStatus', typeof ipcHandlers['license:getStatus'] === 'function');
  check('ipcMain captured a handler for license:revalidate', typeof ipcHandlers['license:revalidate'] === 'function');

  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.validate(); // back to a clean ACTIVE baseline
  await waitFor(() => liveMainWindows().length === 1);

  nextResponse = { body: { status: 'revoked', message: 'license revoked' } };

  check('before checking status: main window is still open (nothing has re-checked yet)', liveMainWindows().length === 1);
  check('before checking status: no activation window yet', liveActivationWindows().length === 0);

  const requestsBefore = fetchCount;
  const cachedStatus = await ipcHandlers['license:getStatus']();
  check('getStatus() returns immediately from the local cache', cachedStatus.status === LICENSE_STATUS.ACTIVE, cachedStatus.status);
  await new Promise((r) => setTimeout(r, 300));
  check('opening the license panel sends NO server request', fetchCount === requestsBefore, `${fetchCount - requestsBefore} request(s)`);
  check('opening the license panel does not change the running app', liveMainWindows().length === 1 && liveActivationWindows().length === 0);

  // The explicit "check now" action does ask the server and honours the revoke.
  await ipcHandlers['license:revalidate']();
  const reacted = await waitFor(() => liveMainWindows().length === 0 && liveActivationWindows().length === 1);
  check('explicit revalidate catches the revoke and enters reactivation mode', reacted);
  check('on-demand detection: app.quit is NOT called', quitCalls === 0);

  // Clean up: reactivate so state is sane if more checks are ever appended.
  nextResponse = { body: { status: 'active', expiresAt: null } };
  await licenseService.activate('NEW-VALID-KEY');
  await waitFor(() => liveMainWindows().length === 1);

  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});

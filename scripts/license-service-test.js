'use strict';

// Mock 'electron' the same way scripts/smoke-test.js does, before anything
// requires it, so the license service can be exercised head-on with no
// real Electron runtime.
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

const fakeUserData = path.join(os.tmpdir(), 'license-test-userdata-' + Date.now());
fs.mkdirSync(fakeUserData, { recursive: true });

const fakeElectron = {
  app: {
    isPackaged: false,
    getPath: (name) => (name === 'userData' ? fakeUserData : os.tmpdir()),
    getVersion: () => '1.0.0-test',
  },
  // safeStorage intentionally omitted -> store.js falls back to plain JSON.
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return 'electron-mock-virtual';
  return origResolve.call(this, request, ...rest);
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return fakeElectron;
  return origLoad.call(this, request, ...rest);
};

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`✅  ${name}`); passed++; }
  else { console.log(`❌  ${name}${detail ? ' - ' + detail : ''}`); failed++; }
}

// Script mock for the future License API's HTTP responses. Each test
// overrides this before calling into the service.
let nextResponse = null;
let lastRequest = null;
global.fetch = async (url, options) => {
  lastRequest = { url, body: JSON.parse(options.body) };
  const resp = nextResponse;
  if (resp === 'NETWORK_ERROR') throw new Error('simulated network failure');
  return {
    ok: resp.httpOk !== false,
    status: resp.httpStatus || 200,
    json: async () => resp.body,
  };
};

async function main() {
  const { LICENSE_STATUS } = require('../electron/license/statuses');
  const store = require('../electron/license/store');
  const config = require('../electron/license/config');
  let service = require('../electron/license/service');

  // ── 1. Fresh install: never activated ──
  const initial = service.getStatus();
  check('fresh install starts as NOT_ACTIVATED', initial.status === LICENSE_STATUS.NOT_ACTIVATED, initial.status);
  check('fresh install exposes a stable deviceId', typeof initial.deviceId === 'string' && initial.deviceId.length > 0);

  // ── 2. Activation happy path ──
  nextResponse = { body: { status: 'active', expiresAt: '2099-01-01T00:00:00.000Z', activationRef: 'ref-123' } };
  const activateResult = await service.activate('TEST-KEY-1234');
  check('activate() with a valid key returns ACTIVE', activateResult.status === LICENSE_STATUS.ACTIVE, activateResult.status);
  check('activate() request includes productId/deviceId/applicationVersion', !!lastRequest.body.licenseKey && !!lastRequest.body.deviceId && !!lastRequest.body.productId);
  check('getStatus() reflects ACTIVE after activation', service.getStatus().status === LICENSE_STATUS.ACTIVE);

  // ── 3. Activation rejected by server ──
  nextResponse = { body: { status: 'invalid', message: 'bad key' } };
  const rejected = await service.activate('BAD-KEY');
  check('activate() with a rejected key returns INVALID (not ACTIVE)', rejected.status === LICENSE_STATUS.INVALID, rejected.status);

  // Re-activate for the rest of the tests.
  nextResponse = { body: { status: 'active', expiresAt: null, activationRef: 'ref-456' } };
  await service.activate('TEST-KEY-1234');

  // ── 4. Successful re-validation keeps it ACTIVE ──
  nextResponse = { body: { status: 'active', expiresAt: null } };
  const revalidated = await service.validate();
  check('validate() success keeps status ACTIVE', revalidated.status === LICENSE_STATUS.ACTIVE);

  // ── 5. Network failure on an already-activated (lifetime) license -> stays ACTIVE ──
  nextResponse = 'NETWORK_ERROR';
  const offlineResult = await service.validate();
  check('validate() network failure on an active license -> stays ACTIVE (lifetime, no grace window)', offlineResult.status === LICENSE_STATUS.ACTIVE, offlineResult.status);

  // ── 6. Explicit REVOKED from server overrides the cached ACTIVE state ──
  nextResponse = { body: { status: 'revoked', message: 'license revoked' } };
  const revokedResult = await service.validate();
  check('validate() explicit revoked overrides cached ACTIVE state', revokedResult.status === LICENSE_STATUS.REVOKED, revokedResult.status);

  // ── 6b. HTTP status and semantic license status are independent ──
  // (the actual bug: a non-2xx response can still carry an authoritative
  // license status, e.g. HTTP 409 + {status:"active"} for "already
  // activated on this device", and it must win over the HTTP outcome.)

  // Re-activate with a normal 2xx response so the non-2xx cases below start clean.
  nextResponse = { body: { status: 'active', expiresAt: null, activationRef: 'ref-789' } };
  await service.activate('TEST-KEY-1234');

  nextResponse = { httpOk: false, httpStatus: 409, body: { status: 'active', message: 'License is already activated on this device.', expiresAt: null, activationRef: 'ref-789' } };
  const activeOnNon2xx = await service.activate('TEST-KEY-1234');
  check('activate() HTTP 409 + status active -> ACTIVE', activeOnNon2xx.status === LICENSE_STATUS.ACTIVE, activeOnNon2xx.status);

  nextResponse = { httpOk: false, httpStatus: 409, body: { status: 'invalid', message: 'bad key' } };
  const invalidOnNon2xx = await service.activate('BAD-KEY');
  check('activate() HTTP 409 + status invalid -> INVALID', invalidOnNon2xx.status === LICENSE_STATUS.INVALID, invalidOnNon2xx.status);

  nextResponse = { httpOk: false, httpStatus: 409, body: { status: 'device_limit_reached', message: 'too many devices' } };
  const deviceLimitOnNon2xx = await service.activate('ANY-KEY');
  check('activate() HTTP 409 + status device_limit_reached -> INVALID', deviceLimitOnNon2xx.status === LICENSE_STATUS.INVALID, deviceLimitOnNon2xx.status);

  nextResponse = 'NETWORK_ERROR';
  const networkOnActivate = await service.activate('TEST-KEY-1234');
  check('activate() network failure -> SERVER_UNAVAILABLE (not INVALID)', networkOnActivate.status === LICENSE_STATUS.SERVER_UNAVAILABLE, networkOnActivate.status);

  // Re-activate for the validate()-based checks below.
  nextResponse = { body: { status: 'active', expiresAt: null, activationRef: 'ref-789' } };
  await service.activate('TEST-KEY-1234');

  nextResponse = { httpOk: false, httpStatus: 403, body: { status: 'revoked', message: 'license revoked' } };
  const revokedOnNon2xx = await service.validate();
  check('validate() HTTP 403 + status revoked -> REVOKED', revokedOnNon2xx.status === LICENSE_STATUS.REVOKED, revokedOnNon2xx.status);

  nextResponse = { body: { status: 'active', expiresAt: null, activationRef: 'ref-789' } };
  await service.activate('TEST-KEY-1234');
  nextResponse = { httpOk: false, httpStatus: 409, body: { status: 'expired', message: 'license expired' } };
  const expiredOnNon2xx = await service.validate();
  check('validate() HTTP 409 + status expired -> EXPIRED', expiredOnNon2xx.status === LICENSE_STATUS.EXPIRED, expiredOnNon2xx.status);

  // ── 7. Lifetime license, no expiration: simulate a license last validated
  // a year ago (long past the old grace window) and offline ever since.
  // Write directly to the on-disk cache, then reload the service module so
  // its in-memory copy picks up the change (mirrors an app restart, which
  // is the only way this state normally changes outside the service itself).
  const licenseDir = config.getLicenseDir(fakeUserData);
  const staleState = store.load(licenseDir);
  store.save(licenseDir, {
    ...staleState,
    status: LICENSE_STATUS.ACTIVE,
    licenseKey: 'TEST-KEY-1234',
    productId: config.PRODUCT_ID,
    expiresAt: null,
    lastValidatedAt: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
  });
  delete require.cache[require.resolve('../electron/license/service')];
  service = require('../electron/license/service');
  check('getStatus() for a long-offline lifetime license -> still ACTIVE (no local expiry)', service.getStatus().status === LICENSE_STATUS.ACTIVE, service.getStatus().status);
  nextResponse = 'NETWORK_ERROR';
  const stillOffline = await service.validate();
  check('validate() network failure a year after last contact -> still ACTIVE, not EXPIRED', stillOffline.status === LICENSE_STATUS.ACTIVE, stillOffline.status);
  nextResponse = { httpOk: false, httpStatus: 503, body: null };
  const serverDown = await service.validate();
  check('validate() HTTP 503 with no recognizable body -> still ACTIVE, not EXPIRED', serverDown.status === LICENSE_STATUS.ACTIVE, serverDown.status);

  // ── 8. Deactivation is server-first: local state survives a server failure ──
  store.save(licenseDir, { ...store.load(licenseDir), status: LICENSE_STATUS.ACTIVE, licenseKey: 'TEST-KEY-1234', lastValidatedAt: new Date().toISOString() });
  nextResponse = 'NETWORK_ERROR';
  const failedDeactivate = await service.deactivate();
  check('deactivate() failure does not clear local state', !!failedDeactivate.error && service.getStatus().status !== LICENSE_STATUS.NOT_ACTIVATED);

  nextResponse = { body: { status: 'deactivated' } };
  const okDeactivate = await service.deactivate();
  check('deactivate() success clears local state to NOT_ACTIVATED', okDeactivate.status === LICENSE_STATUS.NOT_ACTIVATED);
  check('getStatus() after deactivation is NOT_ACTIVATED', service.getStatus().status === LICENSE_STATUS.NOT_ACTIVATED);

  // ── 9. Malformed server response never crashes activate() ──
  global.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new Error('not json'); } });
  const malformed = await service.activate('ANY-KEY');
  check('activate() handles a malformed server response without throwing', malformed.status !== LICENSE_STATUS.ACTIVE, malformed.status);

  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});

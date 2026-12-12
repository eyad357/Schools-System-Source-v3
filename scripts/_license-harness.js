'use strict';
// Shared test harness: mocks 'electron', gives each scenario a fresh userData
// sandbox and a scriptable fetch. No real network, no real customer data.
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

function install(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-h-'));
  const appData = path.join(root, 'AppData');
  const userData = path.join(appData, 'نظام التقويم والاعتماد المدرسي');
  fs.mkdirSync(userData, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = fs.mkdtempSync(path.join(root, 'install-'));
  const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'appData' ? appData : os.tmpdir()), getVersion: () => '1.0.0-test' }, ...extra };
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) { if (request === 'electron') return 'electron-mock-virtual'; return origResolve.call(this, request, ...rest); };
  const origLoad = Module._load;
  Module._load = function (request, ...rest) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, ...rest); };
  return { root, appData, userData };
}

function makeCounter() {
  let passed = 0, failed = 0;
  return {
    check(name, cond, detail) {
      if (cond) { console.log(`✅  ${name}`); passed++; } else { console.log(`❌  ${name}${detail !== undefined ? ' - ' + detail : ''}`); failed++; }
    },
    done(label) { console.log(`\n${label}: ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); },
  };
}

/** Fresh copies of the license modules (new module state) for "app restart" simulation. */
function freshModules() {
  for (const k of Object.keys(require.cache)) if (/electron[\\/]license[\\/]|electron[\\/]utils[\\/]/.test(k)) delete require.cache[k];
  return {
    service: require('../electron/license/service'),
    config: require('../electron/license/config'),
    store: require('../electron/license/store'),
    statuses: require('../electron/license/statuses'),
    push: require('../electron/license/push'),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 5000) { const t = Date.now(); while (Date.now() - t < timeoutMs) { if (fn()) return true; await sleep(10); } return false; }

module.exports = { install, makeCounter, freshModules, sleep, waitFor };

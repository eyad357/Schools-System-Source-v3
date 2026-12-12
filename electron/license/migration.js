'use strict';

/**
 * Non-destructive upgrade migration.
 *
 * Earlier builds kept their data under a differently named %APPDATA% folder
 * (package.json productName was "school systme"). A customer upgrading must
 * NOT be asked for the license key again, must keep the SAME deviceId (a new
 * id would consume another activation slot on the server) and must keep the
 * school settings (store.json).
 *
 * Rules (all enforced by scripts/license-upgrade-test.js):
 *  - sources are only ever READ and COPIED; nothing is deleted or modified;
 *  - the license state is copied only when the destination has no activated
 *    license, and the legacy copy is itself an ACTIVE license; if several
 *    legacy copies exist the most recently updated ACTIVE one wins;
 *  - the legacy device-id travels with its license state (so the server sees
 *    the same device); a destination device-id that was minted but never
 *    activated is kept aside as device-id.json.pre-migration, not destroyed;
 *  - store.json is copied only when the destination has none (newer data is
 *    never overwritten by older data);
 *  - runs before the license service and the embedded server touch their
 *    files, never throws, and is idempotent.
 */

const fs = require('fs');
const path = require('path');
const config = require('./config');
const store = require('./store');

function exists(p) { try { fs.accessSync(p); return true; } catch (_e) { return false; } }

function legacyLicenseDirs(userDataDir, appDataDir) {
  const out = [];
  const currentName = path.basename(userDataDir);
  // nested layout used by early builds: <userData>/license
  out.push(path.join(userDataDir, 'license'));
  for (const name of config.LEGACY_APP_FOLDER_NAMES) {
    if (name === currentName) continue;
    out.push(path.join(appDataDir, name, 'license'));   // old nested layout
    out.push(path.join(appDataDir, `${name}-license`)); // sibling layout
  }
  return out;
}

function legacyUserDataDirs(userDataDir, appDataDir) {
  return config.LEGACY_APP_FOLDER_NAMES
    .filter((n) => n !== path.basename(userDataDir))
    .map((n) => path.join(appDataDir, n));
}

function activatedState(dir) {
  if (!exists(path.join(dir, 'state.dat')) && !exists(path.join(dir, 'state.dat.bak'))) return null;
  const st = store.load(dir);
  return st && st.licenseKey && st.status === 'ACTIVE' ? st : null;
}

function migrate({ userDataDir, appDataDir, licenseDir }) {
  const report = { license: null, deviceId: null, storeJson: null, errors: [] };
  try {
    // ── license state + device id ──
    if (!activatedState(licenseDir)) {
      let best = null;
      for (const dir of legacyLicenseDirs(userDataDir, appDataDir)) {
        if (path.resolve(dir) === path.resolve(licenseDir)) continue;
        let st = null;
        try { st = activatedState(dir); } catch (_e) { st = null; }
        if (!st) continue;
        if (!best || String(st.updatedAt || '') > String(best.st.updatedAt || '')) best = { dir, st };
      }
      if (best) {
        fs.mkdirSync(licenseDir, { recursive: true });
        for (const f of ['state.dat', 'state.dat.bak', 'device-id.json', 'device-id.json.bak']) {
          const src = path.join(best.dir, f);
          const dst = path.join(licenseDir, f);
          if (!exists(src)) continue;
          if (exists(dst)) fs.copyFileSync(dst, dst + '.pre-migration'); // keep, never destroy
          fs.copyFileSync(src, dst);
        }
        report.license = best.dir;
        report.deviceId = exists(path.join(best.dir, 'device-id.json')) ? 'copied-with-license' : 'none-found';
      }
    }

    // ── school settings (store.json) ──
    const dstStore = path.join(userDataDir, 'store.json');
    if (!exists(dstStore)) {
      for (const dir of legacyUserDataDirs(userDataDir, appDataDir)) {
        const src = path.join(dir, 'store.json');
        if (exists(src)) {
          fs.mkdirSync(userDataDir, { recursive: true });
          fs.copyFileSync(src, dstStore);
          report.storeJson = src;
          break;
        }
      }
    }
  } catch (err) {
    report.errors.push(err.message);
  }

  if (report.license || report.storeJson || report.errors.length) {
    try {
      fs.mkdirSync(licenseDir, { recursive: true });
      fs.writeFileSync(path.join(licenseDir, 'migration-report.json'), JSON.stringify({ at: new Date().toISOString(), ...report }, null, 2));
    } catch (_e) { /* report is best effort */ }
  }
  return report;
}

module.exports = { migrate, _legacyLicenseDirs: legacyLicenseDirs, _legacyUserDataDirs: legacyUserDataDirs };

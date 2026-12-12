'use strict';

/**
 * Stable device identifier for license device-binding.
 *
 * Deliberately NOT based on MAC address (adapters change, VMs/dongles
 * spoof or lack one, and it's a weak, easily-cloned signal). Instead:
 *
 *   1. On first run, generate a random UUID and persist it to a file in
 *      the app's per-user data directory.
 *   2. On every run after that, reuse the persisted value.
 *
 * A lightweight, non-identifying hardware hint (platform/arch/cpu model/
 * hostname, hashed) is stored alongside it purely for diagnostics — it is
 * never used as the device id itself, so hardware tweaks (a hostname
 * rename, a RAM upgrade) never invalidate the license.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DEVICE_ID_FILE = 'device-id.json';

function hardwareHint() {
  const raw = [os.platform(), os.arch(), (os.cpus()[0] || {}).model || 'unknown-cpu', os.hostname()].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

/**
 * Returns the stable device id, creating and persisting one on first call.
 * `licenseDir` is the writable directory the license module stores its
 * state in (see config.getLicenseDir) — kept separate from the general
 * app store so it can be backed up/handled independently if needed later.
 */
function getOrCreateDeviceId(licenseDir) {
  fs.mkdirSync(licenseDir, { recursive: true });
  const filePath = path.join(licenseDir, DEVICE_ID_FILE);

  for (const candidate of [filePath, filePath + '.bak']) {
    try {
      const existing = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (existing && typeof existing.deviceId === 'string' && existing.deviceId) {
        // Main file was damaged but the backup is fine: restore it so the
        // SAME deviceId keeps being used (a new id would consume a new slot).
        if (candidate !== filePath) { try { fs.copyFileSync(candidate, filePath); } catch (_e) { /* best effort */ } }
        return existing.deviceId;
      }
    } catch (_err) {
      // Missing or corrupt — try the next candidate, else (re)create below.
    }
  }

  const deviceId = crypto.randomUUID();
  const payload = { deviceId, hardwareHint: hardwareHint(), createdAt: new Date().toISOString() };
  try {
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.copyFileSync(filePath, filePath + '.bak');
  } catch (err) {
    // Persisting failed (read-only disk, permissions, ...). The id still
    // works for this process, but a restart will mint a new one — surface
    // that risk to the caller via logging rather than throwing, since a
    // license check should never crash the app.
    const log = require('../utils/logger');
    log.warn('Could not persist device id, it will not survive a restart:', err.message);
  }
  return deviceId;
}

module.exports = { getOrCreateDeviceId };

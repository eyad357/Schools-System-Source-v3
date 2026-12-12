'use strict';

/**
 * Local cache of activation state.
 *
 * This is ONLY a cache. The License Server is always the source of truth —
 * this file exists so the app can (a) know it was activated before without
 * a network round trip, and (b) survive brief/offline periods via the grace
 * window implemented in service.js. Nothing here should be treated as
 * proof of a valid license on its own.
 *
 * Encrypted at rest with Electron's `safeStorage` (OS keychain/DPAPI-backed)
 * when available; falls back to plain JSON with a logged warning otherwise
 * (e.g. Linux without a keyring) so the app still functions.
 */

const fs = require('fs');
const path = require('path');
const log = require('../utils/logger');

const STATE_FILE = 'state.dat';
const BACKUP_SUFFIX = '.bak';

const EMPTY_STATE = {
  status: 'NOT_ACTIVATED',
  licenseKey: null,
  productId: null,
  deviceId: null,
  activationRef: null, // server-issued activation/token reference, opaque to us
  expiresAt: null,
  lastValidatedAt: null, // last time the server answered ACTIVE
  lastServerAnswerAt: null, // last time the server gave ANY explicit verdict
  lastValidationAttemptAt: null, // last time a validation request was started (success or not)
  clockHighWater: null, // highest trustworthy wall-clock time ever seen (clock-rollback guard)
  lastServerData: null, // last full normalized server response, for forward-compat metadata
  updatedAt: null,
};

function statePath(licenseDir) {
  return path.join(licenseDir, STATE_FILE);
}

function safeStorage() {
  try {
    const { safeStorage: s } = require('electron');
    return s && s.isEncryptionAvailable() ? s : null;
  } catch (_err) {
    return null;
  }
}

function readFile(filePath) {
  const raw = fs.readFileSync(filePath);
  const enc = safeStorage();
  const json = enc ? enc.decryptString(raw) : raw.toString('utf8');
  return { ...EMPTY_STATE, ...JSON.parse(json) };
}

/**
 * Loads the cached state. If the main file is missing/corrupt/undecryptable
 * the last-known-good backup (state.dat.bak, written only while a license
 * was ACTIVE) is used, so a torn write or disk glitch cannot silently turn
 * an activated customer into "never activated".
 */
function load(licenseDir) {
  const filePath = statePath(licenseDir);
  try {
    return readFile(filePath);
  } catch (_err) {
    try {
      const restored = readFile(filePath + BACKUP_SUFFIX);
      if (restored.licenseKey && restored.status === 'ACTIVE') {
        log.warn('License state file unreadable; restored from backup copy.');
        return restored;
      }
    } catch (_err2) { /* no usable backup */ }
    // Missing, corrupt, or undecryptable (e.g. moved to another machine
    // without OS keychain access) — treat as "never activated" rather
    // than crashing. The server remains the source of truth regardless.
    return { ...EMPTY_STATE };
  }
}

function writeAtomic(filePath, buf) {
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, buf, { mode: 0o600 });
  fs.renameSync(tmp, filePath); // atomic replace: never leaves a half-written state.dat
}

function save(licenseDir, state) {
  fs.mkdirSync(licenseDir, { recursive: true });
  const filePath = statePath(licenseDir);
  const toWrite = { ...state, updatedAt: new Date().toISOString() };
  const json = JSON.stringify(toWrite);
  const enc = safeStorage();
  try {
    // Keep a last-known-good copy of the previous ACTIVE state before it is replaced.
    try {
      const prev = readFile(filePath);
      if (prev.licenseKey && prev.status === 'ACTIVE') fs.copyFileSync(filePath, filePath + BACKUP_SUFFIX);
    } catch (_e) { /* nothing valid to back up */ }
    const buf = enc ? enc.encryptString(json) : Buffer.from(json, 'utf8');
    if (!enc) log.warn('OS-level encryption unavailable; license cache stored as plain JSON.');
    writeAtomic(filePath, buf);
    // A server verdict that ends the license must not be undone by restoring an older ACTIVE backup.
    if (['REVOKED', 'EXPIRED', 'INVALID'].includes(state.status)) { try { fs.unlinkSync(filePath + BACKUP_SUFFIX); } catch (_e) { /* none */ } }
  } catch (err) {
    log.error('Failed to persist license state:', err.message);
  }
  return toWrite;
}

/** Deactivation / explicit clear: also drops the backup so a cleared license cannot be resurrected. */
function clear(licenseDir) {
  try { fs.unlinkSync(statePath(licenseDir) + BACKUP_SUFFIX); } catch (_e) { /* none */ }
  return save(licenseDir, { ...EMPTY_STATE });
}

module.exports = { load, save, clear, EMPTY_STATE };

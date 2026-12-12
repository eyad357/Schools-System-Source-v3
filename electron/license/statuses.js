'use strict';

/**
 * Single source of truth for every license status the app can be in.
 * Nothing outside this module should hardcode one of these strings —
 * import LICENSE_STATUS and reference the constant instead.
 */
const LICENSE_STATUS = Object.freeze({
  NOT_ACTIVATED: 'NOT_ACTIVATED',
  ACTIVATING: 'ACTIVATING',
  ACTIVE: 'ACTIVE',
  OFFLINE_GRACE: 'OFFLINE_GRACE',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
  INVALID: 'INVALID',
  SERVER_UNAVAILABLE: 'SERVER_UNAVAILABLE',
});

/** Statuses under which the application is allowed to run. */
const USABLE_STATUSES = new Set([LICENSE_STATUS.ACTIVE, LICENSE_STATUS.OFFLINE_GRACE]);

function isUsable(status) {
  return USABLE_STATUSES.has(status);
}

module.exports = { LICENSE_STATUS, isUsable };

'use strict';

const { ipcMain, BrowserWindow } = require('electron');
const licenseService = require('../license/service');
const log = require('../utils/logger');

let registered = false;

function broadcast(status) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('license:statusChanged', status);
  }
}

function registerLicenseHandlers() {
  if (registered) return;
  registered = true;

  licenseService.onStatusChange(broadcast);

  // Pure local read: opening a window / the license panel / asking for the
  // status NEVER sends a server request. Server checks happen on the persisted
  // 24 h schedule, on push hints, on startup/wake when due, and on the
  // explicit license:revalidate action below.
  ipcMain.handle('license:getStatus', () => licenseService.getStatus());
  ipcMain.handle('license:activate', (_event, licenseKey) => licenseService.activate(licenseKey));
  ipcMain.handle('license:deactivate', () => licenseService.deactivate());
  // Explicit user action ("check now"): allowed, but spam-limited to one request per MANUAL_MIN_INTERVAL.
  ipcMain.handle('license:revalidate', () => licenseService.validateIfStale());
}

module.exports = { registerLicenseHandlers };

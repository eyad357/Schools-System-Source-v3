'use strict';

const path = require('path');
const http = require('http');
const { app, BrowserWindow, dialog, powerMonitor } = require('electron');

const log = require('../utils/logger');
const paths = require('../utils/paths');
const { createSplashWindow, createMainWindow } = require('./window');
const { createActivationWindow } = require('../license/activationWindow');
const { buildMenu } = require('./menu');
const { registerDialogHandlers } = require('../ipc/dialogHandlers');
const { registerPdfHandlers } = require('../ipc/pdfHandlers');
const { registerAppHandlers } = require('../ipc/appHandlers');
const { registerLicenseHandlers } = require('../ipc/licenseHandlers');
const licenseService = require('../license/service');
const { isUsable } = require('../license/statuses');
const licenseMigration = require('../license/migration');
const licenseConfig = require('../license/config');
const autoBackup = require('../utils/autoBackup');
const { PREFERRED_PORTS } = require('../config');

const PRELOAD_PATH = path.join(__dirname, '..', 'preload', 'preload.js');

let mainWindow = null;
let splashWindow = null;
let activationWindow = null;
let httpServer = null;
let expressApp = null;
let activePort = null;

// True from the moment a running app's license becomes unusable (explicit
// server verdict) until reactivation succeeds. While true, window-all-closed
// must not quit the process — the whole point of this flow is that Electron
// stays alive so the activation window can be used. It also makes
// enterReactivationMode() idempotent: a repeated invalid verdict while we're
// already showing the activation window is a no-op instead of tearing down
// and recreating it.
let reactivating = false;

// ── Single instance lock: focus the existing window instead of opening a second one. ──
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(bootstrap).catch((err) => {
    log.error('Fatal startup error:', err);
    dialog.showErrorBox('خطأ في بدء التشغيل', String(err && err.message ? err.message : err));
    app.quit();
  });
}

async function bootstrap() {
  // Must run before anything reads/creates license or store files: copies an
  // older install's activation, deviceId and settings (never deletes/overwrites).
  try {
    const report = licenseMigration.migrate({
      userDataDir: paths.getUserDataDir(),
      appDataDir: app.getPath('appData'),
      licenseDir: licenseConfig.getLicenseDir(paths.getUserDataDir()),
    });
    if (report.license || report.storeJson) log.info(`Upgrade migration: license=${report.license || '-'}, store.json=${report.storeJson || '-'}`);
    if (report.errors.length) log.warn('Upgrade migration errors:', report.errors.join('; '));
  } catch (err) {
    log.warn('Upgrade migration skipped:', err.message);
  }

  registerDialogHandlers();
  registerPdfHandlers();
  registerAppHandlers();
  registerLicenseHandlers();

  splashWindow = createSplashWindow();

  const ready = await ensureLicensed();
  if (!ready) return; // waiting on the activation window; launchApp() takes over from there

  await launchApp();
}

/**
 * Resolves before the rest of bootstrap runs. Returns true if the app can
 * proceed immediately (already ACTIVE/OFFLINE_GRACE locally); otherwise
 * shows the activation window and returns false — launchApp() is called
 * once activation succeeds instead.
 */
async function ensureLicensed() {
  const current = licenseService.getStatus();
  if (isUsable(current.status)) {
    // Startup never blocks on the network, and only asks the server when the
    // persisted 24 h schedule says a check is DUE - restarting the app several
    // times a day sends at most one validation, not one per launch.
    licenseService.validateIfDue().catch((err) => log.warn('Startup license validation failed:', err.message));
    return true;
  }

  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
  activationWindow = createActivationWindow(PRELOAD_PATH);

  const unsubscribe = licenseService.onStatusChange((status) => {
    if (isUsable(status.status) && activationWindow && !activationWindow.isDestroyed()) {
      unsubscribe();
      activationWindow.close();
      activationWindow = null;
      splashWindow = createSplashWindow();
      launchApp().catch((err) => {
        log.error('Fatal startup error after activation:', err);
        dialog.showErrorBox('خطأ في بدء التشغيل', String(err && err.message ? err.message : err));
        app.quit();
      });
    }
  });

  activationWindow.on('closed', () => {
    activationWindow = null;
    // The user closed the activation window without activating — nothing
    // else can run without a valid license, so quit rather than hang.
    if (!BrowserWindow.getAllWindows().length) app.quit();
  });

  return false;
}

async function launchApp() {
  try {
    await startServer();
  } catch (err) {
    log.error('Failed to start embedded server:', err);
    dialog.showErrorBox(
      'تعذر تشغيل الخادم الداخلي',
      `تعذر إيجاد منفذ متاح لتشغيل التطبيق. أغلق أي برامج أخرى قد تستخدم المنفذ 3000 ثم أعد المحاولة.\n\n${err.message}`
    );
    app.quit();
    return;
  }

  mainWindow = createMainWindow(PRELOAD_PATH);
  setupMenu(mainWindow);
  mainWindow.loadURL(`http://127.0.0.1:${activePort}`);

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    log.error('Renderer failed to load:', code, desc);
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    log.error('Renderer process gone:', details.reason);
    dialog.showErrorBox('توقف واجهة البرنامج', 'حدث خطأ غير متوقع، سيتم إعادة تحميل البرنامج.');
    mainWindow.loadURL(`http://127.0.0.1:${activePort}`);
  });

  autoBackup.schedule(expressApp);

  licenseService.startPeriodicValidation();
  setupReconnectRevalidation();
  setupLicenseShutdownWatch();
}

let reconnectHooked = false;
function setupReconnectRevalidation() {
  if (reconnectHooked) return;
  reconnectHooked = true;
  // Wake from sleep: the timer may have been missed while the PC slept, so
  // check - but only if the 24 h schedule says a validation is due.
  powerMonitor.on('resume', () => {
    licenseService.validateIfDue().catch((err) => log.warn('Post-resume license validation failed:', err.message));
  });
}

let licenseShutdownHooked = false;
/**
 * While the app is running, an explicit server verdict (revoked/expired/
 * invalid/not_found/deleted/device_limit_reached) must trigger reactivation
 * mode. A network failure alone must never do this — that's why we key off
 * meta.verdict === 'server' rather than the status string: EXPIRED can also
 * result from offline grace simply running out, which is NOT an explicit
 * verdict and must leave the app running (existing offline/grace behavior,
 * unchanged).
 */
function setupLicenseShutdownWatch() {
  if (licenseShutdownHooked) return;
  licenseShutdownHooked = true;
  licenseService.onStatusChange((status, meta) => {
    log.info(`License status change observed in main.js: status=${status.status}, verdict=${meta && meta.verdict}`);
    if (meta && meta.verdict === 'server' && !isUsable(status.status)) {
      enterReactivationMode(status);
    }
  });
}

/**
 * Runtime license invalidation while the app is running: close the main
 * window and stop main-app operation, but keep the Electron process alive
 * and reuse the existing activation window so the user can enter a new
 * license without restarting the app. Never calls app.quit() — that's
 * reserved for the first-launch path (ensureLicensed's own 'closed'
 * handler) where there is genuinely nothing else the process could do.
 *
 * Idempotent via the `reactivating` flag: a second invalid verdict arriving
 * while the activation window is already open is a no-op.
 */
function enterReactivationMode(status) {
  if (reactivating) return;
  reactivating = true;

  log.warn(`License became unusable while running (${status.status}) - entering reactivation mode.`);
  licenseService.stopPeriodicValidation();

  // Stop the embedded server so launchApp() can start a clean one once a
  // valid license is entered, instead of colliding with the old listener.
  if (httpServer) {
    try { httpServer.close(); } catch (err) { log.warn('Failed to close embedded server:', err.message); }
  }
  httpServer = null;
  expressApp = null;
  activePort = null;

  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.destroy();
  }
  mainWindow = null;

  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
  splashWindow = null;

  openReactivationWindow();
}

/**
 * Opens the existing activation window (electron/license/activation/) and
 * waits for a usable license. On success, closes the activation window and
 * relaunches the main app via the existing launchApp() path. On failure the
 * activation window's own error UI stays up — no native blocking dialog.
 */
function openReactivationWindow() {
  activationWindow = createActivationWindow(PRELOAD_PATH);
  let resolved = false;

  const unsubscribe = licenseService.onStatusChange((s) => {
    if (resolved) return;
    if (isUsable(s.status) && activationWindow && !activationWindow.isDestroyed()) {
      resolved = true;
      unsubscribe();
      const win = activationWindow;
      activationWindow = null;
      reactivating = false;
      win.close();
      splashWindow = createSplashWindow();
      launchApp().catch((err) => {
        log.error('Fatal startup error after reactivation:', err);
        dialog.showErrorBox('خطأ في بدء التشغيل', String(err && err.message ? err.message : err));
        app.quit();
      });
    }
  });

  activationWindow.on('closed', () => {
    if (resolved) return; // handled by the success branch above
    activationWindow = null;
    unsubscribe();
    // The user dismissed the activation window without entering a valid
    // license. Per spec we do not quit here; the process stays alive with
    // no windows until a valid license is entered (e.g. the user reopens
    // it via the OS, which re-enters bootstrap()/ensureLicensed()).
  });
}

function setupMenu(win) {
  const { Menu } = require('electron');
  Menu.setApplicationMenu(buildMenu(win));
}

async function startServer() {
  const { createApp } = require('../../server/app');
  expressApp = await createApp();

  for (const port of PREFERRED_PORTS) {
    try {
      await listenOn(port);
      activePort = httpServer.address().port;
      log.info(`Embedded server listening on http://127.0.0.1:${activePort}`);
      return;
    } catch (err) {
      if (err.code === 'EADDRINUSE') {
        log.warn(`Port ${port || '(auto)'} is in use, trying the next one...`);
        continue;
      }
      throw err;
    }
  }
  throw new Error('تعذر إيجاد أي منفذ متاح لتشغيل الخادم.');
}

function listenOn(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(expressApp);
    server.once('error', (err) => {
      server.removeAllListeners();
      reject(err);
    });
    server.listen(port, '127.0.0.1', () => {
      httpServer = server;
      resolve();
    });
  });
}

app.on('window-all-closed', () => {
  if (httpServer) httpServer.close();
  // Destroying the main window as part of enterReactivationMode() can fire
  // this event too; the whole point of reactivation mode is that the
  // process must NOT quit here.
  if (process.platform !== 'darwin' && !reactivating) app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) bootstrap();
});

// Run the "backup on exit" setting exactly once, before the app actually quits.
let exitBackupDone = false;
app.on('before-quit', async (event) => {
  const shouldBackup = expressApp && expressApp.locals.store.settings.backup_on_exit === 'true';
  if (shouldBackup && !exitBackupDone) {
    event.preventDefault();
    exitBackupDone = true;
    await autoBackup.backupOnExit(expressApp);
    app.quit();
  }
});

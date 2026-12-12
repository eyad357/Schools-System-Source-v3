'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const log = require('../electron/utils/logger');
const Store = require('./store/store');
const evidenceService = require('./services/evidenceService');
const evidenceWatcher = require('./services/evidenceWatcher');
const sectionFilesService = require('./services/sectionFilesService');
const paths = require('../electron/utils/paths');
const { SELF_HEAL_INTERVAL_MS, JSON_BODY_LIMIT, CONTENT_SECURITY_POLICY } = require('./config');

function resolveEvidenceRoot(store) {
  const custom = store.school.evidence_root;
  return custom && custom.trim() ? custom.trim() : paths.getDefaultEvidenceRoot();
}

// "من نحن؟" and "سجل التقويم" — the two independent, non-standards
// sections (see electron/utils/paths.js). Created up front, the same way
// evidenceService.ensureAllFolders() creates indicator folders, so they
// exist from the moment the app is installed/started — never lazily
// created the first time a user opens either section in the UI.
async function ensureSectionFolders(evidenceRoot) {
  await sectionFilesService.ensureFolder(paths.getAboutUsDir(evidenceRoot));
  await sectionFilesService.ensureFolder(paths.getCalendarLogDir(evidenceRoot));
  await sectionFilesService.ensureFolder(paths.getSurveysDir(evidenceRoot)); // «الاستبانات» — مجلد فعلي مستقل من لحظة التشغيل
  await sectionFilesService.ensureFolder(paths.getEvaluationDir(evidenceRoot));
  await sectionFilesService.ensureFolder(paths.getNafsDir(evidenceRoot)); // «تحليل نافس» — مجلد فعلي مستقل من لحظة التشغيل
  await sectionFilesService.ensureFolder(paths.getGatDir(evidenceRoot)); // «تحليل القدرات والتحصيلي» — مجلد فعلي مستقل من لحظة التشغيل
}

async function createApp() {
  const app = express();
  const store = new Store(paths.getStoreFile());

  app.locals.store = store;
  app.locals.sseClients = new Set();
  app.locals.evidenceRoot = resolveEvidenceRoot(store);

  // ── First-run bootstrap: create the evidence folder tree and seed any
  //    bundled template files, without ever touching existing content. ──
  await evidenceService.seedFromTemplate(paths.getEvidenceTemplatePath(), app.locals.evidenceRoot);
  await evidenceService.ensureAllFolders(app.locals.evidenceRoot);
  await ensureSectionFolders(app.locals.evidenceRoot);

  // ── Self-healing: if the evidence root (or any indicator folder inside it)
  //    is ever deleted while the app is running — accidentally or otherwise —
  //    recreate the missing structure automatically. ensureAllFolders() only
  //    ever creates missing directories; it never touches or overwrites any
  //    existing file, so any user data that survives is always preserved. ──
  setInterval(async () => {
    try {
      const rootExisted = fs.existsSync(app.locals.evidenceRoot);
      await evidenceService.ensureAllFolders(app.locals.evidenceRoot);
      await ensureSectionFolders(app.locals.evidenceRoot);
      if (!rootExisted) {
        log.warn('Evidence root was missing and has been recreated:', app.locals.evidenceRoot);
        evidenceWatcher.restart(app.locals.evidenceRoot, evidenceWatcher.onEvent);
        app.locals.broadcastSSE({ event: 'root_restored' });
      }
    } catch (err) {
      log.error('Self-heal check failed:', err.message);
    }
  }, SELF_HEAL_INTERVAL_MS).unref();

  app.locals.broadcastSSE = (payload) => {
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of app.locals.sseClients) {
      try { res.write(data); } catch (_) { /* client likely gone */ }
    }
  };

  app.locals.setEvidenceRoot = async (newRoot) => {
    const resolved = newRoot && newRoot.trim() ? newRoot.trim() : paths.getDefaultEvidenceRoot();
    app.locals.evidenceRoot = resolved;
    require('./services/evidenceIndex').clearAll('evidence-root-changed');
    await evidenceService.ensureAllFolders(resolved);
    await ensureSectionFolders(resolved);
    evidenceWatcher.restart(resolved, (evt) => {
      app.locals.broadcastSSE(evt);
      if (evt.event === 'add') {
        store.addAudit({ action: 'file_detected', target: evt.file, indicator: evt.code, details: 'تم اكتشافه تلقائيًا من مجلد الشواهد' });
      } else if (evt.event === 'remove') {
        store.addAudit({ action: 'file_deleted', target: evt.file, indicator: evt.code, details: 'أُزيل يدويًا من مجلد الشواهد' });
      }
    });
  };

  // Start watching immediately.
  evidenceWatcher.start(app.locals.evidenceRoot, (evt) => {
    app.locals.broadcastSSE(evt);
    if (evt.event === 'add') {
      store.addAudit({ action: 'file_detected', target: evt.file, indicator: evt.code, details: 'تم اكتشافه تلقائيًا من مجلد الشواهد' });
    } else if (evt.event === 'remove') {
      store.addAudit({ action: 'file_deleted', target: evt.file, indicator: evt.code, details: 'أُزيل يدويًا من مجلد الشواهد' });
    }
  });

  // ── Security headers (local desktop app: content is 100% first-party). ──
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  // ── Static renderer files ──
  // No-cache: this is served from an embedded, same-machine localhost server,
  // not a real network CDN, so there is no latency benefit to HTTP caching —
  // and Chromium's disk cache persists across app restarts (it survives even
  // fully quitting/reopening the app), which was causing stale app/js/*.js
  // (including the vendor pdf.js files) to keep being served after they were
  // fixed on disk. Force every request to always re-read the current file.
  app.use(express.static(paths.getAppDir(), {
    etag: false,
    lastModified: false,
    cacheControl: false,
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    },
  }));

  // ── Static logo files (served from userData, writable) ──
  const logosDir = path.join(paths.getUserDataDir(), 'logos');
  fs.mkdirSync(logosDir, { recursive: true });
  app.use('/uploads/logos', express.static(logosDir));
  app.locals.logosDir = logosDir;

  // ── API routes ──
  app.use('/api/school', require('./routes/school'));
  app.use('/api/logo', require('./routes/logo'));
  app.use('/api/structure', require('./routes/structure'));
  app.use('/api/stats', require('./routes/stats'));
  app.use('/api/integrity', require('./routes/integrity'));
  app.use('/api/index', require('./routes/evidenceIndex')); // فهرس الشواهد (حالة/تحقق/إعادة بناء) — المرحلة 2
  app.use('/api/events', require('./routes/events'));
  app.use('/api', require('./routes/files')); // /api/files/:code, /api/file/:code/:name, /api/upload(-raw)/:code, /api/open-folder/:code
  app.use('/api/records-guide', require('./routes/recordsGuide').router); // «دليل السجلات» — مرجع محلي ثابت للقراءة فقط
  app.use('/api/sections', require('./routes/sections').router); // /api/sections/:sectionId/... — "من نحن؟" و "سجل التقويم"، مستقلان عن نظام المعايير
  app.use('/api/nafs', require('./routes/nafs')); // «تحليل نافس» — بطاقة النتائج الرسمية والتقرير المرجعي (مستقل تمامًا عن التحليل وخطة التحسين)
  app.use('/api/gat', require('./routes/gat')); // «تحليل القدرات والتحصيلي» — بطاقة القدرات والتحصيلي وتقاريرها (مستقل تمامًا عن تحليل نافس)
  app.use('/api/evaluation', require('./routes/evaluation')); // «التحليل والتقييم» — تقرير الهيئة وبياناته المستخرجة
  app.use('/api/targets', require('./routes/targets')); // المستهدفات التي تحددها المدرسة (مستقلة عن نتائج الهيئة)
  app.use('/api/evidence-guide', require('./routes/evidenceGuide')); // دليل الشواهد المرجعي (قراءة فقط)
  app.use('/api/settings', require('./routes/settings'));
  app.use('/api/license', require('./routes/license'));
  app.use('/api/audit', require('./routes/audit'));
  app.use('/api/recent-views', require('./routes/recentViews'));
  app.use('/api/progress', require('./routes/progress'));
  app.use('/api', require('./routes/backup')); // POST /api/backup, GET /api/backups, GET /api/backup/download/:filename

  // ── Fallback error handler ──
  app.use((err, req, res, _next) => {
    log.error('Unhandled route error:', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.' });
  });

  store.addAudit({ action: 'app_started', details: 'تشغيل التطبيق' });

  return app;
}

module.exports = { createApp, resolveEvidenceRoot };

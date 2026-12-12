'use strict';

/**
 * Routes for the two independent, non-standards sections:
 *   /api/sections/about          — "من نحن؟"
 *   /api/sections/calendar-log   — "سجل التقويم"
 *
 * These are deliberately NOT part of routes/files.js: they must never be
 * reachable through, or confused with, the indicator/evidence endpoints
 * (/api/files/:code, /api/upload/:code, ...), and they must never touch
 * evidenceService.CODES/MANIFEST, indicatorMap, stats, or progress. The
 * only thing they reuse from the evidence system is the underlying file
 * mechanism itself (server/services/sectionFilesService.js, which in turn
 * reuses evidenceService's dir-based write/format primitives) — per the
 * requirement that this NOT be a separately-invented file system.
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const sectionFilesService = require('../services/sectionFilesService');
const evidenceService = require('../services/evidenceService');
const paths = require('../../electron/utils/paths');
const FileSupportPolicy = require('../../app/js/file-support-policy.js');
const log = require('../../electron/utils/logger');

// The only two valid sections. Anything else is a 404 — never resolved
// against the filesystem, never treated as "close enough".
const SECTIONS = {
  about: {
    name: 'من نحن؟',
    getDir: (evidenceRoot) => paths.getAboutUsDir(evidenceRoot),
  },
  'calendar-log': {
    name: 'سجل التقويم',
    getDir: (evidenceRoot) => paths.getCalendarLogDir(evidenceRoot),
  },
  // «الاستبانات» — قسم رئيسي مستقل بنفس آلية ملفات «من نحن؟»
  // (نفس المسارات والتحقق والتخزين)، بمجلد مستقل.
  surveys: {
    name: 'الاستبانات',
    getDir: (evidenceRoot) => paths.getSurveysDir(evidenceRoot),
  },
  // «التحليل والتقييم» — registered ONLY so the unchanged file-serving route and
  // the unchanged in-app Viewer (Viewer.openSection) can open the uploaded
  // Authority report. The report is written/replaced through
  // routes/evaluation.js, which validates it is a real PDF first.
  'evaluation-report': {
    name: 'تقرير التقويم المدرسي',
    getDir: (evidenceRoot) => paths.getEvaluationDir(evidenceRoot),
  },
  // «تحليل نافس» — للسبب نفسه: عرض الملفين المرفوعين في العارض الداخلي الحالي؛ الكتابة تتم عبر routes/nafs.js بعد التحقق من أنهما PDF سليمان.
  nafs: {
    name: 'تحليل نافس',
    getDir: (evidenceRoot) => paths.getNafsDir(evidenceRoot),
  },
  // «تحليل القدرات والتحصيلي» — لعرض البطاقة المرفوعة في العارض الداخلي نفسه؛ الكتابة تتم عبر routes/gat.js بعد التحقق من أنها PDF سليم.
  gat: {
    name: 'تحليل القدرات والتحصيلي',
    getDir: (evidenceRoot) => paths.getGatDir(evidenceRoot),
  },
};

function resolveSection(req, res) {
  const meta = SECTIONS[req.params.sectionId];
  if (!meta) {
    res.status(404).json({ error: 'قسم غير معروف' });
    return null;
  }
  const { evidenceRoot } = req.app.locals;
  return { meta, dir: meta.getDir(evidenceRoot) };
}

const rawBody = express.raw({ type: '*/*', limit: Math.ceil(FileSupportPolicy.MAX_UPLOAD_BYTES / (1024 * 1024)) + 'mb' });

function decodeFilename(headerVal, fallback) {
  if (!headerVal) return fallback;
  try { return decodeURIComponent(headerVal); } catch { return fallback; }
}

// Same shape as routes/files.js#classifyStorageError — never echoes
// err.message/err.stack to the client (may contain an internal absolute
// path); logged server-side for diagnosis instead.
function classifyStorageError(err, context) {
  log.error(`[sections] ${context} failed:`, err);
  switch (err && err.code) {
    case 'ENOSPC':
      return { status: 500, reason: 'STORAGE_ERROR', message: 'لا توجد مساحة تخزين كافية على القرص لحفظ الملف.' };
    case 'EACCES':
    case 'EPERM':
      return { status: 500, reason: 'PERMISSION_DENIED', message: 'تم رفض الإذن للكتابة في هذا القسم. تحقق من صلاحيات المجلد.' };
    case 'EROFS':
      return { status: 500, reason: 'PERMISSION_DENIED', message: 'مجلد هذا القسم للقراءة فقط حاليًا ولا يمكن الكتابة إليه.' };
    case 'ENOENT':
      return { status: 500, reason: 'STORAGE_ERROR', message: 'تعذر الوصول إلى مسار التخزين المطلوب.' };
    default:
      return { status: 500, reason: 'UNKNOWN_ERROR', message: 'حدث خطأ غير متوقع أثناء العملية. حاول مرة أخرى.' };
  }
}

// GET /api/sections/:sectionId/meta
router.get('/:sectionId/meta', (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  res.json({ id: req.params.sectionId, name: resolved.meta.name });
});

// GET /api/sections/:sectionId/files — نفس شكل قائمة المؤشرات تمامًا
// ({ folderExists, files, dirs }) زائد `order` (ترتيب المستخدم اليدوي)،
// لتعمل FileGridControls على القسم دون أي تعديل فيها.
router.get('/:sectionId/files', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const { store } = req.app.locals;
  const data = await sectionFilesService.listFiles(resolved.dir);
  res.json(Object.assign({}, data, { order: store.getSectionFileOrder(req.params.sectionId) }));
});

// PUT /api/sections/:sectionId/files-order — { order: [اسم/مسار نسبي, ...] }
// ترتيب المستخدم اليدوي (سحب بالضغط المطوّل). يحفظ أسماء فقط ولا يلمس أي ملف.
// (مرآة PUT /api/files-order/:code في routes/files.js)
router.put('/:sectionId/files-order', express.json({ limit: '2mb' }), async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const { store } = req.app.locals;
  const raw = req.body && req.body.order;
  if (!Array.isArray(raw) || raw.length > 20000) return res.status(400).json({ error: 'ترتيب غير صالح' });
  const seen = new Set(), order = [];
  for (const n of raw) {
    const rel = typeof n === 'string' ? evidenceService.safeRel(n) : null; // اسم ملف/مجلد أو مسار نسبي داخل القسم
    if (!rel || rel !== n || seen.has(rel)) continue;
    seen.add(rel); order.push(rel);
  }
  store.setSectionFileOrder(req.params.sectionId, order);
  res.json({ success: true, count: order.length });
});

// GET /api/sections/:sectionId/file/:name — view/download a single file
router.get('/:sectionId/file/:name', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const filePath = sectionFilesService.getFilePath(resolved.dir, req.params.name);
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'الملف غير موجود' });
  res.sendFile(filePath);
});

// DELETE /api/sections/:sectionId/file/:name — :name قد يكون مسارًا نسبيًا
// لملف داخل مجلد فرعي ('a/b.pdf')، مرآةً لمسار المؤشرات.
router.delete('/:sectionId/file/:name', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const { store } = req.app.locals;
  const result = await sectionFilesService.deleteFile(resolved.dir, req.params.name);
  if (!result.ok) return res.status(404).json({ error: 'الملف غير موجود' });
  if (result.rel) store.renameInSectionFileOrder(req.params.sectionId, result.rel, null);
  store.addAudit({ action: 'file_deleted', target: result.rel || req.params.name, indicator: resolved.meta.name, details: 'حُذف من داخل التطبيق' });
  res.json({ success: true });
});

// DELETE /api/sections/:sectionId/folder/:rel — يحذف مجلدًا فرعيًا بكل
// محتوياته (الواجهة تطلب تأكيدًا صريحًا). مرآة DELETE /api/folder/:code/:rel.
router.delete('/:sectionId/folder/:rel', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const { store } = req.app.locals;
  let result;
  try { result = sectionFilesService.deleteFolder(resolved.dir, req.params.rel); }
  catch (err) { const c = classifyStorageError(err, `delete folder in section ${req.params.sectionId}`); return res.status(c.status).json({ error: c.message, reason: c.reason }); }
  if (!result.ok) return res.status(404).json({ error: 'المجلد غير موجود' });
  store.removeFromSectionFileOrderTree(req.params.sectionId, result.rel);
  store.addAudit({ action: 'folder_deleted', target: result.rel, indicator: resolved.meta.name, details: `حُذف مجلد بكل محتوياته (${result.files} ملف) من داخل التطبيق` });
  res.json({ success: true, files: result.files });
});

// POST /api/sections/:sectionId/upload — raw request body = file bytes,
// x-filename header = original name. Validation is authoritative here
// (never trust the client) via the same FileSupportPolicy the evidence
// upload path uses.
router.post('/:sectionId/upload', rawBody, async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const { store } = req.app.locals;
  const { dir, meta } = resolved;

  const filename = path.basename(decodeFilename(req.headers['x-filename'], `file-${Date.now()}`));
  const body = req.body || Buffer.alloc(0);

  // x-relpath: مجلد فرعي (نسبي لمجلد القسم) يُحفظ فيه الملف، لرفع مجلد
  // بتقسيمته — نفس هيدر رفع المؤشرات تمامًا. غائب ⇒ مجلد القسم نفسه.
  const relDirRaw = decodeFilename(req.headers['x-relpath'], '');
  let relDir = '';
  if (relDirRaw) {
    relDir = evidenceService.safeRel(relDirRaw);
    if (!relDir) return res.status(400).json({ error: 'اسم مجلد غير صالح', reason: 'INVALID_FOLDER' });
  }

  const verdict = FileSupportPolicy.classifyUpload({
    filename,
    size: body.length,
    headerBytes: body.length ? body.subarray(0, 16) : null,
  });
  if (!verdict.ok) {
    store.addAudit({
      action: 'file_upload_rejected', target: filename, indicator: meta.name,
      details: `${verdict.reason}: ${verdict.friendlyDetail}`,
    });
    const status = (verdict.reason === 'INVALID_FILENAME' || verdict.reason === 'EMPTY_FILE') ? 400 : 415;
    return res.status(status).json({
      error: verdict.friendlyTitle,
      detail: verdict.friendlyDetail,
      reason: verdict.reason,
      extension: verdict.ext,
      allowedExtensions: FileSupportPolicy.allowedExtensionsList(),
    });
  }

  try {
    const destDir = evidenceService.ensureSubdir(dir, relDir);
    if (!destDir) return res.status(400).json({ error: 'اسم مجلد غير صالح', reason: 'INVALID_FOLDER' });
    const result = sectionFilesService.writeFile(destDir, filename, body);
    const relName = relDir ? `${relDir}/${result.filename}` : result.filename;
    store.addAudit({
      action: 'file_uploaded', target: relName, indicator: meta.name,
      details: result.filename === filename ? undefined : `الاسم الأصلي: ${filename} — أُعيد تسميته تلقائيًا لتفادي استبدال ملف موجود`,
    });
    res.json({ success: true, filename: relName, originalFilename: filename, size: result.size, sha256: result.sha256 });
  } catch (err) {
    const classified = classifyStorageError(err, `upload to section ${req.params.sectionId}`);
    res.status(classified.status).json({ error: classified.message, reason: classified.reason });
  }
});

// GET /api/sections/:sectionId/file-policy — same table the server
// validates against; lets the frontend avoid hardcoding its own copy.
router.get('/:sectionId/file-policy', (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  res.json({
    extensions: FileSupportPolicy.EXTENSIONS,
    categories: FileSupportPolicy.CATEGORIES,
    allowedExtensions: FileSupportPolicy.allowedExtensionsList(),
  });
});

// POST /api/sections/:sectionId/open-folder — reveals the section folder
// in the OS file explorer.
router.post('/:sectionId/open-folder', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  fs.mkdirSync(resolved.dir, { recursive: true });
  try {
    const { shell } = require('electron');
    await shell.openPath(resolved.dir);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sections/:sectionId/open-file/:name — opens the file with the
// OS default application (mirrors /api/open-file/:code/:name).
router.post('/:sectionId/open-file/:name', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const filePath = sectionFilesService.getFilePath(resolved.dir, req.params.name);
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'الملف غير موجود' });
  try {
    const { shell } = require('electron');
    const errMsg = await shell.openPath(filePath);
    if (errMsg) return res.status(500).json({ error: errMsg });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/sections/:sectionId/file/rename — { oldName, newName } in body.
router.patch('/:sectionId/file/rename', async (req, res) => {
  const resolved = resolveSection(req, res);
  if (!resolved) return;
  const { store } = req.app.locals;
  const { oldName, newName } = req.body || {};
  if (!oldName || !newName) return res.status(400).json({ error: 'اسم الملف الحالي والاسم الجديد مطلوبان' });

  let result;
  try {
    result = sectionFilesService.renameFile(resolved.dir, oldName, newName);
  } catch (err) {
    const classified = classifyStorageError(err, `rename in section ${req.params.sectionId}`);
    return res.status(classified.status).json({ error: classified.message, reason: classified.reason });
  }

  if (!result.ok) {
    switch (result.reason) {
      case 'INVALID_NAME': return res.status(400).json({ error: 'اسم الملف الجديد غير صالح' });
      case 'INVALID_CHARS': return res.status(400).json({ error: 'اسم الملف يحتوي على رموز غير مسموح بها' });
      case 'NAME_TOO_LONG': return res.status(400).json({ error: `اسم الملف أطول من الحد المسموح (${FileSupportPolicy.MAX_FILENAME_LENGTH} حرفًا)` });
      case 'TRAILING_DOT_OR_SPACE': return res.status(400).json({ error: 'لا يمكن أن ينتهي اسم الملف بنقطة أو مسافة' });
      case 'RESERVED_NAME': return res.status(400).json({ error: 'اسم الملف محجوز من قبل نظام التشغيل ولا يمكن استخدامه' });
      case 'INVALID_PATH': return res.status(400).json({ error: 'مسار غير صالح' });
      case 'SOURCE_NOT_FOUND': return res.status(404).json({ error: 'الملف الأصلي غير موجود' });
      case 'NOT_A_FILE': return res.status(404).json({ error: 'الملف الأصلي غير موجود' });
      case 'DUPLICATE': return res.status(409).json({ error: `يوجد ملف آخر بهذا الاسم بالفعل: ${result.filename}` });
      /* istanbul ignore next */
      default: return res.status(500).json({ error: 'فشلت إعادة التسمية' });
    }
  }

  if (result.noop) return res.json({ success: true, filename: result.filename });

  store.renameInSectionFileOrder(req.params.sectionId, result.oldName, result.filename);
  store.addAudit({ action: 'file_renamed', target: `${result.oldName} ← ${result.filename}`, indicator: resolved.meta.name, details: 'أُعيدت تسميته من داخل التطبيق' });
  res.json({ success: true, filename: result.filename });
});

module.exports = { router, SECTIONS };

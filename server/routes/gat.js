'use strict';

/**
 * /api/gat — «تحليل بطاقة القدرات والتحصيلي» (قسم مستقل: صفحته وحالته ومساره ومجلده منفصلة عن «تحليل نافس»).
 *
 *   GET    /           الحالة المحفوظة + سلامة الملف (هل تغيّر عمّا حُلِّل؟)
 *   POST   /stage      رفع مرحلي لـ PDF بعد التحقق من أنه PDF — لا يغيّر شيئًا معتمدًا
 *   PUT    /commit     اعتماد تحليل ملف (جديد/إعادة تحليل) — يرفض 409 إن تغيّرت النسخة
 *   POST   /exports    تسجيل ملف مُصدَّر في السجل
 *   DELETE /doc        إزالة الملف ونتائج تحليله
 * قراءة PDF نفسه (النص والرسوم) تتم في المتصفح عبر pdf.js المضمّن؛ عرض الملف عبر /api/sections/gat/file/:name والعارض الداخلي.
 */

const express = require('express');
const path = require('path');
const router = express.Router();
const gatService = require('../services/gatService');
const sectionFilesService = require('../services/sectionFilesService');
const paths = require('../../electron/utils/paths');
const log = require('../../electron/utils/logger');

const MAX_BYTES = 60 * 1024 * 1024;
const rawBody = express.raw({ type: '*/*', limit: MAX_BYTES });
const dirOf = (req) => paths.getGatDir(req.app.locals.evidenceRoot);
const decodeName = (h, fb) => { if (!h) return fb; try { return decodeURIComponent(h); } catch { return fb; } };
const MSG = {
  STALE: 'تغيّر التحليل المحفوظ منذ فتحت الصفحة. أعد تحميل الصفحة ثم أعد المحاولة.',
  NOT_PDF: 'الملف ليس PDF سليمًا.', NO_CARD: 'لا توجد بيانات بطاقة صالحة.', BAD_CARD: 'بيانات البطاقة المرسلة غير صالحة.', BAD_STAGED: 'الملف المرحلي غير صالح.',
  STAGED_GONE: 'انتهت صلاحية الملف المرفوع مؤقتًا. أعد رفعه.', CHANGED_DURING_ANALYSIS: 'تغيّر الملف أثناء التحليل. أعد المحاولة.',
  FILE_MISSING: 'الملف غير موجود في مجلد «تحليل القدرات والتحصيلي». أعد رفعه.', NO_EXISTING_DOC: 'لا يوجد ملف محفوظ لإعادة تحليله.', NO_STATE: 'لا يوجد تحليل محفوظ.', NO_DOC: 'الملف غير موجود.',
};
function fail(res, r) { res.status(r.status || 400).json({ error: MSG[r.reason] || 'تعذر تنفيذ الطلب.', reason: r.reason, revision: r.revision }); }
function storageFail(res, err, what) {
  log.error(`[gat] ${what} failed:`, err);
  const code = err && err.code;
  const msg = code === 'ENOSPC' ? 'لا توجد مساحة تخزين كافية. لم يتغير التحليل السابق.' : (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') ? 'تعذر الكتابة في مجلد «تحليل القدرات والتحصيلي» لأن الملف أو المجلد مفتوح في برنامج آخر أو لا تتوفر صلاحية. لم يتغير التحليل السابق.' : 'تعذر حفظ البيانات. لم يتغير التحليل السابق.';
  res.status(500).json({ error: msg, reason: 'STORAGE_ERROR', detail: code || null });
}

router.get('/', (req, res) => {
  try { res.json(gatService.describe(dirOf(req))); } catch (err) { storageFail(res, err, 'read'); }
});

router.post('/stage', rawBody, async (req, res) => {
  const dir = dirOf(req);
  const body = req.body || Buffer.alloc(0);
  const filename = path.basename(decodeName(req.headers['x-filename'], 'gat.pdf'));
  if (!/\.pdf$/i.test(filename)) return res.status(415).json({ error: 'الملف يجب أن يكون بصيغة PDF.', reason: 'NOT_PDF' });
  if (!gatService.isPdfBuffer(body)) return res.status(415).json({ error: 'الملف ليس PDF سليمًا أو تالف.', reason: 'NOT_PDF' });
  try {
    await sectionFilesService.ensureFolder(dir);
    res.json(Object.assign({ success: true, originalName: filename }, gatService.stageUpload(dir, body)));
  } catch (err) { storageFail(res, err, 'stage'); }
});

router.put('/commit', (req, res) => {
  const dir = dirOf(req);
  let r;
  try { r = gatService.commit(dir, req.body || {}); } catch (err) { return storageFail(res, err, 'commit'); }
  if (!r.ok) return fail(res, r);
  req.app.locals.store.addAudit({
    action: 'gat_analyzed', target: r.state.doc.originalName, indicator: 'تحليل القدرات والتحصيلي',
    details: gatService.DOC_AR + (r.replaced ? ' — استُبدل الملف السابق' : ''),
  });
  res.json({ success: true, replaced: r.replaced, removed: r.removed, state: r.state });
});

router.post('/exports', (req, res) => {
  let r;
  try { r = gatService.recordExport(dirOf(req), req.body || {}); } catch (err) { return storageFail(res, err, 'export-log'); }
  if (!r.ok) return fail(res, r);
  req.app.locals.store.addAudit({ action: 'gat_report_exported', target: r.entry.filename, indicator: 'تحليل القدرات والتحصيلي', details: r.entry.kind === 'pdf' ? 'PDF' : 'Word' });
  res.json({ success: true, entry: r.entry, exportsHistory: r.exportsHistory });
});

router.delete('/doc', (req, res) => {
  let r;
  try { r = gatService.removeDoc(dirOf(req)); } catch (err) { return storageFail(res, err, 'remove'); }
  if (!r.ok) return fail(res, r);
  req.app.locals.store.addAudit({ action: 'gat_doc_deleted', target: r.removed, indicator: 'تحليل القدرات والتحصيلي', details: gatService.DOC_AR });
  res.json({ success: true, state: r.state });
});

module.exports = router;

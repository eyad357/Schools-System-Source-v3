'use strict';

/**
 * /api/nafs — «تحليل نافس» (قسم مستقل: صفحته وحالته ومساره منفصلة عن «التحليل وخطة التحسين»).
 *
 *   GET    /                    الحالة المحفوظة + سلامة الملفين (هل تغيّرا عمّا حُلِّل؟)
 *   POST   /stage/:slot         رفع مرحلي لـ PDF (card | ref) بعد التحقق من أنه PDF — لا يغيّر شيئًا معتمدًا
 *   PUT    /commit              اعتماد تحليل ملف (جديد/إعادة تحليل) — يرفض 409 إن تغيّرت النسخة
 *   PATCH  /state               مراجعات/مستهدفات مقترحة/متابعة/أولوية يحددها الفريق
 *   POST   /exports             تسجيل ملف مُصدَّر في السجل
 *   DELETE /doc/:slot           إزالة أحد الملفين وبياناته
 * قراءة PDF نفسه (النص والتحقق) تتم في المتصفح عبر pdf.js المضمّن؛ عرض الملف عبر /api/sections/nafs/file/:name والعارض الداخلي.
 */

const express = require('express');
const path = require('path');
const router = express.Router();
const nafsService = require('../services/nafsService');
const sectionFilesService = require('../services/sectionFilesService');
const paths = require('../../electron/utils/paths');
const log = require('../../electron/utils/logger');

const MAX_BYTES = 60 * 1024 * 1024;
const rawBody = express.raw({ type: '*/*', limit: MAX_BYTES });
const dirOf = (req) => paths.getNafsDir(req.app.locals.evidenceRoot);
const decodeName = (h, fb) => { if (!h) return fb; try { return decodeURIComponent(h); } catch { return fb; } };
const MSG = {
  STALE: 'تغيّر التحليل المحفوظ منذ فتحت الصفحة. أعد تحميل الصفحة ثم أعد المحاولة.',
  BAD_SLOT: 'نوع الملف غير معروف.', NOT_PDF: 'الملف ليس PDF سليمًا.', NO_CARD: 'لا توجد بيانات بطاقة صالحة.', NO_REF: 'لا توجد بيانات تقرير مرجعي صالحة.',
  STAGED_GONE: 'انتهت صلاحية الملف المرفوع مؤقتًا. أعد رفعه.', CHANGED_DURING_ANALYSIS: 'تغيّر الملف أثناء التحليل. أعد المحاولة.', FILE_MISSING: 'الملف غير موجود في مجلد «تحليل نافس».',
  NO_STATE: 'لا يوجد تحليل محفوظ.', BAD_PATCH: 'تعديل غير صالح.', BAD_VALUE: 'قيمة غير صالحة.', NO_DOC: 'الملف غير موجود.',
};
function fail(res, r) { res.status(r.status || 400).json({ error: MSG[r.reason] || 'تعذر تنفيذ الطلب.', reason: r.reason, revision: r.revision }); }
function storageFail(res, err, what) {
  log.error(`[nafs] ${what} failed:`, err);
  const code = err && err.code;
  const msg = code === 'ENOSPC' ? 'لا توجد مساحة تخزين كافية. لم يتغير التحليل السابق.' : (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') ? 'تعذر الكتابة في مجلد «تحليل نافس» لأنه مستخدم من برنامج آخر. أغلق أي نافذة تعرضه ثم أعد المحاولة. لم يتغير التحليل السابق.' : 'تعذر الحفظ. لم يتغير التحليل السابق.';
  res.status(500).json({ error: msg, reason: 'STORAGE_ERROR', detail: code || null });
}

router.get('/', (req, res) => {
  try { res.json(nafsService.describe(dirOf(req))); } catch (err) { storageFail(res, err, 'read'); }
});

router.post('/stage/:slot', rawBody, async (req, res) => {
  const slot = req.params.slot;
  if (!nafsService.SLOTS.includes(slot)) return fail(res, { reason: 'BAD_SLOT' });
  const dir = dirOf(req);
  const body = req.body || Buffer.alloc(0);
  const filename = path.basename(decodeName(req.headers['x-filename'], `${slot}.pdf`));
  if (!/\.pdf$/i.test(filename)) return res.status(415).json({ error: 'الملف يجب أن يكون بصيغة PDF.', reason: 'NOT_PDF' });
  if (!nafsService.isPdfBuffer(body)) return res.status(415).json({ error: 'الملف ليس PDF سليمًا أو تالف.', reason: 'NOT_PDF' });
  try {
    await sectionFilesService.ensureFolder(dir);
    res.json(Object.assign({ success: true, originalName: filename }, nafsService.stageUpload(dir, slot, body)));
  } catch (err) { storageFail(res, err, 'stage'); }
});

router.put('/commit', (req, res) => {
  const dir = dirOf(req);
  let r;
  try { r = nafsService.commit(dir, req.body || {}); } catch (err) { return storageFail(res, err, 'commit'); }
  if (!r.ok) return fail(res, r);
  const slot = req.body.slot;
  req.app.locals.store.addAudit({
    action: 'nafs_analyzed', target: r.state.docs[slot].originalName, indicator: 'تحليل نافس',
    details: nafsService.SLOT_AR[slot] + (r.replaced ? ' — استُبدل الملف السابق' : ''),
  });
  res.json({ success: true, replaced: r.replaced, removed: r.removed, state: r.state });
});

router.patch('/state', (req, res) => {
  let r;
  try { r = nafsService.patch(dirOf(req), req.body || {}); } catch (err) { return storageFail(res, err, 'patch'); }
  if (!r.ok) return fail(res, r);
  res.json({ success: true, revision: r.state.revision, state: r.state });
});

router.post('/exports', (req, res) => {
  let r;
  try { r = nafsService.recordExport(dirOf(req), req.body || {}); } catch (err) { return storageFail(res, err, 'export-log'); }
  if (!r.ok) return fail(res, r);
  req.app.locals.store.addAudit({ action: 'nafs_report_exported', target: r.entry.filename, indicator: 'تحليل نافس', details: r.entry.kind === 'pdf' ? 'PDF' : 'Word' });
  res.json({ success: true, entry: r.entry, exportsHistory: r.exportsHistory });
});

router.delete('/doc/:slot', (req, res) => {
  const slot = req.params.slot;
  if (!nafsService.SLOTS.includes(slot)) return fail(res, { reason: 'BAD_SLOT' });
  let r;
  try { r = nafsService.removeDoc(dirOf(req), slot); } catch (err) { return storageFail(res, err, 'remove'); }
  if (!r.ok) return fail(res, r);
  req.app.locals.store.addAudit({ action: 'nafs_doc_deleted', target: r.removed, indicator: 'تحليل نافس', details: nafsService.SLOT_AR[slot] });
  res.json({ success: true, state: r.state });
});

module.exports = router;

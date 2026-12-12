'use strict';

/**
 * /api/evaluation — «التحليل والتقييم».
 *
 *   GET    /                  saved analysis (or { exists:false })
 *   POST   /report            raw PDF body (x-filename header) → stored in the report folder
 *   PUT    /                  { report, analysis, crops } → commit analysis (replaces the previous report)
 *   PATCH  /corrections       user-confirmed values for items the reader flagged
 *   GET    /crop/:name        exact pixels of the Authority's wording (JPEG)
 *   DELETE /                  remove the report + its extracted data
 *
 * The PDF itself is viewed through the existing /api/sections/evaluation-report/file/:name
 * route and the unchanged in-app Viewer. Reading the PDF (pixel analysis) happens in the
 * renderer, so no external service and no native dependency is involved.
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const evaluationService = require('../services/evaluationService');
const sectionFilesService = require('../services/sectionFilesService');
const paths = require('../../electron/utils/paths');
const FileSupportPolicy = require('../../app/js/file-support-policy.js');
const log = require('../../electron/utils/logger');

const MAX_REPORT_BYTES = 60 * 1024 * 1024;
const rawBody = express.raw({ type: '*/*', limit: MAX_REPORT_BYTES });

function dirOf(req) { return paths.getEvaluationDir(req.app.locals.evidenceRoot); }
function decodeFilename(h, fallback) { if (!h) return fallback; try { return decodeURIComponent(h); } catch { return fallback; } }

router.get('/', (req, res) => {
  const dir = dirOf(req);
  const data = evaluationService.read(dir);
  const schoolType = req.app.locals.store.school.school_type;
  const schoolStage = req.app.locals.store.school.stage || null;
  if (!data) return res.json({ exists: false, currentSchoolType: schoolType, currentSchoolStage: schoolStage });
  const pdfPresent = fs.existsSync(path.join(dir, data.report.filename));
  res.json({ exists: true, pdfPresent, currentSchoolType: schoolType, currentSchoolStage: schoolStage, ...data });
});

router.post('/report', rawBody, async (req, res) => {
  const dir = dirOf(req);
  const body = req.body || Buffer.alloc(0);
  const filename = path.basename(decodeFilename(req.headers['x-filename'], `report-${Date.now()}.pdf`));
  if (!/\.pdf$/i.test(filename)) return res.status(415).json({ error: 'الملف يجب أن يكون بصيغة PDF.', reason: 'NOT_PDF' });
  if (!evaluationService.isPdfBuffer(body)) return res.status(415).json({ error: 'الملف ليس PDF سليمًا أو تالف.', reason: 'NOT_PDF' });
  const verdict = FileSupportPolicy.validateFilename ? FileSupportPolicy.validateFilename(filename) : { ok: true };
  if (!verdict.ok) return res.status(400).json({ error: 'اسم الملف غير صالح.', reason: verdict.reason });
  try {
    await sectionFilesService.ensureFolder(dir);
    const result = sectionFilesService.writeFile(dir, filename, body);
    res.json({ success: true, filename: result.filename, originalFilename: filename, size: result.size, sha256: result.sha256 });
  } catch (err) {
    log.error('[evaluation] report upload failed:', err);
    const code = err && err.code;
    const msg = code === 'ENOSPC' ? 'لا توجد مساحة تخزين كافية.' : (code === 'EACCES' || code === 'EPERM') ? 'تم رفض الإذن للكتابة في مجلد التقرير.' : 'تعذر حفظ ملف التقرير.';
    res.status(500).json({ error: msg, reason: 'STORAGE_ERROR' });
  }
});

/**
 * A report PDF that was uploaded for an analysis that then failed to save must not stay behind:
 * it would show up as a stray file next to the real report. The PDF of the CURRENT saved
 * analysis is never touched.
 */
function discardOrphanUpload(dir, filename) {
  try {
    if (typeof filename !== 'string' || !filename) return;
    const name = path.basename(filename);
    const cur = evaluationService.read(dir);
    if (cur && cur.report.filename === name) return;
    const p = path.join(dir, name);
    if (/\.pdf$/i.test(name) && fs.existsSync(p) && fs.lstatSync(p).isFile()) fs.unlinkSync(p);
  } catch (e) { log.warn('[evaluation] could not discard orphan upload:', e.message); }
}

router.put('/', (req, res) => {
  const { store } = req.app.locals;
  const dir = dirOf(req);
  const { report, analysis, crops } = req.body || {};
  let result;
  try {
    result = evaluationService.save(dir, { report, analysis, crops, schoolType: store.school.school_type, schoolStage: store.school.stage });
  } catch (err) {
    log.error('[evaluation] save failed:', err);
    discardOrphanUpload(dir, report && report.filename);
    const code = err && err.code;
    const busy = evaluationService.BUSY_CODES.has(code);
    const error = code === 'ENOSPC' ? 'لا توجد مساحة تخزين كافية لحفظ نتيجة التحليل. لم يتغير التحليل السابق.'
      : busy ? 'تعذر حفظ نتيجة التحليل لأن مجلد التقرير مستخدم من برنامج آخر. أغلق أي نافذة تعرضه ثم أعد المحاولة. لم يتغير التحليل السابق.'
      : 'تعذر حفظ نتيجة التحليل. لم يتغير التحليل السابق.';
    return res.status(500).json({ error, reason: 'STORAGE_ERROR', detail: code || null });
  }
  if (!result.ok) {
    discardOrphanUpload(dir, report && report.filename);
    return res.status(400).json({ error: 'بيانات التحليل غير صالحة.', reason: result.reason });
  }
  store.addAudit({
    action: 'evaluation_report_analyzed', target: result.saved.report.originalName, indicator: 'التحليل وخطة التحسين',
    details: `${analysis.indicators.length} مؤشرًا` + (result.removed.length ? ' — استُبدل التقرير السابق' : ''),
  });
  res.json({ success: true, replaced: result.removed.length > 0, savedAt: result.saved.savedAt, schoolType: result.saved.schoolTypeAtAnalysis, schoolStage: result.saved.schoolStageAtAnalysis });
});

router.patch('/corrections', (req, res) => {
  const dir = dirOf(req);
  const r = evaluationService.saveCorrections(dir, req.body || {});
  if (!r.ok) return res.status(r.reason === 'NO_ANALYSIS' ? 404 : 400).json({ error: 'تعذر حفظ التصحيحات.', reason: r.reason });
  req.app.locals.store.addAudit({ action: 'evaluation_corrections_saved', indicator: 'التحليل وخطة التحسين', details: 'تأكيد/تصحيح قيم من التقرير' });
  res.json({ success: true, corrections: r.corrections });
});

router.get('/crop/:name', (req, res) => {
  const p = evaluationService.cropPath(dirOf(req), req.params.name);
  if (!p) return res.status(404).json({ error: 'غير موجود' });
  res.setHeader('Content-Type', 'image/jpeg');
  res.sendFile(p);
});

router.delete('/', (req, res) => {
  const { store } = req.app.locals;
  try {
    const r = evaluationService.remove(dirOf(req));
    store.addAudit({ action: 'evaluation_report_deleted', target: r.removed.join('، ') || null, indicator: 'التحليل وخطة التحسين', details: 'حُذف التقرير وبياناته المستخرجة' });
    res.json({ success: true });
  } catch (err) {
    log.error('[evaluation] delete failed:', err);
    res.status(500).json({ error: 'تعذر حذف التقرير.' });
  }
});

module.exports = router;

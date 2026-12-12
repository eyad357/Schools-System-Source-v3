'use strict';

/**
 * EvaluationService — persistence for «التحليل والتقييم».
 *
 * Layout (all inside the evidence root, so the existing backup covers it):
 *
 *   <evidenceRoot>/تقرير التقويم المدرسي/
 *       <original-name>.pdf          ← the Authority report (served + viewed
 *                                      through the existing section file
 *                                      route and in-app Viewer)
 *       analysis/                    ← sub-folder: never listed as a "file"
 *           analysis.json            ← extracted data + report meta + user corrections
 *           crops/*.jpg              ← exact pixels of the Authority's wording
 *
 * Nothing here touches evidenceService.CODES / MANIFEST, progress, stats or
 * any indicator/evidence folder: the report is an assessment LAYER that is
 * joined to the indicator system by code in the renderer, never stored inside
 * it. Re-uploading a report therefore cannot affect indicators or evidence.
 */

const fs = require('fs');
const path = require('path');
const log = require('../../electron/utils/logger');

const ANALYSIS_DIRNAME = 'analysis';
const ANALYSIS_FILE = 'analysis.json';
const CROPS_DIRNAME = 'crops';
const CROP_NAME_RE = /^[A-Za-z0-9_-]{1,64}\.jpg$/;
const MAX_CROPS = 400;
const MAX_CROP_BYTES = 400 * 1024;
const SCHEMA_VERSION = 1;

const CROPS_FOLDER_RE = /^crops(-[A-Za-z0-9]{1,24})?$/;
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

const analysisDir = (dir) => path.join(dir, ANALYSIS_DIRNAME);
const analysisFile = (dir) => path.join(analysisDir(dir), ANALYSIS_FILE);

function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { /* best effort */ } }

/**
 * Runs a file-system step, retrying briefly when Windows reports the entry as busy
 * (a watcher / antivirus / viewer can hold a handle for a moment). Rethrows the last error.
 */
function withRetry(fn, tries = 5, waitMs = 60) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return fn(); } catch (err) {
      last = err;
      if (!err || !BUSY_CODES.has(err.code)) throw err;
      sleepSync(waitMs * (i + 1));
    }
  }
  throw last;
}

/** Best-effort removal: never throws (a locked leftover is cleaned on the next save). */
function tryRemoveDir(p) {
  try { withRetry(() => fs.rmSync(p, { recursive: true, force: true }), 3, 40); return true; } catch (e) { log.warn('[evaluation] could not remove', p, e.code || e.message); return false; }
}

// analysis.json decides which crops folder is live; read it only when the file changed.
let _ptr = { key: null, folder: CROPS_DIRNAME };
function currentCropsFolder(dir) {
  try {
    const st = fs.statSync(analysisFile(dir));
    const key = `${dir}|${st.mtimeMs}|${st.size}`;
    if (_ptr.key === key) return _ptr.folder;
    const data = JSON.parse(fs.readFileSync(analysisFile(dir), 'utf8'));
    const f = data && typeof data.cropsFolder === 'string' && CROPS_FOLDER_RE.test(data.cropsFolder) ? data.cropsFolder : CROPS_DIRNAME;
    _ptr = { key, folder: f };
    return f;
  } catch (_) { return CROPS_DIRNAME; }
}

function isPdfBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length > 8 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
}

/** Reads the saved analysis; returns null if there is none or it is unreadable. */
function read(dir) {
  try {
    const f = analysisFile(dir);
    if (!fs.existsSync(f)) return null;
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!data || typeof data !== 'object' || !data.analysis || !data.report) return null;
    return data;
  } catch (err) {
    log.error('[evaluation] could not read analysis.json:', err.message);
    return null;
  }
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content);
  try {
    withRetry(() => fs.renameSync(tmp, file));
  } catch (err) {
    // Windows can refuse to replace a file another process has open: write in place instead (content is already validated).
    try { fs.writeFileSync(file, content); } catch (_) { try { fs.unlinkSync(tmp); } catch (__) { /* ignore */ } throw err; }
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}

function validateAnalysis(a) {
  if (!a || typeof a !== 'object') return 'ANALYSIS_MISSING';
  if (!Array.isArray(a.indicators) || a.indicators.length === 0 || a.indicators.length > 300) return 'NO_INDICATORS';
  if (!Array.isArray(a.domains) || !Array.isArray(a.standards)) return 'BAD_SHAPE';
  if (!a.overall || typeof a.overall !== 'object') return 'NO_OVERALL';
  return null;
}

function decodeJpegDataUrl(s) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(s || '');
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (!buf.length || buf.length > MAX_CROP_BYTES) return null;
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null; // JPEG SOI
  return buf;
}

/** PDFs currently in the report folder (top level only). */
function listPdfs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.pdf$/i.test(e.name))
    .map((e) => e.name);
}

/**
 * Commits an analysis. Order matters for safety: new crops + analysis.json are
 * written FIRST; only after that are the previous report's PDF and stale crops
 * removed — so a failure part-way can never leave the school with no report.
 */
function save(dir, { report, analysis, crops, schoolType, schoolStage }) {
  const bad = validateAnalysis(analysis);
  if (bad) return { ok: false, reason: bad };
  if (!report || typeof report.filename !== 'string' || !report.filename) return { ok: false, reason: 'NO_REPORT_FILE' };
  const reportName = path.basename(report.filename);
  if (!fs.existsSync(path.join(dir, reportName))) return { ok: false, reason: 'REPORT_FILE_NOT_FOUND' };

  const entries = Object.entries(crops && typeof crops === 'object' ? crops : {});
  if (entries.length > MAX_CROPS) return { ok: false, reason: 'TOO_MANY_CROPS' };
  const decoded = [];
  for (const [name, url] of entries) {
    if (!CROP_NAME_RE.test(name)) return { ok: false, reason: 'BAD_CROP_NAME' };
    const buf = decodeJpegDataUrl(url);
    if (!buf) return { ok: false, reason: 'BAD_CROP_DATA' };
    decoded.push([name, buf]);
  }

  // 1. write the new crops into their OWN fresh folder. The live folder is never renamed/deleted
  //    before the commit: on Windows a watcher or viewer can hold handles inside it (EPERM/EBUSY),
  //    and removing it first would also leave the previous analysis without its images on failure.
  const cropsFolder = `${CROPS_DIRNAME}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const newCrops = path.join(analysisDir(dir), cropsFolder);
  let committed;
  try {
    fs.mkdirSync(newCrops, { recursive: true });
    for (const [name, buf] of decoded) fs.writeFileSync(path.join(newCrops, name), buf);

    // 2. analysis.json (atomic) points at the new folder. A new report starts with no manual corrections.
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      schoolTypeAtAnalysis: schoolType || null,
      schoolStageAtAnalysis: schoolStage ? String(schoolStage).slice(0, 40) : null,   // لكشف رفع تقرير مرحلة أخرى (يبقى غائبًا في التحاليل القديمة)
      cropsFolder,
      report: {
        filename: reportName,
        originalName: String(report.originalName || reportName),
        size: Number(report.size) || 0,
        sha256: String(report.sha256 || ''),
        pageCount: Number(report.pageCount) || 0,
        pdfTitle: String(report.pdfTitle || ''),
        pdfCreationDate: report.pdfCreationDate ? String(report.pdfCreationDate) : null,
        uploadedAt: new Date().toISOString(),
      },
      analysis,
      corrections: { overall: null, domains: {}, standards: {}, indicators: {} },
    };
    atomicWrite(analysisFile(dir), JSON.stringify(payload));
    _ptr = { key: null, folder: CROPS_DIRNAME };
    committed = payload;
  } catch (err) {
    tryRemoveDir(newCrops); // the previous analysis + its crops are untouched
    throw err;
  }

  // cleanup of every other crops folder (previous + legacy + leftovers) — best effort, never fails the save
  try {
    for (const e of fs.readdirSync(analysisDir(dir), { withFileTypes: true })) {
      if (e.isDirectory() && CROPS_FOLDER_RE.test(e.name) && e.name !== cropsFolder) tryRemoveDir(path.join(analysisDir(dir), e.name));
    }
  } catch (_) { /* ignore */ }

  // 3. only now drop the previous report PDF(s)
  const removed = [];
  for (const f of listPdfs(dir)) {
    if (f === reportName) continue;
    try { fs.unlinkSync(path.join(dir, f)); removed.push(f); } catch (e) { log.warn('[evaluation] could not remove old report', f, e.message); }
  }
  return { ok: true, removed, saved: committed };
}

function num01(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100; }

/** Replaces the user-confirmed corrections (values the reader flagged for review). */
function saveCorrections(dir, c) {
  const cur = read(dir);
  if (!cur) return { ok: false, reason: 'NO_ANALYSIS' };
  const next = { overall: null, domains: {}, standards: {}, indicators: {} };
  if (c && c.overall != null) { if (!num01(c.overall)) return { ok: false, reason: 'BAD_VALUE' }; next.overall = c.overall; }
  for (const group of ['domains', 'standards', 'indicators']) {
    const src = (c && c[group]) || {};
    if (typeof src !== 'object') return { ok: false, reason: 'BAD_SHAPE' };
    for (const [k, v] of Object.entries(src)) {
      if (!/^[0-9-]{1,12}$/.test(k) || !num01(v)) return { ok: false, reason: 'BAD_VALUE' };
      next[group][k] = v;
    }
  }
  cur.corrections = next;
  cur.correctionsSavedAt = new Date().toISOString();
  atomicWrite(analysisFile(dir), JSON.stringify(cur));
  return { ok: true, corrections: next };
}

function cropPath(dir, name) {
  if (!CROP_NAME_RE.test(name)) return null;
  const p = path.join(analysisDir(dir), currentCropsFolder(dir), name);
  return fs.existsSync(p) ? p : null;
}

/** Removes the report PDF(s) and all extracted data. Indicators/evidence are never touched. */
function remove(dir) {
  withRetry(() => fs.rmSync(analysisDir(dir), { recursive: true, force: true }));
  const removed = [];
  for (const f of listPdfs(dir)) { fs.unlinkSync(path.join(dir, f)); removed.push(f); }
  return { removed };
}

module.exports = { read, save, BUSY_CODES, saveCorrections, cropPath, remove, isPdfBuffer, listPdfs, ANALYSIS_DIRNAME, SCHEMA_VERSION };

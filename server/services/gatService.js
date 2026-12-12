'use strict';

/**
 * GatService — حفظ «تحليل بطاقة القدرات والتحصيلي» (قسم مستقل تمامًا عن «تحليل نافس»).
 *
 *   <evidenceRoot>/تحليل القدرات والتحصيلي/
 *       <بطاقة القدرات والتحصيلي>.pdf   ← الملف الذي رفعه المستخدم
 *       analysis/                       ← مجلد فرعي لا يُعرض كملف
 *           state.json                  ← بيانات الملف + النتائج المستخرجة + سجل التصدير
 *           staging/                    ← رفع مرحلي: لا يتحول إلى ملف معتمد إلا عند اعتماد التحليل
 *
 * نفس نمط NafsService (حالة ذرية بنسخة revision، رفض 409 عند نسخة قديمة، فحص sha256 لعدم عرض تحليل لملف تغيّر)،
 * لكن بمجلد وحالة ومسار /api/gat منفصلة؛ لا يقرأ ولا يكتب أي شيء من نافس أو من بقية الأقسام.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const log = require('../../electron/utils/logger');

const ANALYSIS_DIRNAME = 'analysis';
const STATE_FILE = 'state.json';
const STAGING = 'staging';
const SCHEMA = 1;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const DOC_AR = 'بطاقة القدرات والتحصيلي';

const adir = (dir) => path.join(dir, ANALYSIS_DIRNAME);
const stateFile = (dir) => path.join(adir(dir), STATE_FILE);
const stagingDir = (dir) => path.join(adir(dir), STAGING);

function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { /* best effort */ } }
function withRetry(fn, tries = 5, waitMs = 60) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return fn(); } catch (err) { last = err; if (!err || !BUSY.has(err.code)) throw err; sleepSync(waitMs * (i + 1)); }
  }
  throw last;
}
function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content);
  try { withRetry(() => fs.renameSync(tmp, file)); } catch (err) {
    try { fs.writeFileSync(file, content); } catch (_) { try { fs.unlinkSync(tmp); } catch (__) { /* ignore */ } throw err; }
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const isPdfBuffer = (buf) => Buffer.isBuffer(buf) && buf.length > 8 && buf.subarray(0, 5).toString('latin1') === '%PDF-';

function emptyState() { return { schema: SCHEMA, revision: 0, savedAt: null, doc: null, extracted: null, exportsHistory: [] }; }

function read(dir) {
  try {
    const f = stateFile(dir);
    if (!fs.existsSync(f)) return null;
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!d || typeof d !== 'object' || d.schema !== SCHEMA) return null;
    return Object.assign(emptyState(), d);
  } catch (err) { log.error('[gat] could not read state.json:', err.message); return null; }
}

function write(dir, state) {
  state.savedAt = new Date().toISOString();
  const text = JSON.stringify(state);
  if (Buffer.byteLength(text) > MAX_STATE_BYTES) { const e = new Error('state too large'); e.code = 'E2BIG'; throw e; }
  atomicWrite(stateFile(dir), text);
  return state;
}

/** وصف الحالة للواجهة + تحقق من أن الملف ما زال كما حُلِّل (sha256). */
function describe(dir) {
  const st = read(dir);
  const out = { exists: !!st, state: st, file: { present: false, changed: false, missing: false } };
  const d = st && st.doc;
  if (!d) return out;
  const p = path.join(dir, d.filename);
  if (!fs.existsSync(p)) { out.file = { present: false, missing: true, changed: false, filename: d.filename }; return out; }
  let cur = null; try { cur = sha256File(p); } catch (_) { /* ignore */ }
  out.file = { present: true, missing: false, changed: !!cur && cur !== d.sha256, currentSha256: cur, filename: d.filename };
  return out;
}

function ensureStaging(dir) { fs.mkdirSync(stagingDir(dir), { recursive: true }); }
function cleanStaging(dir) {
  try {
    for (const f of fs.readdirSync(stagingDir(dir))) {
      const p = path.join(stagingDir(dir), f);
      try { const st = fs.statSync(p); if (Date.now() - st.mtimeMs > 10 * 60 * 1000) fs.unlinkSync(p); } catch (_) { /* ignore */ }
    }
  } catch (_) { /* ignore */ }
}

function stageUpload(dir, buf) {
  ensureStaging(dir);
  cleanStaging(dir);
  const name = `gat-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.pdf`;
  fs.writeFileSync(path.join(stagingDir(dir), name), buf);
  return { staged: name, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

const STAGED_RE = /^gat-\d{10,16}-[0-9a-f]{8}\.pdf$/;

function uniqueName(dir, wanted) {
  const ext = path.extname(wanted), base = wanted.slice(0, wanted.length - ext.length);
  let name = wanted, n = 1;
  while (fs.existsSync(path.join(dir, name))) { n++; name = `${base} (${n})${ext}`; }
  return name;
}

function validExtracted(e) {
  if (!e || typeof e !== 'object' || !e.ok) return 'NO_CARD';
  if (!Array.isArray(e.tests) || !e.tests.length || !Array.isArray(e.register)) return 'BAD_CARD';
  return null;
}

/**
 * اعتماد تحليل الملف: staged = ملف مرحلي جديد، أو null لإعادة تحليل الملف الموجود فعلًا (يتطلب sha256 مطابقًا لما على القرص).
 * لا يُمسّ شيء إن فشل أي تحقق؛ والملف القديم يُحذف فقط بعد نجاح كتابة الحالة.
 */
function commit(dir, body) {
  const { staged, originalName, extracted, baseRevision, sha256 } = body || {};
  const bad = validExtracted(extracted);
  if (bad) return { ok: false, status: 400, reason: bad };
  const cur = read(dir) || emptyState();
  if ((baseRevision == null ? 0 : baseRevision) !== cur.revision) return { ok: false, status: 409, reason: 'STALE', revision: cur.revision };
  const old = cur.doc || null;
  let finalName, size, sha, newlyWritten = false;
  if (staged) {
    if (!STAGED_RE.test(staged)) return { ok: false, status: 400, reason: 'BAD_STAGED' };
    const sp = path.join(stagingDir(dir), staged);
    if (!fs.existsSync(sp)) return { ok: false, status: 410, reason: 'STAGED_GONE' };
    const buf = fs.readFileSync(sp);
    if (!isPdfBuffer(buf)) return { ok: false, status: 415, reason: 'NOT_PDF' };
    sha = crypto.createHash('sha256').update(buf).digest('hex'); size = buf.length;
    if (sha256 && sha256 !== sha) return { ok: false, status: 409, reason: 'CHANGED_DURING_ANALYSIS' };
    const wanted = path.basename(String(originalName || `${DOC_AR}.pdf`)).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_');
    // نفس اسم الملف الحالي: يُستبدل في مكانه (بلا نسخة «(2)»)
    if (old && old.filename.toLowerCase() === wanted.toLowerCase()) finalName = old.filename; else finalName = uniqueName(dir, /\.pdf$/i.test(wanted) ? wanted : wanted + '.pdf');
    atomicWrite(path.join(dir, finalName), buf);
    newlyWritten = true;
    try { fs.unlinkSync(sp); } catch (_) { /* ignore */ }
  } else {
    if (!old) return { ok: false, status: 400, reason: 'NO_EXISTING_DOC' };
    const p = path.join(dir, old.filename);
    if (!fs.existsSync(p)) return { ok: false, status: 404, reason: 'FILE_MISSING' };
    sha = sha256File(p); size = fs.statSync(p).size;
    if (!sha256 || sha256 !== sha) return { ok: false, status: 409, reason: 'CHANGED_DURING_ANALYSIS' };
    finalName = old.filename;
  }
  const now = new Date().toISOString();
  const next = Object.assign({}, cur);
  next.doc = { filename: finalName, originalName: String(originalName || (old && old.originalName) || finalName), size, sha256: sha, pages: Number(body.pages) || null, uploadedAt: staged ? now : (old ? old.uploadedAt : now), analyzedAt: now };
  next.extracted = extracted;
  next.revision = cur.revision + 1;
  try { write(dir, next); } catch (err) {
    if (newlyWritten && (!old || old.filename !== finalName)) { try { fs.unlinkSync(path.join(dir, finalName)); } catch (_) { /* ignore */ } }
    throw err;
  }
  const removed = [];
  if (staged && old && old.filename !== finalName) { try { fs.unlinkSync(path.join(dir, old.filename)); removed.push(old.filename); } catch (e) { log.warn('[gat] could not remove previous file', old.filename, e.message); } }
  return { ok: true, state: next, removed, replaced: !!old };
}

function recordExport(dir, entry) {
  const cur = read(dir);
  if (!cur) return { ok: false, status: 404, reason: 'NO_STATE' };
  const e = { kind: entry.kind === 'pdf' ? 'pdf' : 'docx', filename: String(entry.filename || '').slice(0, 200), size: Number(entry.size) || 0, pages: Number(entry.pages) || null, revision: Number(entry.revision) || cur.revision, at: new Date().toISOString() };
  cur.exportsHistory = (cur.exportsHistory || []).concat([e]).slice(-50);
  write(dir, cur); // لا يرفع revision: التصدير لا يغيّر التحليل
  return { ok: true, entry: e, exportsHistory: cur.exportsHistory };
}

function removeDoc(dir) {
  const cur = read(dir);
  if (!cur || !cur.doc) return { ok: false, status: 404, reason: 'NO_DOC' };
  const d = cur.doc;
  const next = Object.assign({}, cur, { doc: null, extracted: null, revision: cur.revision + 1 });
  write(dir, next);
  try { fs.unlinkSync(path.join(dir, d.filename)); } catch (e) { log.warn('[gat] could not remove file', d.filename, e.message); }
  return { ok: true, state: next, removed: d.filename };
}

module.exports = { DOC_AR, read, describe, stageUpload, commit, recordExport, removeDoc, isPdfBuffer, emptyState, ANALYSIS_DIRNAME, BUSY };

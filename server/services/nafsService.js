'use strict';

/**
 * NafsService — حفظ «تحليل نافس».
 *
 *   <evidenceRoot>/تحليل نافس/
 *       <بطاقة نافس>.pdf         ← الملف الرسمي (A)
 *       <التقرير المرجعي>.pdf    ← الملف المرجعي (B)
 *       analysis/                ← مجلد فرعي لا يُعرض كملف
 *           state.json           ← الوثائق + البيانات المستخرجة + المراجعات + المستهدفات المقترحة + المتابعة + سجل التصدير
 *           staging/             ← رفع مرحلي: لا يتحول إلى ملف معتمد إلا عند اعتماد التحليل
 *
 * الحالة تُكتب ذريًا، وكل تعديل يرفع revision؛ والاعتماد/التعديل يرفضان (409) إن كان المستدعي يعمل على نسخة أقدم.
 * لا يمسّ هذا الملف أي مؤشر أو شاهد أو تقدم أو إحصاءات، ولا التحليل وخطة التحسين.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const log = require('../../electron/utils/logger');

const SLOTS = ['card', 'ref'];
const SLOT_AR = { card: 'بطاقة نافس الرسمية', ref: 'التقرير المرجعي' };
const ANALYSIS_DIRNAME = 'analysis';
const STATE_FILE = 'state.json';
const STAGING = 'staging';
const SCHEMA = 1;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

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

function emptyState() {
  return { schema: SCHEMA, revision: 0, savedAt: null, docs: {}, extracted: {}, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {}, exportsHistory: [] };
}

function read(dir) {
  try {
    const f = stateFile(dir);
    if (!fs.existsSync(f)) return null;
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!d || typeof d !== 'object' || d.schema !== SCHEMA) return null;
    return Object.assign(emptyState(), d);
  } catch (err) { log.error('[nafs] could not read state.json:', err.message); return null; }
}

function write(dir, state) {
  state.savedAt = new Date().toISOString();
  const text = JSON.stringify(state);
  if (Buffer.byteLength(text) > MAX_STATE_BYTES) { const e = new Error('state too large'); e.code = 'E2BIG'; throw e; }
  atomicWrite(stateFile(dir), text);
  return state;
}

/** وصف الحالة للواجهة: يضيف تحققًا من أن الملفين ما زالا كما حُلِّلا (sha256) — حتى لا يُعرض تحليل لملف تغيّر بصمت. */
function describe(dir) {
  const st = read(dir);
  const out = { exists: !!st, state: st, files: {} };
  SLOTS.forEach((slot) => {
    const d = st && st.docs[slot];
    if (!d) { out.files[slot] = { present: false, changed: false, missing: false }; return; }
    const p = path.join(dir, d.filename);
    if (!fs.existsSync(p)) { out.files[slot] = { present: false, missing: true, changed: false, filename: d.filename }; return; }
    let cur = null; try { cur = sha256File(p); } catch (_) { /* ignore */ }
    out.files[slot] = { present: true, missing: false, changed: !!cur && cur !== d.sha256, currentSha256: cur, filename: d.filename };
  });
  return out;
}

function ensureStaging(dir) { fs.mkdirSync(stagingDir(dir), { recursive: true }); }

function cleanStaging(dir, keepName) {
  try {
    for (const f of fs.readdirSync(stagingDir(dir))) {
      if (f === keepName) continue;
      const p = path.join(stagingDir(dir), f);
      try { const st = fs.statSync(p); if (Date.now() - st.mtimeMs > 10 * 60 * 1000 || keepName === '*') fs.unlinkSync(p); } catch (_) { /* ignore */ }
    }
  } catch (_) { /* ignore */ }
}

function stageUpload(dir, slot, buf) {
  ensureStaging(dir);
  cleanStaging(dir, null);
  const name = `${slot}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.pdf`;
  fs.writeFileSync(path.join(stagingDir(dir), name), buf);
  return { staged: name, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

const STAGED_RE = /^(card|ref)-\d{10,16}-[0-9a-f]{8}\.pdf$/;

function uniqueName(dir, wanted, reserved) {
  const ext = path.extname(wanted), base = wanted.slice(0, wanted.length - ext.length);
  let name = wanted, n = 1;
  while (fs.existsSync(path.join(dir, name)) || reserved.has(name.toLowerCase())) { n++; name = `${base} (${n})${ext}`; }
  return name;
}

function validExtracted(e) {
  if (!e || typeof e !== 'object') return 'NO_EXTRACTED';
  if (e.card != null && (typeof e.card !== 'object' || !e.card.ok || !Array.isArray(e.card.register))) return 'BAD_CARD';
  if (e.ref != null && (typeof e.ref !== 'object' || !e.ref.ok)) return 'BAD_REF';
  return null;
}

/**
 * اعتماد تحليل ملف: staged = ملف مرحلي جديد، أو null لإعادة تحليل الملف الموجود فعلًا (يتطلب sha256 مطابقًا لما على القرص).
 * لا يُمسّ شيء إن فشل أي تحقق. الملف القديم يُحذف فقط بعد نجاح كتابة الحالة.
 */
function commit(dir, body) {
  const { slot, staged, originalName, extracted, reviews, baseRevision, sha256 } = body || {};
  if (!SLOTS.includes(slot)) return { ok: false, status: 400, reason: 'BAD_SLOT' };
  const bad = validExtracted(extracted);
  if (bad) return { ok: false, status: 400, reason: bad };
  if (slot === 'card' && !(extracted.card && extracted.card.ok)) return { ok: false, status: 400, reason: 'NO_CARD' };
  if (slot === 'ref' && !(extracted.ref && extracted.ref.ok)) return { ok: false, status: 400, reason: 'NO_REF' };
  const cur = read(dir) || emptyState();
  if ((baseRevision == null ? 0 : baseRevision) !== cur.revision) return { ok: false, status: 409, reason: 'STALE', revision: cur.revision };
  const old = cur.docs[slot] || null;
  const other = cur.docs[slot === 'card' ? 'ref' : 'card'] || null;
  let finalName, size, sha, newlyWritten = false;
  if (staged) {
    if (!STAGED_RE.test(staged) || !staged.startsWith(slot + '-')) return { ok: false, status: 400, reason: 'BAD_STAGED' };
    const sp = path.join(stagingDir(dir), staged);
    if (!fs.existsSync(sp)) return { ok: false, status: 410, reason: 'STAGED_GONE' };
    const buf = fs.readFileSync(sp);
    if (!isPdfBuffer(buf)) return { ok: false, status: 415, reason: 'NOT_PDF' };
    sha = crypto.createHash('sha256').update(buf).digest('hex'); size = buf.length;
    if (sha256 && sha256 !== sha) return { ok: false, status: 409, reason: 'CHANGED_DURING_ANALYSIS' };
    const wanted = path.basename(String(originalName || `${SLOT_AR[slot]}.pdf`)).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_');
    const reserved = new Set(other ? [other.filename.toLowerCase()] : []);
    // نفس اسم ملف هذه الخانة: يُستبدل في مكانه (بلا نسخة «(2)»)
    if (old && old.filename.toLowerCase() === wanted.toLowerCase()) finalName = old.filename; else finalName = uniqueName(dir, /\.pdf$/i.test(wanted) ? wanted : wanted + '.pdf', reserved);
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
  next.docs = Object.assign({}, cur.docs, { [slot]: { filename: finalName, originalName: String(originalName || (old && old.originalName) || finalName), size, sha256: sha, pages: Number(body.pages) || null, uploadedAt: staged ? now : (old ? old.uploadedAt : now), analyzedAt: now } });
  next.extracted = Object.assign({}, cur.extracted, { [slot]: extracted[slot] });
  // المطابقة تُعاد حسابها في المتصفح من الملفين الحاليين ويُرسل ناتجها
  if (extracted.cross !== undefined) next.extracted.cross = extracted.cross;
  if (reviews && typeof reviews === 'object') next.reviews = reviews;
  next.revision = cur.revision + 1;
  try { write(dir, next); } catch (err) {
    if (newlyWritten && (!old || old.filename !== finalName)) { try { fs.unlinkSync(path.join(dir, finalName)); } catch (_) { /* ignore */ } }
    throw err;
  }
  const removed = [];
  if (staged && old && old.filename !== finalName) { try { fs.unlinkSync(path.join(dir, old.filename)); removed.push(old.filename); } catch (e) { log.warn('[nafs] could not remove previous file', old.filename, e.message); } }
  return { ok: true, state: next, removed, replaced: !!old };
}

const PATCH_KEYS = ['reviews', 'proposed', 'importance', 'followups', 'initiatives'];
function validPatchValue(k, v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const text = JSON.stringify(v);
  if (text.length > 1024 * 1024) return false;
  if (k === 'proposed') return Object.values(v).every((x) => x === null || (typeof x === 'number' && isFinite(x) && x >= 0 && x <= 100));
  if (k === 'importance') return Object.values(v).every((x) => ['high', 'medium', 'low'].includes(x));
  if (k === 'initiatives') return Object.values(v).every((x) => x && typeof x === 'object' && ['todo', 'doing', 'late', 'done'].includes(x.status || 'todo'));
  if (k === 'followups') return Object.values(v).every((arr) => Array.isArray(arr) && arr.length <= 200 && arr.every((f) => f && typeof f.value === 'number' && isFinite(f.value) && f.value >= 0 && f.value <= 100));
  if (k === 'reviews') return Object.values(v).every((x) => x && (x.action === 'confirm' || (x.action === 'correct' && typeof x.value === 'number' && isFinite(x.value))));
  return false;
}

function patch(dir, body) {
  const cur = read(dir);
  if (!cur) return { ok: false, status: 404, reason: 'NO_STATE' };
  if ((body && body.baseRevision) !== cur.revision) return { ok: false, status: 409, reason: 'STALE', revision: cur.revision };
  const p = (body && body.patch) || {};
  const keys = Object.keys(p);
  if (!keys.length || keys.some((k) => !PATCH_KEYS.includes(k))) return { ok: false, status: 400, reason: 'BAD_PATCH' };
  for (const k of keys) if (!validPatchValue(k, p[k])) return { ok: false, status: 400, reason: 'BAD_VALUE', key: k };
  const next = Object.assign({}, cur);
  keys.forEach((k) => { next[k] = p[k]; });
  next.revision = cur.revision + 1;
  write(dir, next);
  return { ok: true, state: next };
}

function recordExport(dir, entry) {
  const cur = read(dir);
  if (!cur) return { ok: false, status: 404, reason: 'NO_STATE' };
  const e = { kind: entry.kind === 'pdf' ? 'pdf' : 'docx', filename: String(entry.filename || '').slice(0, 200), size: Number(entry.size) || 0, pages: Number(entry.pages) || null, revision: Number(entry.revision) || cur.revision, at: new Date().toISOString() };
  cur.exportsHistory = (cur.exportsHistory || []).concat([e]).slice(-50);
  write(dir, cur); // لا يرفع revision: التصدير لا يغيّر التحليل
  return { ok: true, entry: e, exportsHistory: cur.exportsHistory };
}

function removeDoc(dir, slot) {
  const cur = read(dir);
  if (!cur || !cur.docs[slot]) return { ok: false, status: 404, reason: 'NO_DOC' };
  const d = cur.docs[slot];
  const next = Object.assign({}, cur);
  next.docs = Object.assign({}, cur.docs); delete next.docs[slot];
  next.extracted = Object.assign({}, cur.extracted); delete next.extracted[slot]; if (slot === 'card') { delete next.extracted.cross; next.reviews = {}; }
  if (slot === 'ref') delete next.extracted.cross;
  next.revision = cur.revision + 1;
  write(dir, next);
  try { fs.unlinkSync(path.join(dir, d.filename)); } catch (e) { log.warn('[nafs] could not remove file', d.filename, e.message); }
  return { ok: true, state: next, removed: d.filename };
}

module.exports = { SLOTS, SLOT_AR, read, describe, stageUpload, commit, patch, recordExport, removeDoc, isPdfBuffer, cleanStaging, emptyState, ANALYSIS_DIRNAME, BUSY };

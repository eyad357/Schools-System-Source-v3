'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const log = require('../../electron/utils/logger');
const evidenceIndex = require('./evidenceIndex'); // فهرس في الذاكرة لنتائج قراءة المجلدات (المرحلة 2) — نظام الملفات يبقى المصدر

const MANIFEST = require('../data/evidence-manifest.json'); // code -> { relPath, domainId, standardId, priv, text } — الحكومية/الأهلية (49/52)
const TREE = require('../data/evidence-tree.json');

// الطفولة المبكرة - رياض الأطفال: بنية مستقلة تمامًا (مجالات/معايير/مؤشرات
// خاصة بها من الدليل الإجرائي المرفق)، معزولة فعليًا تحت مجلد فرعي خاص بها
// (انظر relPath في ec-manifest.json) حتى لا تتداخل أبدًا مع مجلدات
// المؤشرات الحكومية/الأهلية الحالية رغم تشابه بعض الرموز الرقمية.
const EC_MANIFEST = require('../data/ec-manifest.json');
const EC_TREE = require('../data/ec-tree.json');

const CODES = Object.keys(MANIFEST); // الحكومية/الأهلية فقط — لا تغيير، للتوافق مع الاستدعاءات القديمة
const EC_CODES = Object.keys(EC_MANIFEST);

// التربية الخاصة: بنية مستقلة تمامًا بنفس أسلوب الطفولة المبكرة تمامًا — مجالات/
// معايير/مؤشرات خاصة بها من ملف معايير التقويم المدرسي لمدارس التربية الخاصة،
// معزولة تحت مجلد فرعي خاص بها (انظر relPath في se-manifest.json). مجموعة
// معايير واحدة لجميع مدارس التربية الخاصة (school_type = 'se').
const SE_MANIFEST = require('../data/se-manifest.json');
const SE_TREE = require('../data/se-tree.json');
const SE_CODES = Object.keys(SE_MANIFEST);
const CODE_IN_FOLDER_NAME = /\((\d+-\d+-\d+-\d+)\)/; // e.g. "مؤشر (1-2-1-1) تعزز المدرسة ..."

/** The manifest object that applies for a given school_type: 'ec' -> الطفولة المبكرة, 'se' -> التربية الخاصة, anything else (gov/private/undefined) -> the original 49/52 manifest, unchanged. */
function manifestFor(schoolType) {
  if (schoolType === 'ec') return EC_MANIFEST;
  if (schoolType === 'se') return SE_MANIFEST;
  return MANIFEST;
}

/** All indicator codes that exist for a given school_type's manifest (before applying the gov/priv filter — see applicableCodes). */
function codesFor(schoolType) {
  if (schoolType === 'ec') return EC_CODES;
  if (schoolType === 'se') return SE_CODES;
  return CODES;
}

// Single source of truth for "what kind of file is this" — see
// FILE-SUPPORT-ARCHITECTURE-REPORT.md. This used to be a locally
// hand-maintained CATEGORY_BY_EXT map that had drifted out of sync with
// the frontend's own copy; both now read the same table.
const FileSupportPolicy = require('../../app/js/file-support-policy.js');

function categoryForExt(ext) {
  return FileSupportPolicy.getCategory(ext);
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
  return `${val.toFixed(val >= 10 ? 0 : 1)} ${units[i]}`;
}

/**
 * All indicator codes applicable for a given school_type:
 *   - 'gov'  -> the 49 non-private government indicators (unchanged behavior).
 *   - 'ec'   -> all 52 الطفولة المبكرة - رياض الأطفال indicators (its own, separate manifest).
 *   - 'se'   -> all التربية الخاصة indicators (its own, separate manifest).
 *   - anything else (private/international/undefined) -> all 52 original indicators (unchanged behavior).
 */
function applicableCodes(schoolType) {
  if (schoolType === 'ec') return EC_CODES.slice();
  if (schoolType === 'se') return SE_CODES.slice();
  if (schoolType === 'gov') return CODES.filter((c) => !MANIFEST[c].priv);
  return CODES.slice();
}

function folderForCode(evidenceRoot, code, schoolType) {
  const entry = manifestFor(schoolType)[code];
  if (!entry) return null;
  return path.join(evidenceRoot, ...entry.relPath.split('/'));
}

/**
 * Given an absolute file path somewhere under the evidence root, walk up
 * the directory chain until a segment's folder name contains a known
 * indicator code in parentheses, e.g. "مؤشر (1-2-1-1) تعزز المدرسة ...".
 * This keeps file detection working even if a user creates subfolders
 * inside an indicator folder, or the watcher fires on a nested path.
 */
function codeFromPath(evidenceRoot, filePath) {
  let dir = path.dirname(path.resolve(filePath));
  const root = path.resolve(evidenceRoot);
  let guard = 0;
  while (dir.startsWith(root) && dir !== path.dirname(root) && guard < 20) {
    const base = path.basename(dir);
    const match = base.match(CODE_IN_FOLDER_NAME);
    // Same numeric code can exist in both the original manifest and the
    // الطفولة المبكرة manifest (they're independent indicator sets) — check
    // both; whichever one's own folder this actually is wins.
    if (match && MANIFEST[match[1]]) return match[1];
    if (match && EC_MANIFEST[match[1]]) return match[1];
    if (match && SE_MANIFEST[match[1]]) return match[1];
    if (dir === root) break;
    dir = path.dirname(dir);
    guard++;
  }
  return null;
}

/**
 * Create every indicator folder that doesn't already exist — for BOTH the
 * original (حكومية/أهلية) manifest and the الطفولة المبكرة manifest, always,
 * regardless of the school's currently-selected type. This matches the
 * existing behavior for the original 52 (all created up front, with only
 * `applicableCodes()` deciding what counts/displays for 'gov'); extending
 * it to include the new type means switching school_type later never loses
 * anything and never needs a migration step. Never deletes or touches
 * existing content.
 */
async function ensureAllFolders(evidenceRoot) {
  await fsp.mkdir(evidenceRoot, { recursive: true });
  for (const code of CODES) {
    const dir = folderForCode(evidenceRoot, code);
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (err) {
      log.warn(`Could not create indicator folder for ${code}:`, err.message);
    }
  }
  for (const code of EC_CODES) {
    const dir = folderForCode(evidenceRoot, code, 'ec');
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (err) {
      log.warn(`Could not create الطفولة المبكرة indicator folder for ${code}:`, err.message);
    }
  }
  for (const code of SE_CODES) {
    const dir = folderForCode(evidenceRoot, code, 'se');
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (err) {
      log.warn(`Could not create التربية الخاصة indicator folder for ${code}:`, err.message);
    }
  }
}

/** Copy the bundled template (if any files ship with the installer) without overwriting existing files. */
async function seedFromTemplate(templateRoot, evidenceRoot) {
  if (!fs.existsSync(templateRoot)) return;
  await copyMerge(templateRoot, evidenceRoot);
}

async function copyMerge(src, dest) {
  await fsp.mkdir(dest, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyMerge(s, d);
    } else if (!fs.existsSync(d)) {
      await fsp.copyFile(s, d);
    }
  }
}

async function folderExists(dir) {
  try {
    const st = await fsp.stat(dir);
    return st.isDirectory();
  } catch {
    return false;
  }
}

const MAX_SUBDIR_DEPTH = 10;       // أقصى عمق مجلدات فرعية داخل المؤشر
const MAX_SCAN_ENTRIES = 30000;    // حماية من مجلد ضخم جدًا

/** القراءة المباشرة لمجلد مؤشر من نظام الملفات (المصدر الفعلي), بما فيه المجلدات الفرعية.
 *  files: كل الملفات (name = المسار النسبي بصيغة posix، وهو اسمها السابق للملفات في المستوى الأول)، dirs: المجلدات الفرعية. */
async function scanFolder(dir) {
  const exists = await folderExists(dir);
  if (!exists) return { value: { folderExists: false, files: [], dirs: [] }, cacheable: true };

  const files = [];
  const dirs = [];
  let cacheable = true;
  let budget = MAX_SCAN_ENTRIES;

  async function walk(abs, rel, depth) {
    let entries;
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (err) { if (depth === 0) throw err; cacheable = false; log.warn(`Skipping unreadable folder ${abs}:`, err.message); return; }
    for (const entry of entries) {
      if (budget-- <= 0) { cacheable = false; return; }
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        if (depth >= MAX_SUBDIR_DEPTH) continue;
        const d = { rel: relPath, name: entry.name, parent: rel, files: 0, modified: null };
        dirs.push(d);
        await walk(full, relPath, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const st = await fsp.stat(full);
        const ext = path.extname(entry.name);
        files.push({
          name: relPath,
          base: entry.name,
          dir: rel,
          ext,
          category: categoryForExt(ext),
          size: formatSize(st.size),
          bytes: st.size,
          modified: st.mtime.toISOString(),
          created: st.birthtime.toISOString(),
          path: full,
        });
      } catch (err) {
        cacheable = false;
        log.warn(`Skipping unreadable file ${full}:`, err.message);
      }
    }
  }
  await walk(dir, '', 0);

  // إجمالي ملفات كل مجلد (بكل مستوياته) وآخر تعديل فيه
  const byRel = new Map(dirs.map((d) => [d.rel, d]));
  for (const f of files) {
    let p = f.dir;
    while (p) {
      const d = byRel.get(p); if (!d) break;
      d.files++;
      if (!d.modified || f.modified > d.modified) d.modified = f.modified;
      p = d.parent;
    }
  }
  for (const d of dirs) if (!d.modified) d.modified = new Date(0).toISOString();
  files.sort((a, b) => new Date(b.modified) - new Date(a.modified));
  dirs.sort((a, b) => a.rel.localeCompare(b.rel, 'ar'));
  return { value: { folderExists: true, files, dirs }, cacheable };
}

/** قائمة ملفات مؤشر — عبر الفهرس (يقرأ نظام الملفات فقط عند غياب/إبطال المدخل). النتيجة والسلوك كما كانا. */
async function listFiles(evidenceRoot, code, schoolType) {
  const dir = folderForCode(evidenceRoot, code, schoolType);
  if (!dir) return { folderExists: false, files: [], dirs: [] };
  return evidenceIndex.getListing(dir, () => scanFolder(dir));
}

/** نفس listFiles لكن بقراءة مباشرة دائمًا (للتحقق من الفهرس ومقارنته بمصدر الحقيقة). */
async function listFilesDirect(evidenceRoot, code, schoolType) {
  const dir = folderForCode(evidenceRoot, code, schoolType);
  if (!dir) return { folderExists: false, files: [], dirs: [] };
  return (await scanFolder(dir)).value;
}

/** مسار نسبي آمن داخل مجلد المؤشر ('a/b/c.pdf'): يرفض .. و . والفراغ والمسارات المطلقة والرموز غير المسموحة. null إن لم يصلح. */
function safeRel(rel) {
  if (typeof rel !== 'string') return null;
  const parts = rel.replace(/\\/g, '/').split('/').filter((x) => x !== '');
  if (!parts.length || parts.length > MAX_SUBDIR_DEPTH + 1) return null;
  for (const seg of parts) {
    if (seg === '.' || seg === '..' || seg.length > 200) return null;
    if (/[<>:"|?*\x00-\x1f]/.test(seg)) return null;
    if (/[. ]$/.test(seg)) return null;
  }
  return parts.join('/');
}

/** يتحقق أن المسار الناتج داخل المجلد فعلًا (ولا يساويه). */
function resolveInside(dir, rel) {
  const clean = safeRel(rel);
  if (!clean) return null;
  const root = path.resolve(dir);
  const full = path.resolve(root, ...clean.split('/'));
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

async function getFilePath(evidenceRoot, code, name, schoolType) {
  const dir = folderForCode(evidenceRoot, code, schoolType);
  if (!dir) return null;
  return resolveInside(dir, name); // name قد يكون مسارًا نسبيًا لملف داخل مجلد فرعي (آمن ضد الخروج من المجلد)
}

/** ينشئ (إن لزم) مجلدًا فرعيًا داخل مجلد المؤشر ويُرجع مساره المطلق. relDir فارغ ⇒ مجلد المؤشر نفسه. null إن كان المسار غير آمن. */
function ensureSubdir(dir, relDir) {
  if (!relDir) return dir;
  const full = resolveInside(dir, relDir);
  if (!full) return null;
  fs.mkdirSync(full, { recursive: true });
  evidenceIndex.invalidateUp(full, MAX_SUBDIR_DEPTH + 2);
  return full;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Given a desired filename inside `dir`, returns a filename guaranteed not
 * to already exist in that directory — the original name if it's free,
 * otherwise "name (1).ext", "name (2).ext", etc. (the same disambiguation
 * pattern Windows Explorer itself uses for copy conflicts, so the result
 * looks familiar rather than invented). Never overwrites; see Phase 3's
 * "Duplicate Handling" — silently overwriting an existing evidence file
 * on re-upload was a real, undocumented gap this replaces.
 */
function generateNonConflictingName(dir, filename) {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const extPart = dot > 0 ? filename.slice(dot) : '';
  let candidate = filename;
  let n = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${base} (${n})${extPart}`;
    n++;
  }
  return candidate;
}

/**
 * Writes an uploaded file's bytes into an indicator's folder, creating the
 * folder if it doesn't exist yet. `dir` must already be a resolved,
 * trusted indicator folder path (callers resolve it via folderForCode()
 * first, since an unknown indicator is a distinct 400-vs-500 case the
 * caller needs to handle before ever reaching this function). `filename`
 * must already be sanitized (path.basename()'d and FileSupportPolicy-
 * validated) by the caller — this function does not re-validate filename
 * safety, but it does own three things the caller does not:
 *
 *   1. Duplicate-safe naming — never silently overwrites an existing file
 *      with the same name (see generateNonConflictingName above).
 *   2. Atomic storage — writes to a hidden temp file in the SAME
 *      directory (so the final rename is same-filesystem and therefore
 *      atomic on both POSIX and Windows), then renames it into place.
 *      Any failure during the write leaves no partially-written file
 *      under a real evidence filename — either the temp file is cleaned
 *      up, or (if even that fails) it's left with its own hidden
 *      ".uploading-*" name, never the name real evidence would use, so it
 *      can never be mistaken for a successfully-stored file.
 *   3. Checksum — returns the SHA-256 of the bytes actually written, ideal
 *      for later corruption/duplicate-content detection (Phase 3
 *      "Checksum / Integrity"), computed from the same in-memory buffer
 *      that gets written, not re-read from disk afterward.
 *
 * Throws on any filesystem failure; callers are expected to catch and
 * translate that into their own error response, exactly as before this
 * function existed.
 */
function writeEvidenceFile(dir, filename, body) {
  fs.mkdirSync(dir, { recursive: true });
  const finalName = generateNonConflictingName(dir, filename);
  const destPath = path.join(dir, finalName);
  const tempPath = path.join(dir, `.${finalName}.uploading-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const sha256 = sha256Buffer(body);
  try {
    fs.writeFileSync(tempPath, body);
    const written = fs.statSync(tempPath);
    if (written.size !== body.length) {
      throw new Error(`incomplete write: expected ${body.length} bytes, wrote ${written.size}`);
    }
    fs.renameSync(tempPath, destPath); // atomic on the same filesystem (POSIX rename(2) / Windows MoveFileEx)
  } catch (err) {
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch (_) { /* best-effort cleanup only */ }
    throw err;
  } finally {
    evidenceIndex.invalidateUp(dir, MAX_SUBDIR_DEPTH + 2); // الفهرس: المجلد (وآباؤه حتى مجلد المؤشر) تغيّر — الطلب التالي يقرأ الواقع
  }

  return { destPath, filename: finalName, size: body.length, sha256 };
}

/**
 * Deletes a named file from an indicator's folder. Returns a small result
 * object rather than throwing/booleaning, so callers (HTTP routes, or any
 * future non-HTTP caller) can map the outcome to their own response shape
 * without duplicating the existence check evidenceService already owns.
 *
 * Explicitly refuses to target anything that isn't a regular file (see
 * PHASE_2_REPORT.md "Read-Only Contract"): a crafted name of "." resolves
 * to the indicator folder itself, which — without this check — would
 * reach fs.unlinkSync() and throw an uncaught EISDIR instead of being
 * rejected as a normal, handled "not found"-shaped error. This function
 * never mutates a directory, structural or otherwise.
 */
async function deleteEvidenceFile(evidenceRoot, code, name, schoolType) {
  const filePath = await getFilePath(evidenceRoot, code, name, schoolType);
  // مسار غير آمن/يشير للمجلد نفسه ('.' أو '..'): لا يُعدّ ملفًا أبدًا (نفس عقد «لا تعديل على المجلدات» السابق)
  if (!filePath) return { ok: false, reason: folderForCode(evidenceRoot, code, schoolType) ? 'NOT_A_FILE' : 'NOT_FOUND' };
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'NOT_FOUND' };
  if (!fs.lstatSync(filePath).isFile()) return { ok: false, reason: 'NOT_A_FILE' };
  try { fs.unlinkSync(filePath); } finally { evidenceIndex.invalidateUp(path.dirname(filePath), MAX_SUBDIR_DEPTH + 2); }
  return { ok: true };
}

/**
 * Renames a file within an indicator's folder. Owns the full safety
 * contract that previously lived inline in the route handler: filename
 * sanitization (path.basename), a reserved/invalid-name check, a
 * disallowed-character check, path-containment validation (defense in
 * depth against path traversal even though basename() already prevents
 * it), a same-name/case-only no-op short-circuit, and a duplicate-target
 * check — all as distinct, named result reasons so the HTTP layer can
 * keep mapping each one to the exact status code/message it already used.
 *
 * Explicitly refuses to target anything that isn't a regular file (see
 * PHASE_2_REPORT.md "Read-Only Contract"): a crafted oldName of "."
 * resolves to the indicator folder itself, which — without this check —
 * could reach fs.renameSync() with the indicator's own directory as the
 * source. On this codebase's directory layout that specific attempt
 * always fails at the OS level too (the destination is necessarily
 * nested inside the source, which every OS rejects), but this function
 * rejects it explicitly and up front rather than relying on that as an
 * accidental side effect of the folder layout. This function never
 * mutates a directory, structural or otherwise.
 *
 * This function performs the actual fs.renameSync itself, so a caller
 * never needs to touch `fs` directly to rename evidence. It does not log
 * or persist anything — audit-trail logging is an application/HTTP-layer
 * concern (it depends on `store`, which evidenceService intentionally has
 * no dependency on) and stays the caller's responsibility, same as it
 * already was for uploads and deletes.
 */
function renameEvidenceFile(evidenceRoot, code, oldName, newName, schoolType) {
  const dir = folderForCode(evidenceRoot, code, schoolType);
  if (!dir) return { ok: false, reason: 'UNKNOWN_INDICATOR' };

  const safeOld = safeRel(String(oldName)); // قد يكون مسارًا نسبيًا داخل مجلد فرعي
  if (!safeOld) return { ok: false, reason: 'INVALID_PATH' };
  const safeNew = path.basename(String(newName)).trim();
  const nameCheck = FileSupportPolicy.validateFilename(safeNew);
  if (!nameCheck.ok) {
    return { ok: false, reason: nameCheck.reason };
  }

  const oldPath = resolveInside(dir, safeOld);
  const parentRel = safeOld.includes('/') ? safeOld.slice(0, safeOld.lastIndexOf('/')) : '';
  const newPath = oldPath ? path.join(path.dirname(oldPath), safeNew) : null;
  const newRel = parentRel ? `${parentRel}/${safeNew}` : safeNew;
  if (!oldPath || !newPath || !newPath.startsWith(path.resolve(dir))) {
    return { ok: false, reason: 'INVALID_PATH' };
  }
  if (!fs.existsSync(oldPath)) return { ok: false, reason: 'SOURCE_NOT_FOUND' };
  if (!fs.lstatSync(oldPath).isFile()) return { ok: false, reason: 'NOT_A_FILE' };
  if (path.basename(safeOld).toLowerCase() === safeNew.toLowerCase()) {
    return { ok: true, noop: true, filename: newRel }; // e.g. case-only rename on a case-insensitive FS
  }
  if (fs.existsSync(newPath)) {
    return { ok: false, reason: 'DUPLICATE', filename: newRel };
  }

  try { fs.renameSync(oldPath, newPath); } finally { evidenceIndex.invalidateUp(path.dirname(newPath), MAX_SUBDIR_DEPTH + 2); }
  return { ok: true, filename: newRel, oldName: safeOld };
}

/**
 * يحذف مجلدًا فرعيًا (أنشأه المستخدم داخل مؤشر) بكل ما فيه. لا يمس مجلد المؤشر نفسه ولا أي مجلد خارجه.
 * يُرجع عدد الملفات المحذوفة ليُسجَّل في التدقيق.
 */
async function deleteEvidenceFolder(evidenceRoot, code, rel, schoolType) {
  const dir = folderForCode(evidenceRoot, code, schoolType);
  if (!dir) return { ok: false, reason: 'UNKNOWN_INDICATOR' };
  const full = resolveInside(dir, rel);
  if (!full || !fs.existsSync(full)) return { ok: false, reason: 'NOT_FOUND' };
  const st = fs.lstatSync(full);
  if (!st.isDirectory() || st.isSymbolicLink()) return { ok: false, reason: 'NOT_A_FOLDER' };
  let count = 0;
  (function countFiles(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) countFiles(path.join(d, e.name)); else count++; } })(full);
  try { fs.rmSync(full, { recursive: true, force: true }); } finally { evidenceIndex.invalidateTree(full); evidenceIndex.invalidateUp(path.dirname(full), MAX_SUBDIR_DEPTH + 2); }
  return { ok: true, rel: safeRel(rel), files: count };
}

async function integrityCheck(evidenceRoot, schoolType) {
  const issues = [];
  const missingFolders = [];

  const rootOk = await folderExists(evidenceRoot);
  if (!rootOk) {
    issues.push({ message: 'مجلد الشواهد الرئيسي غير موجود، سيتم إنشاؤه تلقائيًا.' });
    return { issues, missingFolders };
  }

  for (const code of applicableCodes(schoolType)) {
    const dir = folderForCode(evidenceRoot, code, schoolType);
    if (!(await folderExists(dir))) missingFolders.push(code);
  }
  return { issues, missingFolders };
}

async function stats(evidenceRoot, schoolType) {
  // نتيجة التجميع تُحفظ ما لم يحدث إبطال (راجع evidenceIndex.memo) — تُحسب من قوائم المجلدات المفهرسة.
  return evidenceIndex.memo(`stats|${path.resolve(evidenceRoot)}|${schoolType || ''}`, () => computeStats(evidenceRoot, schoolType));
}

async function computeStats(evidenceRoot, schoolType) {
  const codes = applicableCodes(schoolType);
  let indicatorsWithFiles = 0;
  let totalFiles = 0;
  const recent = [];

  for (const code of codes) {
    const { files } = await listFiles(evidenceRoot, code, schoolType);
    if (files.length > 0) indicatorsWithFiles++;
    totalFiles += files.length;
    for (const f of files) recent.push({ code, name: f.name, modified: f.modified });
  }

  recent.sort((a, b) => new Date(b.modified) - new Date(a.modified));
  const completionPct = codes.length ? Math.round((indicatorsWithFiles / codes.length) * 100) : 0;

  return {
    indicatorsWithFiles,
    totalFiles,
    totalIndicators: codes.length, // schoolType-filtered — 49 for 'gov', 52 otherwise
    completionPct,
    recentFiles: recent.slice(0, 10),
  };
}

/**
 * التحقق من الفهرس: يقارن كل مجلد مفهرَس حاليًا بقراءة مباشرة مستقلة من نظام الملفات (الأسماء والأحجام وأوقات التعديل).
 * لا يغيّر شيئًا. mismatches غير فارغة ⇒ أعد البناء (rebuildIndex).
 */
async function verifyIndex(evidenceRoot, schoolType) {
  const mismatches = []; let checked = 0, notIndexed = 0;
  for (const code of applicableCodes(schoolType)) {
    const dir = folderForCode(evidenceRoot, code, schoolType);
    const cached = evidenceIndex.peekListing(dir);
    if (!cached) { notIndexed++; continue; }
    checked++;
    const fresh = await listFilesDirect(evidenceRoot, code, schoolType);
    const sig = (v) => v.folderExists + '|' + v.files.map((f) => `${f.name}:${f.bytes}:${f.modified}`).sort().join('\n') + '|' + (v.dirs || []).map((d) => d.rel).sort().join('\n');
    if (sig(cached) !== sig(fresh)) mismatches.push({ code, cachedFiles: cached.files.length, actualFiles: fresh.files.length });
  }
  return { ok: mismatches.length === 0, checked, notIndexed, mismatches, index: evidenceIndex.status() };
}

/** إعادة بناء الفهرس: تفريغ كامل ثم قراءة كل المؤشرات من نظام الملفات. */
async function rebuildIndex(evidenceRoot, schoolType) {
  evidenceIndex.clearAll('manual-rebuild');
  const t = Date.now(); let files = 0;
  for (const code of applicableCodes(schoolType)) files += (await listFiles(evidenceRoot, code, schoolType)).files.length;
  return { ok: true, indicators: applicableCodes(schoolType).length, files, tookMs: Date.now() - t, index: evidenceIndex.status() };
}

function indicatorMap(evidenceRoot, schoolType) {
  // { code: true } for every indicator whose folder currently exists — mirrors what
  // the frontend expects from GET /api/structure (indicatorMap / total).
  // Scoped to the active school_type's own manifest (codesFor), since the
  // same numeric code can belong to a different indicator/folder in the
  // الطفولة المبكرة manifest than in the original one.
  const map = {};
  let total = 0;
  for (const code of codesFor(schoolType)) {
    const dir = folderForCode(evidenceRoot, code, schoolType);
    const cached = evidenceIndex.peekFolderExists(dir); // من الفهرس إن كان موثوقًا ومحمّلًا، وإلا فحص مباشر كما كان
    if (cached !== undefined ? cached : fs.existsSync(dir)) {
      map[code] = true;
      total++;
    }
  }
  return { map, total };
}

module.exports = {
  MANIFEST,
  TREE,
  CODES,
  EC_MANIFEST,
  EC_TREE,
  EC_CODES,
  SE_MANIFEST,
  SE_TREE,
  SE_CODES,
  manifestFor,
  codesFor,
  applicableCodes,
  folderForCode,
  codeFromPath,
  ensureAllFolders,
  seedFromTemplate,
  folderExists,
  scanFolder,
  listFiles,
  listFilesDirect,
  verifyIndex,
  rebuildIndex,
  getFilePath,
  safeRel,
  resolveInside,
  ensureSubdir,
  deleteEvidenceFolder,
  writeEvidenceFile,
  deleteEvidenceFile,
  renameEvidenceFile,
  generateNonConflictingName,
  integrityCheck,
  stats,
  indicatorMap,
  formatSize,
  categoryForExt,
};

'use strict';

/**
 * SectionFilesService — file management for the three independent,
 * non-standards sections: "من نحن؟" (about), "سجل التقويم" (calendar-log)
 * and "الاستبانات" (surveys) — see electron/utils/paths.js.
 *
 * These sections are NOT domains/standards/indicators/evidence — they
 * must never be counted in progress, statistics, or the indicator map,
 * and evidenceService.CODES/MANIFEST intentionally know nothing about
 * them. File handling reuses the same primitives evidenceService
 * exposes for exactly that purpose:
 *   - evidenceService.writeEvidenceFile(dir, filename, body) is already
 *     generic on a raw directory (atomic write, duplicate-safe naming,
 *     checksum) — reused here verbatim, not reimplemented.
 *   - evidenceService.categoryForExt / formatSize / safeRel /
 *     resolveInside / scanFolder are the same helpers the evidence
 *     listing uses, reused here so a file/folder looks, sorts, and
 *     nests the same way in both places. Nested subfolders inside a
 *     section (رفع مجلد بتقسيمته) are therefore second-class citizens
 *     nowhere: the exact same scanFolder() that powers indicator
 *     listings powers these listings too.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const log = require('../../electron/utils/logger');
const evidenceService = require('./evidenceService');
const FileSupportPolicy = require('../../app/js/file-support-policy.js');

async function folderExists(dir) {
  try {
    const st = await fsp.stat(dir);
    return st.isDirectory();
  } catch {
    return false;
  }
}

/** Creates the section folder if it doesn't already exist. Never touches existing content. */
async function ensureFolder(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

/**
 * Recursive listing of a section folder — identical shape to an
 * indicator listing (server/services/evidenceService.js#scanFolder):
 * `files` carries every file at every depth with `name` = posix
 * relative path, `base` = bare filename and `dir` = its parent
 * relative folder; `dirs` carries every subfolder with `rel`,
 * `name`, `parent`, total `files` beneath it and last `modified`.
 * Reusing scanFolder() verbatim (rather than a second implementation
 * here) is what guarantees the frontend's FileGridControls — which
 * renders files + folder cards + breadcrumbs + manual ordering from
 * exactly this shape for indicators — works unchanged for sections.
 */
async function listFiles(dir) {
  const { value } = await evidenceService.scanFolder(dir);
  return value; // { folderExists, files, dirs } — same shape as indicator listings
}

/** Resolves a (possibly nested, 'a/b/file.pdf') relative name inside the section dir. Null if unsafe/absent segment. */
function getFilePath(dir, name) {
  return evidenceService.resolveInside(dir, name); // prevents path traversal; null ⇒ not a usable file path
}

/** Same atomic, duplicate-safe write evidence files use — see module header. */
const writeFile = evidenceService.writeEvidenceFile;

async function deleteFile(dir, name) {
  const filePath = getFilePath(dir, name);
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, reason: 'NOT_FOUND' };
  if (!fs.lstatSync(filePath).isFile()) return { ok: false, reason: 'NOT_A_FILE' };
  fs.unlinkSync(filePath);
  return { ok: true, rel: evidenceService.safeRel(name) };
}

/**
 * Deletes a subfolder (created inside a section by رفع مجلد) with
 * everything in it. Refuses the section root itself and anything
 * outside the section dir — resolveInside() already guarantees the
 * latter (it requires a strict descendant), this adds the former.
 */
function deleteFolder(dir, rel) {
  const clean = evidenceService.safeRel(rel);
  if (!clean) return { ok: false, reason: 'INVALID_PATH' };
  const full = evidenceService.resolveInside(dir, clean); // null for the root itself / anything outside
  if (!full) return { ok: false, reason: 'INVALID_PATH' };
  if (!fs.existsSync(full)) return { ok: false, reason: 'NOT_FOUND' };
  const st = fs.lstatSync(full);
  if (!st.isDirectory() || st.isSymbolicLink()) return { ok: false, reason: 'NOT_A_FOLDER' };
  let count = 0;
  (function countFiles(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) countFiles(path.join(d, e.name)); else count++; } })(full);
  fs.rmSync(full, { recursive: true, force: true });
  return { ok: true, rel: clean, files: count };
}

function renameFile(dir, oldName, newName) {
  const safeOld = evidenceService.safeRel(String(oldName)); // قد يكون مسارًا نسبيًا داخل مجلد فرعي (نفس المؤشرات)
  if (!safeOld) return { ok: false, reason: 'INVALID_PATH' };
  const safeNew = path.basename(String(newName)).trim();
  const nameCheck = FileSupportPolicy.validateFilename(safeNew);
  if (!nameCheck.ok) return { ok: false, reason: nameCheck.reason };

  const oldPath = evidenceService.resolveInside(dir, safeOld);
  const parentRel = safeOld.includes('/') ? safeOld.slice(0, safeOld.lastIndexOf('/')) : '';
  const newPath = oldPath ? path.join(path.dirname(oldPath), safeNew) : null;
  const newRel = parentRel ? `${parentRel}/${safeNew}` : safeNew;
  if (!oldPath || !newPath || !newPath.startsWith(path.resolve(dir))) {
    return { ok: false, reason: 'INVALID_PATH' };
  }
  if (!fs.existsSync(oldPath)) return { ok: false, reason: 'SOURCE_NOT_FOUND' };
  if (!fs.lstatSync(oldPath).isFile()) return { ok: false, reason: 'NOT_A_FILE' };
  if (path.basename(safeOld).toLowerCase() === safeNew.toLowerCase()) {
    return { ok: true, noop: true, filename: newRel };
  }
  if (fs.existsSync(newPath)) return { ok: false, reason: 'DUPLICATE', filename: newRel };

  fs.renameSync(oldPath, newPath);
  return { ok: true, filename: newRel, oldName: safeOld };
}

module.exports = {
  folderExists,
  ensureFolder,
  listFiles,
  getFilePath,
  writeFile,
  deleteFile,
  deleteFolder,
  renameFile,
};

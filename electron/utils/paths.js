'use strict';

/**
 * Central place for every filesystem path the app cares about.
 * Nothing else in the codebase should hardcode a path with app.getPath()
 * or __dirname — always go through here so packaged vs dev behavior
 * stays consistent in exactly one place.
 */

const path = require('path');
const { app } = require('electron');

const isPackaged = app.isPackaged;

/** Read-only application resources (bundled inside the asar / resources dir). */
function getResourcesPath() {
  return isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..');
}

/**
 * The directory the application is actually installed/running from — i.e. the
 * folder that contains the .exe. This is resolved dynamically at runtime and
 * NEVER hardcoded, so the app works identically whether it lives on C:, D:,
 * a USB stick, or any other path.
 *
 * - NSIS (installed) build: process.resourcesPath is "<installDir>\resources",
 *   so its parent is the install directory the user picked (which is exactly
 *   where the .exe sits, since allowToChangeInstallationDirectory is on and
 *   electron-builder's NSIS template installs the exe directly in $INSTDIR).
 * - Portable build: electron-builder sets PORTABLE_EXECUTABLE_DIR to the
 *   folder holding the portable .exe itself (not the temp extraction dir),
 *   which is what we want here.
 * - Dev (unpackaged): fall back to the project root so `npm run dev` still
 *   works predictably.
 */
function getInstallDir() {
  // Test-only escape hatch: never set by the shipped app, only by
  // scripts/smoke-test.js so automated runs use a throwaway tmp folder
  // instead of littering the repo with a real evidence tree.
  if (process.env.SCHOOL_APP_TEST_INSTALL_DIR) {
    return process.env.SCHOOL_APP_TEST_INSTALL_DIR;
  }
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    return process.env.PORTABLE_EXECUTABLE_DIR;
  }
  if (isPackaged) {
    return path.dirname(process.resourcesPath);
  }
  return path.join(__dirname, '..', '..');
}

/** Renderer (app/) directory — read-only, ships inside the asar. */
function getAppDir() {
  return path.join(__dirname, '..', '..', 'app');
}

/** Per-user writable data directory (settings, database file, logs, backups). */
function getUserDataDir() {
  return app.getPath('userData');
}

function getStoreFile() {
  return path.join(getUserDataDir(), 'store.json');
}

function getLogsDir() {
  return path.join(getUserDataDir(), 'logs');
}

function getBackupsDir() {
  return path.join(getUserDataDir(), 'backups');
}

function getUploadsTmpDir() {
  return path.join(getUserDataDir(), 'tmp');
}

/** Folder name for the live evidence tree — must match resources/evidence-template exactly. */
const EVIDENCE_FOLDER_NAME = 'معايير التقويم والاعتماد المدرسي';

/**
 * Default evidence repository root.
 *
 * Lives as a SIBLING of the application's install directory (next to the
 * .exe) — never inside AppData, ProgramData, Documents, or any other Windows
 * special folder, and never on a hardcoded drive letter. This is resolved
 * from getInstallDir(), so if the customer installs on D:, E:, a portable
 * drive, etc., the evidence folder automatically follows it:
 *
 *   D:\School Accreditation\
 *   ├── School Accreditation.exe
 *   └── معايير التقويم والاعتماد المدرسي\
 *       └── مجال الإدارة المدرسية\...
 *
 * School staff can still open it directly in Explorer, add/rename/delete
 * files, and see everything reflected instantly in the app (see
 * server/services/evidenceWatcher.js) — the only thing that changed from
 * the previous Documents-based layout is *where* that live folder sits.
 */
function getDefaultEvidenceRoot() {
  return path.join(getInstallDir(), EVIDENCE_FOLDER_NAME);
}

/** Bundled template used to seed the evidence root on first run. */
function getEvidenceTemplatePath() {
  return path.join(getResourcesPath(), 'evidence-template');
}

/**
 * "من نحن؟" and "سجل التقويم" — two sections that are functionally
 * independent of the standards system (not a domain/standard/indicator/
 * evidence, never counted in progress or statistics), but that still live
 * as ordinary subfolders INSIDE the one immutable standards folder
 * (EVIDENCE_FOLDER_NAME), purely so the whole thing stays one folder tree
 * on disk. Their names are defined here, once, for the same reason
 * EVIDENCE_FOLDER_NAME is: nothing else should hardcode them.
 */
const ABOUT_US_FOLDER_NAME = 'من نحن';
const CALENDAR_LOG_FOLDER_NAME = 'سجل التقويم';
// «التحليل والتقييم» — holds the Authority's evaluation report PDF the school
// uploaded plus (in the hidden-from-listing `analysis/` subfolder) the data
// extracted from it. Lives inside the evidence root like the two sections
// above, so the existing backup (which archives the whole evidence root)
// covers it with no backup-service change.
const EVALUATION_FOLDER_NAME = 'تقرير التقويم المدرسي';

/** Absolute path to the "من نحن؟" section's folder, inside the evidence root. */
function getAboutUsDir(evidenceRoot) {
  return path.join(evidenceRoot, ABOUT_US_FOLDER_NAME);
}

/** Absolute path to the "سجل التقويم" section's folder, inside the evidence root. */
function getCalendarLogDir(evidenceRoot) {
  return path.join(evidenceRoot, CALENDAR_LOG_FOLDER_NAME);
}

// «الاستبانات» — قسم رئيسي مستقل: مجلد شقيق لمجلدي «من نحن» و«سجل التقويم» داخل مجلد المعايير.
const SURVEYS_FOLDER_NAME = 'الاستبانات';
function getSurveysDir(evidenceRoot) {
  const dir = path.join(evidenceRoot, SURVEYS_FOLDER_NAME);
  // ترحيل لمرة واحدة: النسخة السابقة كانت تحفظ الاستبانات داخل مجلد «سجل التقويم».
  try {
    const legacy = path.join(getCalendarLogDir(evidenceRoot), SURVEYS_FOLDER_NAME);
    const fs = require('fs');
    if (fs.existsSync(legacy) && !fs.existsSync(dir)) fs.renameSync(legacy, dir);
  } catch { /* لا يمنع التشغيل؛ يبقى المجلد القديم كما هو */ }
  return dir;
}

/** Absolute path to the «التحليل والتقييم» folder, inside the evidence root. */
function getEvaluationDir(evidenceRoot) {
  return path.join(evidenceRoot, EVALUATION_FOLDER_NAME);
}

// «تحليل نافس» — مجلد مستقل داخل مجلد المعايير: ملفا PDF (بطاقة النتائج الرسمية + التقرير المرجعي) وبيانات التحليل المحفوظة
// في مجلد فرعي analysis/ لا يُعرض كملف. يدخل في النسخ الاحتياطي تلقائيًا لأنه داخل مجلد المعايير.
const NAFS_FOLDER_NAME = 'تحليل نافس';
function getNafsDir(evidenceRoot) {
  return path.join(evidenceRoot, NAFS_FOLDER_NAME);
}

// «تحليل القدرات والتحصيلي» — مجلد مستقل شقيق لمجلد «تحليل نافس»: ملف PDF واحد (بطاقة القدرات والتحصيلي) وبيانات التحليل في مجلد فرعي analysis/ لا يُعرض كملف.
// يدخل في النسخ الاحتياطي تلقائيًا لأنه داخل مجلد المعايير.
const GAT_FOLDER_NAME = 'تحليل القدرات والتحصيلي';
function getGatDir(evidenceRoot) {
  return path.join(evidenceRoot, GAT_FOLDER_NAME);
}

module.exports = {
  isPackaged,
  getResourcesPath,
  getInstallDir,
  getAppDir,
  getUserDataDir,
  getStoreFile,
  getLogsDir,
  getBackupsDir,
  getUploadsTmpDir,
  getDefaultEvidenceRoot,
  getEvidenceTemplatePath,
  EVIDENCE_FOLDER_NAME,
  ABOUT_US_FOLDER_NAME,
  CALENDAR_LOG_FOLDER_NAME,
  getAboutUsDir,
  getCalendarLogDir,
  SURVEYS_FOLDER_NAME,
  getSurveysDir,
  EVALUATION_FOLDER_NAME,
  getEvaluationDir,
  NAFS_FOLDER_NAME,
  getNafsDir,
  GAT_FOLDER_NAME,
  getGatDir,
};

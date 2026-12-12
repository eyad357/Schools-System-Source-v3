'use strict';

const fs = require('fs');
const path = require('path');
const archiver = require('archiver');
const { formatSize } = require('./evidenceService');

function timestampName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.zip`;
}

function createBackup({ evidenceRoot, storeFile, backupsDir, type = 'manual' }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(backupsDir, { recursive: true });
    const filename = timestampName();
    const outPath = path.join(backupsDir, filename);
    const partPath = outPath + '.part'; // الكتابة إلى ملف مؤقت ثم إعادة تسميته بعد الاكتمال: لا تظهر نسخة ناقصة باسم نهائي أبدًا
    const output = fs.createWriteStream(partPath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    let settled = false;
    const fail = (err) => {
      if (settled) return; settled = true;
      try { archive.abort(); } catch (_) { /* لا شيء */ }
      try { output.destroy(); } catch (_) { /* لا شيء */ }
      fs.unlink(partPath, () => reject(err)); // لا يُترك ملف جزئي (مثلًا عند امتلاء القرص)
    };

    output.on('close', () => {
      if (settled) return;
      try { fs.renameSync(partPath, outPath); } catch (err) { return fail(err); }
      settled = true;
      resolve({
        filename,
        size: formatSize(archive.pointer()),
        bytes: archive.pointer(),
        type,
        created_at: new Date().toISOString(),
      });
    });
    output.on('error', fail); // كان غير معالَج: عند فشل الكتابة يتعلّق الوعد ويبقى ملف جزئي
    archive.on('error', fail);
    archive.on('warning', () => {}); // ignore stat warnings (e.g. missing folder mid-scan)

    archive.pipe(output);
    if (fs.existsSync(evidenceRoot)) archive.directory(evidenceRoot, 'evidence');
    if (fs.existsSync(storeFile)) archive.file(storeFile, { name: 'store.json' });
    archive.finalize();
  });
}

function listBackups(backupsDir, records) {
  return records.map((r) => ({
    ...r,
    exists: fs.existsSync(path.join(backupsDir, r.filename)),
    sizeFormatted: r.bytes ? formatSize(r.bytes) : (r.size || '—'),
  }));
}

// Deletes a single backup archive by filename. `filename` must already be a
// basename (callers pass it through path.basename() first, same convention
// as the existing download route) — this only ever removes a file directly
// inside backupsDir, never anything else.
function deleteBackup(backupsDir, filename) {
  const filePath = path.join(backupsDir, filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

module.exports = { createBackup, listBackups, deleteBackup };

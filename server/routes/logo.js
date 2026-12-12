'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const router = express.Router();

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, req.app.locals.logosDir),
  // Write to a throwaway temp filename, never straight to the final
  // `logo-${side}${ext}` name. Root cause of the logo-upload bug: multer
  // opens its destination file for writing (truncating whatever is
  // already there) as soon as fileFilter accepts the upload — *before*
  // it knows the full file will actually fit inside `limits.fileSize`.
  // A same-extension re-upload (e.g. a phone photo JPG replacing an
  // existing JPG logo — very common, and easily >5MB) was therefore
  // opened for writing over the currently-working logo file, then on
  // hitting the size limit multer aborts and deletes that same
  // half-written file — destroying the previously-good logo even though
  // the new upload was correctly rejected. Writing new uploads to a
  // unique temp name instead means a rejected/oversized attempt only
  // ever touches its own temp file; the real logo is swapped in with a
  // single rename only after a full, successful upload (see POST below).
  filename: (req, file, cb) => {
    const side = req.params.side === 'left' ? 'left' : 'right';
    const ext = path.extname(file.originalname) || '.png';
    cb(null, `.tmp-logo-${side}-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(png|jpe?g|webp|svg|gif)$/i.test(file.originalname);
    cb(ok ? null : new Error('نوع الملف غير مدعوم كشعار'), ok);
  },
});

// Wrap upload.single() instead of using it directly as route middleware:
// multer's fileFilter rejects an unsupported type by passing an Error as
// its callback's first argument, and an oversized file trips the
// `limits.fileSize` check — both previously fell through to next(err) and
// were caught by app.js's generic catch-all handler, which only ever
// returns the generic "حدث خطأ غير متوقع في الخادم" message. That swallowed
// the specific, already-written Arabic messages below (and made every
// rejected logo upload look like a server crash instead of "this file
// isn't a supported logo image"). Catching the error here and responding
// with the same { success:false, error } shape the rest of this route
// already uses is the only change — no validation rule itself changed.
function handleLogoUpload(req, res, next) {
  upload.single('logo')(req, res, (err) => {
    if (!err) return next();
    const message = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
      ? 'حجم الملف أكبر من الحد المسموح (5 ميجابايت).'
      : (err.message || 'تعذر رفع الشعار.');
    res.status(400).json({ success: false, error: message });
  });
}

router.post('/:side', handleLogoUpload, (req, res) => {
  const side = req.params.side === 'left' ? 'left' : 'right';
  const { store } = req.app.locals;
  if (!req.file) return res.status(400).json({ success: false, error: 'لم يتم إرسال ملف.' });

  // The upload finished fully and successfully onto its temp filename
  // (storage.filename above) — now, and only now, move it into place as
  // the real `logo-${side}${ext}`. A single rename within the same
  // logosDir is effectively atomic, so the previous logo file is
  // replaced in one step, never left half-written or briefly missing.
  const ext = path.extname(req.file.filename);
  const finalFilename = `logo-${side}${ext}`;
  const finalPath = path.join(req.app.locals.logosDir, finalFilename);
  try {
    fs.renameSync(req.file.path, finalPath);
  } catch (err) {
    try { fs.unlinkSync(req.file.path); } catch (_) {}
    return res.status(500).json({ success: false, error: 'تعذر حفظ الشعار.' });
  }

  // Clean up a previous logo whose extension differs from this upload's —
  // renaming above always writes the new file as `logo-${side}${newExt}`,
  // so a prior upload with a different extension (e.g. replacing a .png
  // logo with a .jpg one) would otherwise be left behind on disk as an
  // orphaned, no-longer-referenced file forever.
  const previous = store.school[`logo_${side}`];
  if (previous) {
    const prevFilename = previous.split('?')[0].split('/').pop();
    if (prevFilename && prevFilename !== finalFilename) {
      const prevPath = path.join(req.app.locals.logosDir, prevFilename);
      if (fs.existsSync(prevPath)) { try { fs.unlinkSync(prevPath); } catch (_) {} }
    }
  }

  const url = `/uploads/logos/${finalFilename}?t=${Date.now()}`;
  store.updateSchool({ [`logo_${side}`]: url });
  store.addAudit({ action: 'logo_uploaded', target: side === 'right' ? 'الشعار الأيمن' : 'الشعار الأيسر' });
  res.json({ success: true, url });
});

router.delete('/:side', (req, res) => {
  const side = req.params.side === 'left' ? 'left' : 'right';
  const { store } = req.app.locals;
  const current = store.school[`logo_${side}`];
  if (current) {
    const filename = current.split('?')[0].split('/').pop();
    const filePath = path.join(req.app.locals.logosDir, filename);
    if (fs.existsSync(filePath)) { try { fs.unlinkSync(filePath); } catch (_) {} }
  }
  store.updateSchool({ [`logo_${side}`]: '' });
  res.json({ success: true });
});

module.exports = router;

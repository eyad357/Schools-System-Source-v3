'use strict';
/**
 * كتابة ملف مُصدَّر بأمان: يُكتب أولًا إلى ملف مؤقت بجوار الوجهة، ويُتحقق منه (الحجم + ترويسة/خاتمة الصيغة)، ثم يُبدَّل بالوجهة.
 * فشل أي خطوة لا يمس الملف الأصلي الموجود (لا يُستبدل ملف سليم بملف ناقص) ويُنظَّف المؤقت. بلا اعتماد على electron (قابل للاختبار).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ZIP_EXT = /\.(docx|pptx|xlsx|zip)$/i;

/** رسالة عربية مفهومة لرمز خطأ نظام الملفات (لا تحوي مسارات ولا تفاصيل تقنية). */
function userMessage(err) {
  const c = err && err.code;
  if (c === 'EACCES' || c === 'EPERM') return 'تم رفض الإذن للكتابة في هذا المكان. اختر مجلدًا آخر أو أغلق الملف إن كان مفتوحًا في برنامج آخر.';
  if (c === 'EBUSY') return 'الملف مفتوح في برنامج آخر (مثل Word أو PowerPoint). أغلقه ثم أعد المحاولة.';
  if (c === 'ENOSPC') return 'لا توجد مساحة كافية على القرص.';
  if (c === 'ENAMETOOLONG') return 'مسار الحفظ أو اسم الملف طويل جدًا. اختر مكانًا أقصر.';
  if (c === 'ENOENT') return 'المجلد المحدد غير موجود.';
  if (c === 'EROFS') return 'المكان المحدد للقراءة فقط.';
  if (err && err.userMessage) return err.userMessage;
  return 'تعذر حفظ الملف.';
}

async function verifyFile(filePath, expectedSize, finalName) {
  const st = await fs.promises.stat(filePath);
  if (st.size !== expectedSize) throw Object.assign(new Error('size mismatch'), { userMessage: 'لم يكتمل حفظ الملف (الحجم المكتوب لا يطابق). أعد المحاولة.' });
  const fh = await fs.promises.open(filePath, 'r');
  try {
    if (/\.pdf$/i.test(finalName)) {
      const b = Buffer.alloc(5); await fh.read(b, 0, 5, 0);
      if (b.toString('latin1') !== '%PDF-') throw Object.assign(new Error('bad pdf'), { userMessage: 'الملف المحفوظ ليس PDF سليمًا.' });
    } else if (ZIP_EXT.test(finalName)) {
      const head = Buffer.alloc(4); await fh.read(head, 0, 4, 0);
      const tailLen = Math.min(st.size, 70000), tail = Buffer.alloc(tailLen); await fh.read(tail, 0, tailLen, st.size - tailLen);
      if (head.toString('latin1') !== 'PK\u0003\u0004' || tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) < 0) throw Object.assign(new Error('bad zip'), { userMessage: 'الملف المحفوظ غير مكتمل (حزمة Office تالفة). أعد المحاولة.' });
    }
  } finally { await fh.close(); }
}

/** @returns {Promise<void>} يرمي خطأً يحمل code/userMessage عند الفشل، ولا يترك ملفًا مؤقتًا. */
async function safeWrite(finalPath, data) {
  const dir = path.dirname(finalPath), base = path.basename(finalPath);
  const tmp = path.join(dir, '.' + base + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
  try {
    const fh = await fs.promises.open(tmp, 'wx');
    try { await fh.writeFile(Buffer.from(data)); await fh.sync(); } finally { await fh.close(); }
    await verifyFile(tmp, data.length, base);
    await fs.promises.rename(tmp, finalPath);
  } catch (err) {
    try { await fs.promises.unlink(tmp); } catch (_) { /* لم يُنشأ المؤقت */ }
    throw err;
  }
}

module.exports = { safeWrite, userMessage, verifyFile };

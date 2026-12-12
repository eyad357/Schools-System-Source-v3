'use strict';

/**
 * «دليل السجلات» — مرجع ثابت للقراءة فقط.
 * المصدر الوحيد: ملف «ربط المؤشرات بالسجلات.pdf» المحلي، بعد تحويله في وقت البناء
 * (scripts/tools/build_records_guide.py) إلى بيانات منظّمة: مجموعة ← وثيقة ← سجل ← بنود وأرقام مؤشرات،
 * تبدأ من «خطة المدرسة التشغيلية» حتى نهاية الملف.
 * البيانات داخل server/data/records-guide/ فتُحزَّم مع التطبيق عبر نمط server/** في electron-builder.
 * لا شبكة ولا رفع ولا تعديل: كل طرق الكتابة مرفوضة.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const FILE = path.join(__dirname, '..', 'data', 'records-guide', 'records-guide.json');
let cache = null;

function load() {
  if (cache) return cache;
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  cache = data;
  return cache;
}

router.get('/', (req, res) => {
  try {
    res.json(load());
  } catch {
    res.status(404).json({ error: 'بيانات دليل السجلات غير متوفرة' });
  }
});

router.all('*', (req, res) => res.status(405).json({ error: 'دليل السجلات للقراءة فقط' }));

module.exports = { router };

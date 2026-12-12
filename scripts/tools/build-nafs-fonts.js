'use strict';
/**
 * يولّد app/js/nafs-report-fonts.js (خط تجوال مضمَّن كـ base64 لـ PDF تقرير نافس).
 * الوجه «regular» (وزن 400 في CSS التقرير) يُبنى من Tajawal-Medium لأن Tajawal-Regular رفيع جدًا عند الأحجام الصغيرة
 * (كان سبب بهتان بيانات الغلاف والتسميات). الوجه «bold» من Tajawal-Bold. الاستعمال: node scripts/tools/build-nafs-fonts.js
 */
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..', 'app', 'fonts', 'tajawal');
const b64 = (n) => fs.readFileSync(path.join(dir, n)).toString('base64');
const out = `/* GENERATED (scripts/tools/build-nafs-fonts.js): خط تجوال (Medium كوجه 400 / Bold) مضمَّن كـ base64 ليخرج PDF تقرير نافس بالخط نفسه في أي جهاز (الطباعة لا تصل إلى ملفات التطبيق). */
(function (root) {
  var f = { regular: '${b64('Tajawal-Medium.ttf')}', bold: '${b64('Tajawal-Bold.ttf')}' };
  if (typeof module === 'object' && module.exports) module.exports = f; else root.NafsReportFonts = f;
})(typeof self !== 'undefined' ? self : this);
`;
fs.writeFileSync(path.join(__dirname, '..', '..', 'app', 'js', 'nafs-report-fonts.js'), out);
console.log('written', out.length);

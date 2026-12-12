'use strict';

/**
 * خيارات طباعة التقرير إلى PDF — مصدر واحد يستخدمه Electron (webContents.printToPDF)
 * ويستخدمه اختبار التحقق (Chromium عبر Playwright) حتى يُختبر المسار نفسه.
 * حجم الصفحة والهوامش والاتجاه تأتي من CSS (@page) في HTML التقرير.
 */
const PRINT_OPTIONS = Object.freeze({
  preferCSSPageSize: true,
  printBackground: true,
  generateTaggedPDF: true,
  generateDocumentOutline: false, // عناوين الإشارات المرجعية تُخزَّن بترتيب كلمات معكوس للعربية؛ الفهرس الداخلي بروابط يؤدي الغرض
  displayHeaderFooter: false,
});
const MAX_HTML_BYTES = 120 * 1024 * 1024;

/** PDF صالح شكليًا: ترويسة %PDF- ونهاية %%EOF وحجم معقول. */
function looksLikePdf(buf) {
  if (!buf || !buf.length || buf.length < 1024) return false;
  const b = Buffer.from(buf.buffer ? buf : buf);
  return b.subarray(0, 5).toString('latin1') === '%PDF-' && b.subarray(Math.max(0, b.length - 1100)).toString('latin1').includes('%%EOF');
}

module.exports = { PRINT_OPTIONS, MAX_HTML_BYTES, looksLikePdf };

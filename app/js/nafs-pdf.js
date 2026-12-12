/* ════════════════════════════════════════════════════════════
   NafsPdf — إنشاء PDF «التقرير التحليلي لنتائج نافس» من NafsReportHtml والتحقق من الملف الناتج فعليًا.
   ────────────────────────────────────────────────────────────
   • الطباعة عبر printer(html) (Electron: electronAPI.printReportToPdf) — لا يُنشأ PDF بديل «يبدو سليمًا».
   • ترقيم الفهرس: تمريرتان أو ثلاث (روابط الفهرس الداخلية في الملف الناتج تحدد صفحات الفصول).
   • التحقق: بنية الملف، عدد الصفحات، نص في كل صفحة (لا صفحات فارغة)، حبر ظاهر في العينات.
   يعيد { data, pages, tocNumbered, stats, diag } أو يرمي خطأ برمز userCode ومرحلة stage.
   ════════════════════════════════════════════════════════════ */
var NafsPdf = (function () {
  'use strict';
  function err(code, message, stage, diag) { const e = new Error(message); e.userCode = code; e.stage = stage || null; e.diag = diag || null; return e; }
  const MIN_BYTES = 30 * 1024;

  async function pageChars(bytes, engine) {
    const doc = await engine.openDocument({ data: bytes.slice().buffer });
    try {
      const out = [];
      for (let p = 1; p <= doc.numPages; p++) { const pg = await doc.getPage(p); const tc = await pg.getTextContent(); out.push(tc.items.reduce((a, i) => a + String(i.str || '').replace(/\s/g, '').length, 0)); }
      return out;
    } finally { engine.destroyDocument(doc); }
  }

  async function generate(input, printer, engine, onStep) {
    const step = (m) => { if (onStep) onStep(m); };
    if (typeof NafsReportHtml === 'undefined' || typeof SelfEvalPdf === 'undefined') throw err('LIB', 'مكوّن إنشاء التقرير غير متاح. أعد تشغيل البرنامج.', 'lib');
    if (typeof printer !== 'function') throw err('NO_PRINTER', 'إنشاء PDF يتطلب تشغيل البرنامج المكتبي (محرك الطباعة غير متاح في هذا العرض).', 'printer');
    let tocPages = null, bytes = null, info = null, built = null;
    for (let pass = 0; pass < 3; pass++) {
      step(pass === 0 ? 'جاري تجهيز صفحات التقرير والرسوم...' : 'جاري ترقيم الفهرس...');
      built = NafsReportHtml.build(input, { tocPages });
      try { bytes = await printer(built.html); } catch (e) { if (e && !e.stage) e.stage = 'print'; throw e; }
      try { info = await SelfEvalPdf._inspect(bytes, engine, built.tocEntries.length); } catch (e) { throw err('BAD_FILE', 'تعذر فتح ملف PDF الناتج للتحقق منه.', 'open', { message: String(e && e.message || e).slice(0, 120), bytes: bytes && bytes.length }); }
      const same = tocPages && info.tocPages && tocPages.every((v, i) => v === info.tocPages[i]);
      if (!info.tocPages || same) break;
      tocPages = info.tocPages;
    }
    const head = String.fromCharCode.apply(null, bytes.subarray(0, 5));
    const tail = String.fromCharCode.apply(null, bytes.subarray(Math.max(0, bytes.length - 1100)));
    if (head !== '%PDF-' || tail.indexOf('%%EOF') < 0) throw err('BAD_FILE', 'الملف الناتج ليس PDF سليمًا.', 'structure', { bytes: bytes.length, head });
    if (bytes.length < MIN_BYTES) throw err('BAD_FILE', 'ملف PDF الناتج صغير جدًا ويبدو ناقصًا.', 'structure', { bytes: bytes.length });
    if (!info.pages || info.pages < built.tocEntries.length + 2) throw err('BAD_FILE', 'ملف PDF الناتج ناقص الصفحات.', 'pages', { pages: info.pages });
    step('جاري التحقق من محتوى الملف...');
    let chars, diag;
    try { chars = await pageChars(bytes, engine); diag = await SelfEvalPdf._verify(bytes, engine); } catch (e) { throw err('BAD_FILE', 'تعذر فتح ملف PDF الناتج للتحقق منه.', 'open', { message: String(e && e.message || e).slice(0, 120) }); }
    diag.chars = chars;
    const emptyPages = chars.map((c, i) => (c === 0 ? i + 1 : 0)).filter(Boolean).filter((p) => p !== 1);
    if (emptyPages.length) throw err('BAD_FILE', 'ملف PDF الناتج يحوي صفحات بلا نص. أعد المحاولة.', 'content-blank', Object.assign(diag, { emptyPages }));
    const inkBlank = diag.samples.filter((r) => !r.renderError && r.ink < 0.05).map((r) => r.page);
    if (inkBlank.length) throw err('BAD_FILE', 'ملف PDF الناتج يحوي صفحات فارغة. أعد المحاولة.', 'content-ink', Object.assign(diag, { inkBlank }));
    return { data: bytes, pages: info.pages, tocNumbered: !!(tocPages && info.tocPages), stats: built.stats, diag };
  }
  return { generate, _pageChars: pageChars };
})();
if (typeof module === 'object' && module.exports) module.exports = NafsPdf;

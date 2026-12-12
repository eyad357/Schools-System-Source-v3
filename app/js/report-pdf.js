/* ════════════════════════════════════════════════════════════
   SelfEvalPdf — إنشاء PDF حقيقي لـ«التقرير التحليلي للتقويم الذاتي» داخل البرنامج
   ────────────────────────────────────────────────────────────
   المسار: نفس مُدخل تقرير Word ← SelfEvalReport.make (محتوى واحد) ← SelfEvalHtml (HTML عربي RTL)
           ← printer (Electron: webContents.printToPDF — محرك Chromium المدمج، بلا Word) ← PDF.
   • يُطبع مرتين عند الحاجة: الأولى لمعرفة صفحة كل عنوان (من روابط الفهرس الداخلية في PDF نفسه عبر pdf.js)،
     والثانية بعد ملء أرقام صفحات الفهرس؛ ويتكرر حتى يستقر الترقيم (حد أقصى 3 مرات).
   • لا يُعدّ الملف ناجحًا لمجرد عودة الطابعة: يُتحقق من الحجم وترويسة %PDF ونهاية %%EOF، وفتحه بـ pdf.js، وعدد الصفحات،
     ثم من المحتوى بوسيلتين لا تعتمدان على استخراج الحروف العربية (الذي يختلف باختلاف الخطوط ومخرجات Chromium):
       ① عدّ أوامر رسم النص (showText) في محتوى الصفحة — يثبت أن الصفحات نص حقيقي لا صور؛
       ② رسم عيّنة من الصفحات والتأكد أنها ليست بيضاء (وجود حبر).
     استخراج النص العربي معلومة تشخيصية فقط ولا يرفض ملفًا سليمًا. كل فشل يحمل مرحلة (stage) وبيانات تشخيص (diag).
   ════════════════════════════════════════════════════════════ */
var SelfEvalPdf = (function () {
  'use strict';
  function err(code, message, stage, diag) { const e = new Error(message); e.userCode = code; e.stage = stage || null; e.diag = diag || null; return e; }
  const MIN_BYTES = 20 * 1024;

  async function inspect(bytes, engine, tocCount) {
    const doc = await engine.openDocument({ data: bytes.slice().buffer });
    try {
      const pages = doc.numPages;
      const links = [];
      for (let p = 1; p <= Math.min(pages, 8) && links.length < tocCount; p++) {
        const page = await doc.getPage(p);
        const anns = (await page.getAnnotations()).filter((a) => a.subtype === 'Link' && a.dest && !a.url);
        anns.sort((a, b) => b.rect[3] - a.rect[3]);
        for (const a of anns) {
          let d = a.dest;
          if (typeof d === 'string') d = await doc.getDestination(d);
          if (!Array.isArray(d)) continue;
          const idx = typeof d[0] === 'number' ? d[0] : await doc.getPageIndex(d[0]);
          links.push(idx + 1);
        }
      }
      const tocPages = links.length >= tocCount ? links.slice(0, tocCount) : null;
      return { pages, tocPages };
    } finally { engine.destroyDocument(doc); }
  }

  /** فحص المحتوى الفعلي للملف الناتج — مستقل عن استخراج الحروف العربية. */
  async function verifyContent(bytes, engine) {
    const doc = await engine.openDocument({ data: bytes.slice().buffer });
    const diag = { pages: doc.numPages, bytes: bytes.length, samples: [] };
    try {
      const OPS = (typeof pdfjsLib !== 'undefined' && pdfjsLib.OPS) || {};
      const SHOW = [OPS.showText || 44, OPS.showSpacedText || 45, OPS.nextLineShowText || 46, OPS.nextLineSetSpacingShowText || 47];
      const n = doc.numPages, want = Array.from(new Set([1, 2, Math.ceil(n / 2), n].filter((x) => x >= 1 && x <= n)));
      for (const p of want) {
        const page = await doc.getPage(p), row = { page: p, glyphOps: 0, textChars: 0, ink: 0 };
        try { const ol = await page.getOperatorList(); for (const f of ol.fnArray) if (SHOW.indexOf(f) >= 0) row.glyphOps++; } catch (e) { row.opsError = String(e && e.message || e).slice(0, 80); }
        try { const tc = await page.getTextContent(); row.textChars = tc.items.reduce((a, i) => a + String(i.str || '').replace(/\s/g, '').length, 0); } catch (e) { row.textError = String(e && e.message || e).slice(0, 80); }
        try {
          const vp = page.getViewport({ scale: 0.4 }), cv = document.createElement('canvas');
          await engine.renderPageToCanvas(page, cv, vp, { outputScale: 1 }).promise;
          const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let inked = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) inked++;
          row.ink = Math.round(inked / (d.length / 4) * 10000) / 100; // % من البكسلات
        } catch (e) { row.renderError = String(e && e.message || e).slice(0, 80); }
        diag.samples.push(row);
      }
      return diag;
    } finally { engine.destroyDocument(doc); }
  }

  /**
   * @param input  مُدخل SelfEvalReport.make نفسه (نموذج + موارد + صور)
   * @param printer async (html) => Uint8Array   (Electron: electronAPI.printReportToPdf)
   * @param engine  PDFEngine
   */
  async function generate(input, printer, engine, onStep, maker) {
    const step = (m) => { if (onStep) onStep(m); };
    if (typeof SelfEvalHtml === 'undefined') throw err('LIB', 'مكوّن إنشاء PDF غير متاح. أعد تشغيل البرنامج.', 'lib');
    if (typeof printer !== 'function') throw err('NO_PRINTER', 'إنشاء PDF يتطلب تشغيل البرنامج المكتبي (محرك الطباعة غير متاح في هذا العرض). يمكنك تحميل نسخة Word.', 'printer');
    let tocPages = null, bytes = null, info = null, built = null;
    for (let pass = 0; pass < 3; pass++) {
      step(pass === 0 ? 'جاري تجهيز صفحات التقرير...' : 'جاري ترقيم الفهرس...');
      built = SelfEvalHtml.build(input, { tocPages, maker });
      if (built.unknown.length) throw err('UNSUPPORTED', 'تعذر تنسيق جزء من التقرير في PDF (' + built.unknown.slice(0, 3).join('، ') + ').', 'html', { unknown: built.unknown });
      try { bytes = await printer(built.html); } catch (e) { if (e && !e.stage) e.stage = 'print'; throw e; }
      try { info = await inspect(bytes, engine, built.tocEntries.length); } catch (e) { throw err('BAD_FILE', 'تعذر فتح ملف PDF الناتج للتحقق منه.', 'open', { message: String(e && e.message || e).slice(0, 120), bytes: bytes && bytes.length }); }
      const same = tocPages && info.tocPages && tocPages.every((v, i) => v === info.tocPages[i]);
      if (!info.tocPages || same) break;
      tocPages = info.tocPages;
    }
    // تحقق نهائي من الملف الناتج (كل فشل يُسجَّل بمرحلته)
    const head = String.fromCharCode.apply(null, bytes.subarray(0, 5));
    const tail = String.fromCharCode.apply(null, bytes.subarray(Math.max(0, bytes.length - 1100)));
    if (head !== '%PDF-' || tail.indexOf('%%EOF') < 0) throw err('BAD_FILE', 'الملف الناتج ليس PDF سليمًا.', 'structure', { bytes: bytes.length, head, eof: tail.indexOf('%%EOF') >= 0 });
    if (bytes.length < MIN_BYTES) throw err('BAD_FILE', 'ملف PDF الناتج صغير جدًا ويبدو فارغًا.', 'structure', { bytes: bytes.length });
    if (!info.pages || info.pages < 3) throw err('BAD_FILE', 'ملف PDF الناتج ناقص الصفحات.', 'pages', { pages: info.pages });
    step('جاري التحقق من محتوى الملف...');
    let diag;
    try { diag = await verifyContent(bytes, engine); } catch (e) { throw err('BAD_FILE', 'تعذر فتح ملف PDF الناتج للتحقق منه.', 'open', { message: String(e && e.message || e).slice(0, 120) }); }
    const blank = diag.samples.filter((r) => !r.renderError && r.ink < 0.05).map((r) => r.page);
    const renderFail = diag.samples.filter((r) => r.renderError).length === diag.samples.length;
    const glyphOps = diag.samples.reduce((a, r) => a + r.glyphOps, 0), textChars = diag.samples.reduce((a, r) => a + r.textChars, 0);
    diag.verdict = { blank, glyphOps, textChars, tocNumbered: !!(tocPages && info.tocPages) };
    if (blank.length) throw err('BAD_FILE', 'ملف PDF الناتج يحوي صفحات فارغة. أعد المحاولة.', 'content-blank', diag);
    if (!renderFail && glyphOps === 0 && textChars === 0) throw err('BAD_FILE', 'ملف PDF لا يحتوي نصًا (صفحات مصوّرة فقط).', 'content-no-text', diag);
    if (textChars === 0) console.warn('[SelfEvalPdf] الملف سليم ويحوي نصًا مرسومًا لكن استخراج الحروف غير متاح بهذا الخط', diag); // تشخيص فقط
    return { data: bytes, pages: info.pages, tocNumbered: !!(tocPages && info.tocPages), summary: built.summary, diag };
  }

  return { generate, _inspect: inspect, _verify: verifyContent };
})();
if (typeof module === 'object' && module.exports) module.exports = SelfEvalPdf;

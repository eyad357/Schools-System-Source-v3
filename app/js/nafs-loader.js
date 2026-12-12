/* ════════════════════════════════════════════════════════════
   NafsLoader — تحميل مكوّنات «📊 تحليل نافس» عند الحاجة فقط (المرحلة 1 من تحسين الأداء).
   ────────────────────────────────────────────────────────────
   • مكوّنات نافس مستقلة تمامًا: المدخل الوحيد من بقية البرنامج هو NafsView.show() (انظر showNafs في index.html).
   • load(): يحمّل ملفات نافس مرة واحدة فقط بترتيب الاعتماديات (تسلسليًا: كل ملف بعد نجاح سابقه)، وتشترك كل الاستدعاءات
     المتزامنة والمتكررة في وعد واحد؛ عند الفشل يُفرَّغ الوعد (وتُزال وسوم السكربت الفاشلة) لتمكين إعادة المحاولة.
   • ensureFonts(): ملف الخطوط المضمّنة (≈160KB) لا يلزم إلا عند إنشاء PDF (المعاينة تستخدم fonts:false).
   • الملفات المشتركة مع أقسام أخرى (pdf-engine وreport-pdf وdocx.bundle ...) تبقى كما هي في index.html.
   ════════════════════════════════════════════════════════════ */
var NafsLoader = (function () {
  'use strict';
  // الترتيب = ترتيب الاعتماديات: extract ← analysis ← tabs/report ← report-html ← pdf ← view
  // كل ملف يُحمَّل بعد نجاح سابقه (تسلسلي): فشل ملف يوقف الباقي فلا يُنفَّذ ملف يعتمد على ما لم يُحمَّل،
  // وإعادة المحاولة تتخطى ما حُمّل فعلًا (فحص الاسم العام) فلا يُعاد تعريف const/var.
  const CORE = [['js/nafs-extract.js', 'NafsExtract'], ['js/nafs-analysis.js', 'NafsAnalysis'], ['js/nafs-image.js', 'NafsImage'], ['js/nafs-tabs.js', 'NafsTabs'], ['js/nafs-report.js', 'NafsReport'], ['js/nafs-report-html.js', 'NafsReportHtml'], ['js/nafs-pdf.js', 'NafsPdf'], ['js/nafs-view.js', 'NafsView']];
  const FONTS = [['js/nafs-report-fonts.js', 'NafsReportFonts']];
  const state = { core: null, fonts: null, requests: 0 };

  // فحص وجود الاسم العام دون eval (سياسة CSP لا تسمح به). NafsView/NafsPdf معرّفان بـ const/var في نطاق عام لا خاصية window.
  const IS_DEFINED = {
    NafsExtract: () => typeof NafsExtract !== 'undefined', NafsAnalysis: () => typeof NafsAnalysis !== 'undefined', NafsImage: () => typeof NafsImage !== 'undefined',
    NafsTabs: () => typeof NafsTabs !== 'undefined', NafsReport: () => typeof NafsReport !== 'undefined',
    NafsReportHtml: () => typeof NafsReportHtml !== 'undefined', NafsPdf: () => typeof NafsPdf !== 'undefined',
    NafsView: () => typeof NafsView !== 'undefined', NafsReportFonts: () => typeof NafsReportFonts !== 'undefined',
  };
  function defined(name) { return IS_DEFINED[name](); }
  function one(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => { try { s.remove(); } catch (_) { /* ignore */ } reject(new Error('تعذر تحميل ' + src)); };
      state.requests++; document.head.appendChild(s);
    });
  }
  async function inject(list) {
    for (const [src, global] of list) { if (!defined(global)) await one(src); }
  }

  function load() {
    if (!state.core) state.core = inject(CORE).catch((e) => { state.core = null; throw e; });
    return state.core;
  }
  function ensureFonts() {
    if (!state.fonts) state.fonts = inject(FONTS).catch((e) => { state.fonts = null; throw e; });
    return state.fonts;
  }
  return { load, ensureFonts, _requests: () => state.requests };
})();

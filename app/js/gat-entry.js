/* ════════════════════════════════════════════════════════════
   GatEntry — محمِّل قسم «📊 تحليل بطاقة القدرات والتحصيلي» (قسم مستقل في القائمة الجانبية)
   ────────────────────────────────────────────────────────────
   • المدخل الوحيد من index.html: showGat() ← GatEntry.show(). لا يلمس واجهة نافس ولا يضيف شيئًا داخلها.
   • الملفات الثقيلة (استخراج/تحليل/تقارير/واجهة + أنماط) لا تُحمَّل إلا عند أول فتح للقسم، مرة واحدة.
     تُحمَّل معها مكوّنات NafsLoader لاعتماد أدوات قراءة الرسوم المشتركة (NafsExtract) وخط التقارير عند تصدير PDF؛
     ولا تُستدعى واجهة نافس ولا /api/nafs ولا تُقرأ حالتها.
   • فشل التحميل يُعرض كرسالة داخل القسم ويمكن إعادة المحاولة بإعادة فتحه.
   ════════════════════════════════════════════════════════════ */
var GatEntry = (function () {
  'use strict';
  const FILES = [['js/gat-extract.js', 'GatExtract'], ['js/gat-analysis.js', 'GatAnalysis'], ['js/gat-report-html.js', 'GatReportHtml'], ['js/gat-report-docx.js', 'GatReportDocx'], ['js/gat-view.js', 'GatView']];
  const IS = { GatExtract: () => typeof GatExtract !== 'undefined', GatAnalysis: () => typeof GatAnalysis !== 'undefined', GatReportHtml: () => typeof GatReportHtml !== 'undefined', GatReportDocx: () => typeof GatReportDocx !== 'undefined', GatView: () => typeof GatView !== 'undefined' };
  let loading = null;
  function addScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script'); s.src = src; s.onload = () => resolve();
      s.onerror = () => { try { s.remove(); } catch (_) { /* ignore */ } reject(new Error('تعذر تحميل ' + src)); };
      document.head.appendChild(s);
    });
  }
  function addCss() {
    if (document.getElementById('gat-css')) return;
    const l = document.createElement('link'); l.id = 'gat-css'; l.rel = 'stylesheet'; l.href = 'css/gat.css'; document.head.appendChild(l);
  }
  function load() {
    if (!loading) {
      loading = (async () => {
        addCss();
        if (typeof NafsLoader === 'undefined') throw new Error('مكوّن القراءة المشترك غير متاح');
        await NafsLoader.load();
        for (const [src, g] of FILES) { if (!IS[g]()) await addScript(src); }
      })().catch((e) => { loading = null; throw e; });
    }
    return loading;
  }
  /** يعرض القسم داخل العنصر المعطى. يُرجع وعدًا يُرفض عند فشل التحميل (والمستدعي يعرض الرسالة). */
  async function show(el) {
    if (el && !el.firstChild) el.innerHTML = '<div class="gat-page"><div class="gat-loading" role="status"><div class="spin" aria-hidden="true"></div><h3>جاري تحميل الأداة...</h3></div></div>';
    await load();
    GatView.show();
  }
  return { show, _load: load };
})();

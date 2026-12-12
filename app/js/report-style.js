/* ════════════════════════════════════════════════════════════
   ReportStyle — نظام موحّد لألوان وأحجام النصوص في كل ما يصدّره البرنامج (Word / PDF / PowerPoint)
   ────────────────────────────────────────────────────────────
   السبب الجذري الذي عالجه: كل مُخرِج كان يعرّف رماده الثانوي بنفسه (5D6B7E وما شابهه ≈ 5.4:1) ويطبّق ألوان
   الحالات الوسطى (أخضر/أزرق/برتقالي ≈ 3.9–4.8:1) على نصوص صغيرة، فتظهر البيانات التعريفية والتسميات والملاحظات باهتة.
   هنا: ثلاث درجات نص (أساسي/ثانوي/مساند) بتباين ≥ 7:1 على الأبيض، ودالة legible() التي تُغمّق الألوان
   المتوسطة فقط (لا تمس الأبيض/الفاتح المخصص للخلفيات الداكنة ولا الألوان الداكنة أصلًا) حتى يبلغ النص تباينًا مقروءًا.
   لا يغيّر أي محتوى أو قيمة. بلا اعتماد على DOM.
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReportStyle = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const INK = '1B2B3F';      // نص أساسي
  const SECOND = '3A495E';   // نص ثانوي (تسميات، بيانات تعريفية) — تباين ≈ 9:1
  const MUTE = '4A596C';     // نص مساند صغير (ملاحظات، مصادر، تذييلات) — تباين ≈ 7:1
  const MIN_RATIO = 6;       // أدنى تباين للنص المتوسط اللون على الأبيض بعد المعالجة

  const chan = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const parse = (h) => { h = String(h || '').replace('#', ''); return /^[0-9a-fA-F]{6}$/.test(h) ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null; };
  const lum = (rgb) => 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
  const hex = (rgb) => rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  /** نسبة التباين مع الأبيض. */
  function contrast(h) { const r = parse(h); return r ? 1.05 / (lum(r) + 0.05) : null; }
  /**
   * لون نص مقروء على خلفية بيضاء/فاتحة. الألوان الفاتحة (نص فاتح على خلفية داكنة) والداكنة بالفعل تُعاد كما هي؛
   * اللون المتوسط يُغمَّق بخلطه تدريجيًا مع الأسود (مع بقاء درجته اللونية) حتى يبلغ minRatio.
   */
  function legible(h, minRatio) {
    const rgb = parse(h); if (!rgb) return h;
    const L = lum(rgb); if (L > 0.4) return String(h).replace('#', '').toUpperCase();   // لون للنص فوق خلفية داكنة
    const want = minRatio || MIN_RATIO; if (1.05 / (L + 0.05) >= want) return String(h).replace('#', '').toUpperCase();
    for (let k = 1; k <= 40; k++) { const t = k / 40, out = rgb.map((v) => v * (1 - t)); if (1.05 / (lum(out) + 0.05) >= want) return hex(out); }
    return INK;
  }
  /** أحجام دنيا للطباعة (نقطة): لا تُستعمل نصوص مقروءة أصغر منها. */
  const MIN_PT = { body: 10, small: 9, tiny: 8.5 };
  return { INK, SECOND, MUTE, MIN_RATIO, MIN_PT, contrast, legible };
});

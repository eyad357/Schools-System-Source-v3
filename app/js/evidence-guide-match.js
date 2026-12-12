/* ════════════════════════════════════════════════════════════
   مطابقة مؤشر البرنامج مع مؤشر «دليل ربط المؤشرات بالوثائق والسجلات والشواهد»
   ────────────────────────────────────────────────────────────
   لا يكفي تطابق الرمز: بعض أنواع المدارس (الطفولة المبكرة / التربية الخاصة)
   تستعمل الرمز نفسه لمؤشر مختلف. لذلك لا يُربط الدليل إلا إذا تطابق الرمز
   ونصّ المؤشر معًا. دالة نقية بلا اعتماد على المتصفح (تُستعمل أيضًا في الاختبارات).
   النتيجة:
     confirmed — الرمز مفتاح أساسي، وصاحب الرمز في الدليل هو الأقرب نصًّا بين كل مؤشرات الدليل
                 (انظر opts.peers). مطابق تمامًا، أو اختلاف صياغة محدود. أما إن كان مؤشر آخر في
                 الدليل أقرب أو مساويًا (مثل «القراءة» ← «الرياضيات» بنفس الرمز) فلا يُربط.
     review    — تشابه جزئي (60% فأكثر من كلمات الأقصر): لا يُربط تلقائيًا ويحتاج مراجعة
     mismatch  — الرمز موجود في الدليل لكن لمؤشر مختلف: لا يُربط
     none      — الرمز غير موجود في الدليل
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EvidenceGuideMatch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONFIRM_RATIO = 1;
  const REVIEW_RATIO = 0.6;
  const MIN_TOKENS = 4;

  function normalize(s) {
    return String(s == null ? '' : s)
      .replace(/[ً-ٰٟـ]/g, '')          // تشكيل + تطويل
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[،؛,.:;()\[\]«»"'“”‘’\-–—\/…!؟?]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function tokens(s) {
    return normalize(s).split(' ').filter(Boolean).map((w) => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w));
  }
  // طول أطول تتابع جزئي مشترك للكلمات (بالترتيب)
  function lcs(a, b) {
    const m = a.length, n = b.length;
    let prev = new Array(n + 1).fill(0);
    for (let i = 1; i <= m; i++) {
      const cur = new Array(n + 1).fill(0);
      for (let j = 1; j <= n; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      prev = cur;
    }
    return prev[n];
  }
  /** نسبة التطابق = طول التتابع المشترك ÷ طول النص الأقصر. */
  function similarity(a, b) {
    const ta = tokens(a), tb = tokens(b);
    if (!ta.length || !tb.length) return { ratio: 0, shortest: Math.min(ta.length, tb.length), exact: false };
    const exact = ta.join(' ') === tb.join(' ');
    const shortest = Math.min(ta.length, tb.length);
    return { ratio: lcs(ta, tb) / shortest, shortest, exact };
  }
  /**
   * @param {string|null} appText   نص المؤشر في البرنامج
   * @param {object|null} entry     مدخل الدليل لنفس الرمز (أو null)
   * @param {{strict?:boolean, peers?:object[]}} [opts]
   *   peers = جميع مؤشرات الدليل (كل منها {code,text}). عند توفرها يصبح الرمز هو المفتاح الأساسي
   *   ويُتحقق من السياق: يُؤكَّد الربط إذا كان مؤشر الدليل صاحب الرمز هو الأقرب نصًّا إلى مؤشر البرنامج
   *   بين كل مؤشرات الدليل (لا يوجد مؤشر آخر بنسبة مساوية أو أعلى) وبنسبة ≥ 60% — فاختلاف الصياغة
   *   المحدود (إضافة/حذف/استبدال كلمات) لا يمنع الربط، ولا يُربط المؤشر بمحتوى مؤشر آخر.
   *   عند غيابها يُستعمل السلوك المحافظ القديم (strict = مطابقة تامة/تتابع كلمات فقط).
   */
  function matchIndicator(appText, entry, opts) {
    if (!entry) return { status: 'none', method: null, ratio: 0 };
    if (!appText) return { status: 'review', method: null, ratio: 0 };
    const s = similarity(appText, entry.text);
    if (s.exact) return { status: 'confirmed', method: 'exact', ratio: 1 };
    const peers = opts && Array.isArray(opts.peers) ? opts.peers : null;
    if (peers) {
      if (s.shortest < MIN_TOKENS || s.ratio < REVIEW_RATIO) return { status: 'mismatch', method: null, ratio: s.ratio };
      let rival = null;
      for (const p of peers) {
        if (!p || p.code === entry.code || !p.text) continue;
        const r = similarity(appText, p.text);
        if (r.shortest >= MIN_TOKENS && r.ratio >= s.ratio && (!rival || r.ratio > rival.ratio)) rival = { code: p.code, ratio: r.ratio };
      }
      // مؤشر آخر في الدليل يشبه مؤشر البرنامج أكثر (أو بالقدر نفسه): الرمز وحده لا يكفي، فلا يُربط
      if (rival) return { status: 'review', method: 'ambiguous', ratio: s.ratio, rival };
      return { status: 'confirmed', method: s.ratio >= CONFIRM_RATIO ? 'subsequence' : 'code-context', ratio: s.ratio };
    }
    if (s.shortest >= MIN_TOKENS && s.ratio >= CONFIRM_RATIO) {
      return opts && opts.strict ? { status: 'review', method: 'subsequence', ratio: s.ratio }
                                 : { status: 'confirmed', method: 'subsequence', ratio: s.ratio };
    }
    if (s.shortest >= MIN_TOKENS && s.ratio >= REVIEW_RATIO) return { status: 'review', method: 'partial', ratio: s.ratio };
    return { status: 'mismatch', method: null, ratio: s.ratio };
  }
  return { normalize, tokens, similarity, matchIndicator, CONFIRM_RATIO, REVIEW_RATIO, MIN_TOKENS };
});

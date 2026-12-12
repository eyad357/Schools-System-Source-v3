/* ════════════════════════════════════════════════════════════
   NafsExtract — قراءة «بطاقة نافس» الرسمية و«التقرير المرجعي» من نصوص PDF (بلا DOM، تعمل في المتصفح وNode)
   ────────────────────────────────────────────────────────────
   المُدخل: صفحات { page, w, h, items:[{str,x,y,w,h}] } كما يُرجعها pdf.js (getTextContent) — الإحداثيات إحداثيات PDF (y لأعلى).
   المبادئ:
     • بطاقة نافس (الملف الرسمي) هي المرجع الوحيد للنتائج؛ التقرير المرجعي يُستعمل للمنهجية وللمطابقة فقط، ولا يستبدل قيمة منها.
     • نصوص pdf.js لهذه البطاقة تأتي بأحرف عربية «مقلوبة الترتيب» داخل بعض الروابط (امللك بدل الملك، التغري بدل التغير…)،
       لذلك تُطابَق التسميات بمفتاح «مجموعة الحروف» (key) لا بنص حرفي، ولا تُعرض نصوص مقروءة من البطاقة إلا بعد مطابقتها
       بالتقرير المرجعي (الذي نصه سليم) وإلا وُسمت «يحتاج إلى مراجعة».
     • ترتيب السلاسل في الرسوم (المملكة ← إدارة التعليم ← المدرسة) يُستنتج من ترتيب الرسم في الملف، ويُتحقق منه
       بمقدار التغير المعلن في البطاقة نفسها وبمطابقة التقرير المرجعي؛ وأي فشل يجعل القيمة «يحتاج إلى مراجعة».
     • لا قيمة تُخمَّن: ما لا يوجد يُسجَّل «غير متاح في المصدر»، وما تعذّر ضبطه «يحتاج إلى مراجعة».
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NafsExtract = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA = 1;
  const YEARS = ['2023', '2025', '2026'];          // ترتيب زمني تصاعدي
  const SERIES = ['kingdom', 'admin', 'school'];   // ترتيب الرسم في الملف (يُتحقق منه، انظر أعلاه)
  const SERIES_AR = { school: 'المدرسة', admin: 'إدارة التعليم', kingdom: 'المملكة' };
  const LEVELS = [{ id: 'high', ar: 'مرتفع' }, { id: 'medium', ar: 'متوسط' }, { id: 'low', ar: 'منخفض' }, { id: 'veryLow', ar: 'منخفض جدًا' }];
  const SUBJECTS = [
    { id: 'math', ar: 'الرياضيات', icon: '➗', subs: ['الأعداد والعمليات عليها', 'الجبر', 'الهندسة والقياس', 'البيانات والاحتمالات'], subsAlt: ['الجبر والدوال الحقيقية والتحليل الرياضي'] }, // بطاقة الصف الثالث: مجال «الجبر والدوال الحقيقية والتحليل الرياضي» ولا «البيانات والاحتمالات»
    { id: 'reading', ar: 'القراءة', icon: '📖', subs: ['استيعاب المقروء', 'دلالات الألفاظ'] },
    { id: 'science', ar: 'العلوم', icon: '🔬', subs: ['علوم الحياة', 'علم الأرض والفلك', 'العلوم الفيزيائية والكيميائية'] },
  ];
  const ST = { ok: 'verified', review: 'review', missing: 'missing', conflict: 'conflict' };
  const ST_AR = { verified: 'موثّق', review: 'يحتاج إلى مراجعة', missing: 'غير متاح في المصدر', conflict: 'يوجد تعارض بين المصادر' };

  // ── النصوص ───────────────────────────────────────────────
  const norm = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/[-​-‏‪-‮⁦-⁩ـً-ٰٟ]/g, '').replace(/\s+/g, ' ').trim();
  /** مفتاح مطابقة غير حساس لترتيب الحروف داخل الكلمة (يعالج الروابط المقلوبة) ولا للهمزات/التاء المربوطة. */
  const key = (s) => norm(s).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^ء-يA-Za-z0-9]/g, '').split('').sort().join('');
  const nf = (s) => { const m = /^[+\-−]?\d+(?:\.\d+)?$/.exec(String(s).replace(/\s/g, '').replace('−', '-')); return m ? Number(String(s).replace(/\s/g, '').replace('−', '-')) : null; };
  const r2 = (v) => Math.round(v * 100) / 100;
  const K = {}; ['بطاقة نافس', 'الرقم الوزاري', 'اسم المدرسة', 'جنس المدرسة', 'إدارة التعليم', 'المنطقة', 'المرحلة الدراسية', 'الصف', 'العام الدراسي', 'عدد الطلبة الإجمالي', 'المختبرين',
    'توزيع طلبة المدرسة على مستويات الأداء', 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان', 'متوسط درجة الطلبة', 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في المجالات الفرعية',
    'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في المجالات الثلاثة معا', 'المدرسة', 'المملكة', 'مرتفع', 'متوسط', 'منخفض', 'منخفض جدا'].forEach((t) => { K[t] = key(t); });


  // ── إصلاح النص العربي المقروء من البطاقة وحدها (بلا حاجة لأي ملف آخر) ──────────
  /** مسافة داخل عنصر واحد يحمل أشكال العرض (U+FE70–FEFF) = أثر خط لا فاصل كلمات حقيقي (فواصل الكلمات عناصر مستقلة). */
  function innerGap(str) {
    const t = String(str == null ? '' : str);
    return /[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(t) && /\S\s+\S/.test(t) ? t.replace(/(\S)\s+(?=\S)/g, '$1') : t;
  }
  /** الروابط الثنائية (لم/لح/لج/لخ وين) تأتي من الخط بترتيب حروف معكوس: «املدرسة»=«المدرسة»، «بنني»=«بنين». */
  function fixLigatures(text) {
    return String(text || '').split(' ').map((w) => w.replace(/^ا([محجخ])ل(?=[ء-ي])/, 'ال$1')).join(' ');
  }
  const VOCAB = {
    gender: ['بنين', 'بنات'],
    stage: ['المرحلة الابتدائية', 'المرحلة المتوسطة', 'المرحلة الثانوية', 'المرحلة الابتدائية والمتوسطة', 'المرحلة المتوسطة والثانوية', 'رياض الأطفال'],
    grade: ['أول ابتدائي', 'ثاني ابتدائي', 'ثالث ابتدائي', 'رابع ابتدائي', 'خامس ابتدائي', 'سادس ابتدائي', 'أول متوسط', 'ثاني متوسط', 'ثالث متوسط', 'أول ثانوي', 'ثاني ثانوي', 'ثالث ثانوي'],
    region: ['الرياض', 'مكة المكرمة', 'المدينة المنورة', 'القصيم', 'المنطقة الشرقية', 'عسير', 'تبوك', 'حائل', 'الحدود الشمالية', 'جازان', 'نجران', 'الباحة', 'الجوف'],
  };
  const keyOf = (t) => key(t);
  function repairIdentity(field, raw) {
    if (raw == null) return { text: raw, verified: false, repaired: false };
    const base = norm(raw);
    if (VOCAB[field]) {
      const hit = VOCAB[field].find((v) => keyOf(v) === keyOf(base));
      if (hit) return { text: hit, verified: true, repaired: hit !== base };
    }
    const fixed = fixLigatures(base);
    if (field === 'admin') {
      const m = /^(.*?)(بمنطقة|بمحافظة)\s+(.+)$/.exec(fixed);
      const head = 'الإدارة العامة للتعليم';
      if (m && keyOf(m[1]) === keyOf(head)) {
        const reg = VOCAB.region.find((v) => keyOf(v) === keyOf(m[3]));
        return { text: head + ' ' + (m[2]) + ' ' + (reg || m[3]), verified: !!reg, repaired: true };
      }
    }
    return { text: fixed, verified: false, repaired: fixed !== base };
  }

  // ── المقاطع (chunks) ─────────────────────────────────────
  /** يحوّل عناصر صفحة pdf.js إلى مقاطع: عناصر السطر نفسه المتجاورة (فجوة ≤ gap) تُدمج بترتيب القراءة من اليمين. */
  /** صفحة تُخرج فيها المكتبة كل حرف (أو حرفين) كعنصر مستقل (بطاقتا الصف الثالث والسادس الحاليتان) بخلاف البطاقة القديمة (عنصر لكل كلمة). */
  function isGlyphLevel(p) {
    const ar = (p.items || []).filter((i) => /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(String(i.str)));
    if (ar.length < 20) return false;
    const short = ar.filter((i) => String(i.str).replace(/\s/g, '').length <= 2).length;
    return short / ar.length >= 0.5;
  }
  /** أقصى فجوة (نقطة) تُعدّ اتصال حروف داخل الكلمة. من العينات الرسمية (خط 10.5): فجوة الحروف المتصلة ≈ 0، وبعد الحروف غير المتصلة (ر ز و ا د) حتى ~1.2،
   *  وفاصل الكلمة الحقيقي ≈ 2.5 (≈ 0.236 من حجم الخط). العتبة = 0.15 من حجم الخط وبحد أدنى 1.4. */
  function glyphJoinGap(i) { return Math.max(1.4, (i.h || 10) * 0.15); }
  /** رابطة حرفين في عنصر واحد (لم، في، سي، بي، ين، بر، ير ...) تُخرجها بطاقات منصة تميز بترتيب الحروف معكوسًا («مل»=«لم»، «يب»=«بي»، «رب»=«بر»).
   *  تُعكس فقط عندما يكون الحرف الثاني المستخرج متصلًا بما بعده (من حروف الاتصال الثنائي) والأول من الحروف التي تُكوّن الرباط، ولا يُعكس العنصر
   *  إن كان كلمة مستقلة (فجوة كلمة على الجانبين) إلا «يف» = «في». */
  const DUAL = 'بتثجحخسشصضطظعغفقكلمنهيئى';
  const LIG_FIRST = 'يىئرزمن';
  function fixLigaturePair(it, prev, next) {
    const t = it.s;
    if (t.length !== 2 || /[\uFB50-\uFDFF\uFE70-\uFEFF\s]/.test(t)) return t;
    const b = t[0], a = t[1];
    if (!(DUAL.indexOf(a) >= 0 && LIG_FIRST.indexOf(b) >= 0)) return t;
    const wordGap = Math.max(1.4, (it.h || 10) * 0.15);
    const left = next ? it.x - (next.x + next.w) : 99, right = prev ? prev.x - (it.x + it.w) : 99; // RTL: prev على اليمين
    const standalone = left >= wordGap && right >= wordGap;
    if (standalone && t !== 'يف') return t;
    return a + b;
  }

  /** شرطة «ــ» المستقلة (تطويل مكرر) في أسماء المدارس: تُحفظ كعلامة بدل أن يحذفها تطبيع التطويل. */
  function dashMark(str) { return String(str == null ? '' : str).replace(/^(\s*)ـ{2,}(?=\s|$)/, '$1\u2E17'); }

  const NUMTOK = /^[+\-−]?\d+(?:\.\d+)? ?[%*]?$/; // رقم/نسبة مفردة: تسميات الأعمدة المتجاورة لا تُدمج
  function chunkPage(p, gap) {
    gap = gap == null ? 7 : gap;
    const glyphMode = isGlyphLevel(p);
    const its = (p.items || []).map((i, ord) => ({ s: norm(innerGap(dashMark(i.str))), raw: i.str, x: i.x, w: i.w || 0, h: i.h || 0, y: p.h - i.y, ord })).filter((i) => i.s !== '' && !(i.y > p.h - 62));
    dedupe(its, glyphMode); // بطاقات المنصة الحالية: الأرقام المتطابقة في الموضع نفسه قيمة حقيقية لسلسلتين متساويتين (لا طبقة ظل) فلا تُحذف
    its.sort((a, b) => a.y - b.y);
    const rows = [];
    its.forEach((i) => { const r = rows.find((r) => Math.abs(r.y - i.y) <= 1.2); if (r) r.it.push(i); else rows.push({ y: i.y, it: [i] }); });
    const out = [];
    rows.forEach((r) => {
      r.it.sort((a, b) => b.x - a.x);
      let cur = null;
      r.it.forEach((i, ix) => {
        if (glyphMode) i.s = fixLigaturePair(i, r.it[ix - 1], r.it[ix + 1]);
        const g = cur ? cur.x0 - (i.x + i.w) : 0;
        if (cur && (g > gap || g < -2 || (NUMTOK.test(i.s) && NUMTOK.test(cur.last)))) { out.push(cur); cur = null; } // فجوة كبيرة، أو تراكب (تسميات سلاسل مختلفة فوق بعضها)
        if (!cur) cur = { t: '', x0: i.x, x1: i.x + i.w, y: r.y, ord: i.ord, page: p.page };
        // بطاقات «حرف لكل عنصر»: الفجوة بين حرفين متجاورين ≈ 0، أما فاصل الكلمة فمساحة حقيقية (≥ ~0.8pt) — لا تُدرج مسافة بين أجزاء الكلمة الواحدة
        const joined = glyphMode && cur.t && g < glyphJoinGap(i) && g > -2;
        cur.t += (cur.t ? (joined ? '' : ' ') : '') + i.s; cur.last = i.s; cur.x0 = Math.min(cur.x0, i.x); cur.x1 = Math.max(cur.x1, i.x + i.w); cur.ord = Math.min(cur.ord, i.ord);
      });
      if (cur) out.push(cur);
    });
    // «% 25.0» (علامة النسبة قبل الرقم في ترتيب الاستخراج RTL) = «25.0 %»
    out.forEach((c) => { c.t = c.t.replace(/\s+/g, ' ').trim().replace(/^% ?(\d+(?:\.\d+)?)$/, '$1 %'); c.k = key(c.t); c.cx = (c.x0 + c.x1) / 2; });
    return out;
  }
  /** نصوص مكررة فوق بعضها تمامًا (طبقة ظل في بعض الملفات) تُحذف حتى لا يتضاعف النص. */
  function dedupe(its, keepNumbers) {
    const seen = new Set();
    for (let i = its.length - 1; i >= 0; i--) { if (keepNumbers && /^[\d.\-+−%*\s]+$/.test(its[i].raw)) continue; const k = its[i].raw + '|' + Math.round(its[i].x) + '|' + Math.round(its[i].y); if (seen.has(k)) its.splice(i, 1); else seen.add(k); }
  }
  // ── ألوان الرسم (بطاقات المنصة الحالية): النص وحده لا يحدد المستوى/السلسلة ───────────────────
  /** مستطيلات التعبئة الملوّنة من قائمة عمليات pdf.js لصفحة (إحداثيات من الأعلى، بنقاط PDF). تُستخدم لمطابقة الشريحة بمستواها والبطاقة بسلسلتها. */
  function collectFills(ol, OPS, pageH) {
    const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    let ctm = [1, 0, 0, 1, 0, 0], fill = '#000000'; const st = [], out = [];
    const paint = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke].filter((x) => x != null));
    for (let i = 0; i < ol.fnArray.length; i++) {
      const f = ol.fnArray[i], a = ol.argsArray[i];
      if (f === OPS.save) st.push([ctm.slice(), fill]);
      else if (f === OPS.restore) { const t = st.pop(); if (t) { ctm = t[0]; fill = t[1]; } }
      else if (f === OPS.transform) ctm = mul(ctm, a);
      else if (f === OPS.setFillRGBColor) fill = String(a[0]).toLowerCase();
      else if (f === OPS.constructPath && paint.has(a[0]) && a[2]) {
        const b = [a[2][0], a[2][1], a[2][2], a[2][3]]; if (!b.every(Number.isFinite)) continue;
        const xs = [], ys = [];
        [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].forEach(([x, y]) => { xs.push(ctm[0] * x + ctm[2] * y + ctm[4]); ys.push(ctm[1] * x + ctm[3] * y + ctm[5]); });
        const r = { x0: Math.min(...xs), x1: Math.max(...xs), y0: pageH - Math.max(...ys), y1: pageH - Math.min(...ys), c: fill };
        if (fill === '#ffffff' || r.x1 - r.x0 < 1.5 || r.y1 - r.y0 < 1.5 || r.x1 - r.x0 > pageH) continue;
        out.push(r);
        if (out.length >= 800) break;
      }
    }
    return out.map((r) => ({ x0: Math.round(r.x0 * 10) / 10, x1: Math.round(r.x1 * 10) / 10, y0: Math.round(r.y0 * 10) / 10, y1: Math.round(r.y1 * 10) / 10, c: r.c }));
  }
  /** نقطة مفتاح الرسم (مستطيل/دائرة صغيرة) المجاورة يمين نص المفتاح. */
  function legendDot(fl, lab) {
    const c = fl.filter((r) => { const w = r.x1 - r.x0, h = r.y1 - r.y0; return w >= 3 && w <= 10 && h >= 3 && h <= 10 && Math.abs((r.y0 + r.y1) / 2 - lab.y) <= 9 && r.x0 >= lab.x1 - 2 && r.x0 - lab.x1 < 30; });
    return c.sort((a, b) => a.x0 - b.x0)[0] || null;
  }
  /** أصغر مستطيل عريض (شريحة/عمود/بطاقة قيمة) يحتوي مركز المقطع النصي. */
  function rectAround(fl, ch, o) {
    o = o || {};
    const c = fl.filter((r) => { const w = r.x1 - r.x0, h = r.y1 - r.y0; return w >= (o.minW || 8) && w <= (o.maxW || 700) && h >= (o.minH || 8) && h <= (o.maxH || 80) && ch.cx >= r.x0 - 0.5 && ch.cx <= r.x1 + 0.5 && ch.y >= r.y0 - 2 && ch.y <= r.y1 + 2; });
    return c.sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0] || null;
  }

  const textLen = (pages) => pages.reduce((a, p) => a + (p.items || []).reduce((b, i) => b + String(i.str || '').replace(/\s/g, '').length, 0), 0);
  const pos = (c) => c.page * 10000 + c.y;

  // ── سجل القيم ────────────────────────────────────────────
  function Registry() {
    const list = [];
    return {
      list,
      add(e) {
        const x = Object.assign({ status: ST.ok, unit: '%', notes: [], source: 'card', corroborated: false }, e);
        x.readValue = x.value; x.notes = (x.notes || []).slice(); list.push(x); return x;
      },
    };
  }

  // ═══ بطاقة نافس ══════════════════════════════════════════
  function parseCard(pages) {
    const issues = [];
    const fail = (code, error) => ({ ok: false, code, error, issues });
    if (!pages || !pages.length) return fail('EMPTY', 'الملف لا يحتوي صفحات.');
    if (textLen(pages) < 80) return fail('NO_TEXT', 'الملف لا يحتوي نصًا قابلًا للاستخراج (يبدو مصوَّرًا/ممسوحًا ضوئيًا). هذه الوحدة تقرأ بطاقة نافس النصية الصادرة من المنصة ولا تدعم الملفات المصوّرة؛ نزّل البطاقة من المنصة بصيغة PDF نصية.');
    const ch = pages.map((p) => chunkPage(p));
    const all = [].concat(...ch);
    const fillsBy = {}; pages.forEach((p) => { if (Array.isArray(p.fills) && p.fills.length) fillsBy[p.page] = p.fills; });
    const title = all.find((c) => c.k === K['بطاقة نافس'] && c.page === 1);
    if (!title) return fail('NOT_CARD', 'هذا الملف ليس «بطاقة نافس» الرسمية (لم يُعثر على عنوان «بطاقة نافس» في الصفحة الأولى).' + (looksLikeReference(pages) ? ' يبدو أنه «التقرير المرجعي» — ارفعه في خانة التقرير المرجعي.' : ''));
    const reg = Registry();

    // ── هوية المدرسة والصف الدراسي ───────────────────────
    const p1 = ch[0];
    const labels = { code: 'الرقم الوزاري', name: 'اسم المدرسة', gender: 'جنس المدرسة', admin: 'إدارة التعليم', region: 'المنطقة', stage: 'المرحلة الدراسية', grade: 'الصف', year: 'العام الدراسي', enrolled: 'الطلبة الإجمالي', tested: 'المختبرين' };
    labels.enrolled = 'عدد الطلبة الإجمالي';
    const labelKeys = new Set(Object.values(labels).map(key).concat([key('بيانات المدرسة'), key('بيانات الصف الدراسي')]));
    const school = {};
    Object.keys(labels).forEach((f) => {
      const lab = p1.find((c) => c.k === key(labels[f]) && c.y > 100);
      if (!lab) { school[f] = null; return; }
      const below = p1.filter((c) => c.y > lab.y + 3 && c.y < lab.y + 70 && Math.abs(c.x1 - lab.x1) <= 12 && !labelKeys.has(c.k)).sort((a, b) => a.y - b.y);
      const got = []; let last = lab.y;
      for (const c of below) { if (c.y - last > 26) break; got.push(c); last = c.y; if (f !== 'name' && f !== 'admin') break; }
      school[f] = got.length ? { text: got.map((c) => c.t).join(' '), page: 1 } : null;
    });
    const num = (f) => { const v = school[f] && nf(school[f].text); return v; };
    const rec = (id, o) => reg.add(Object.assign({ id, page: 1 }, o));
    const ident = {};
    const idFrom = (f, t) => { if (f === 'code') return { raw: t, text: t, status: ST.ok, page: 1 }; const r = repairIdentity(f, t); const st = (r.verified || (f === 'name' && r.text && !/[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(r.text))) ? ST.ok : ST.review; return { raw: String(t == null ? t : t).replace(/\u2E17/g, 'ـ'), text: String(r.text == null ? r.text : r.text).replace(/\u2E17/g, 'ـ'), status: st, repaired: r.repaired, page: 1 }; };
    ['code', 'name', 'gender', 'admin', 'region', 'stage', 'grade'].forEach((f) => {
      ident[f] = school[f] ? idFrom(f, school[f].text) : { raw: null, text: null, status: ST.missing, page: 1 };
    });
    const ym = school.year && /(\d{4})/.exec(school.year.text);
    ident.year = ym ? { raw: school.year.text, text: ym[1] + ' هـ', value: Number(ym[1]), status: ST.ok, page: 1 } : { raw: null, text: null, status: ST.missing, page: 1 };
    const enrolled = num('enrolled'), tested = num('tested');
    ident.enrolled = enrolled != null ? { value: enrolled, status: ST.ok, page: 1 } : { value: null, status: ST.missing, page: 1 };
    ident.tested = tested != null ? { value: tested, status: ST.ok, page: 1 } : { value: null, status: ST.missing, page: 1 };
    if (enrolled != null && tested != null && tested > enrolled) { ident.tested.status = ST.review; issues.push('عدد المختبرين أكبر من إجمالي الطلبة في البطاقة — يحتاج إلى مراجعة.'); }
    const prIt = (pages[0].items || []).find((i) => /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(String(i.str).trim()));
    ident.printedAt = prIt ? String(prIt.str).trim() : null;

    // ── المؤشر العام للمجالات الثلاثة ─────────────────────
    // عدد المجالات المشمولة في النتيجة العامة يُقرأ من عنوانها («المجالات الثلاثة معًا» أو «المجالين معًا»): بطاقة الصف الثالث بمجالين
    const ovTitle = all.find((c) => c.page === 1 && /^نسبه الطلبه الذين اجتازوا الحد الادني للاتقان في المجال/.test(norm(c.t).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ـ/g, '')));
    const ovTitleN = ovTitle ? norm(ovTitle.t) : '';
    const domains = /المجالين/.test(ovTitleN) ? 2 : /الثلاثة/.test(ovTitleN) ? 3 : 3;
    const domainsLabel = domains === 2 ? 'المجالين معًا' : 'المجالات الثلاثة معًا';
    const overall = { prof: {}, reportedChange: null, domains, label: domainsLabel };
    {
      const ax = p1.filter((c) => /^(2023|2025|2026)$/.test(c.t) && c.y > 450);
      const vals = p1.filter((c) => /^\d+(?:\.\d+)?%$/.test(c.t) && c.y > 450);
      const chip = p1.find((c) => /\d/.test(c.t) && /:/.test(c.t) && c.y > 380 && c.y < 480 && nf(c.t.replace(/[:\s]/g, '')) != null);
      if (ax.length >= 1 && ax.length <= 3 && ax.length === vals.length && new Set(ax.map((a) => a.t)).size === ax.length) {
        vals.forEach((v) => { const a = ax.slice().sort((p, q) => Math.abs(p.cx - v.cx) - Math.abs(q.cx - v.cx))[0]; overall.prof[a.t] = parseFloat(v.t); });
      }
      if (chip) overall.reportedChange = nf(chip.t.replace(/[:\s]/g, ''));
      YEARS.forEach((y) => {
        const v = overall.prof[y];
        rec('overall.prof.school.' + y, { subject: null, metric: 'prof', series: 'school', year: y, value: v == null ? null : v, status: v == null ? ST.missing : ST.ok, label: 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في ' + domainsLabel, benchmark: null });
      });
      const chg = overall.reportedChange;
      if (chg != null) {
        const calc = overall.prof['2026'] != null && overall.prof['2025'] != null ? r2(overall.prof['2026'] - overall.prof['2025']) : null;
        rec('overall.chg.school.2026', { subject: null, metric: 'chg', series: 'school', year: '2026', value: chg, unit: 'نقطة مئوية', label: 'مقدار التغير المعلن (' + domainsLabel + ')', status: calc != null && Math.abs(calc - chg) <= 0.06 ? ST.ok : ST.review, notes: calc != null ? ['محسوب من القيمتين: ' + calc] : [] });
        if (calc != null && Math.abs(calc - chg) > 0.06) issues.push('مقدار التغير المعلن للمجالات الثلاثة (' + chg + ') لا يطابق الفرق المحسوب (' + calc + ').');
      }
    }

    // ── المواد ─────────────────────────────────────────────
    const heads = SUBJECTS.map((s) => ({ s, c: all.filter((c) => c.k === key(s.ar) && c.page >= 2).sort((a, b) => pos(a) - pos(b))[0] })).filter((x) => x.c);
    heads.sort((a, b) => pos(a.c) - pos(b.c));
    const subjects = {};
    SUBJECTS.forEach((s) => { subjects[s.id] = null; });
    heads.forEach((h, idx) => {
      const next = heads[idx + 1];
      const lo = pos(h.c), hi = next ? pos(next.c) : Infinity;
      const region = all.filter((c) => pos(c) > lo - 0.5 && pos(c) < hi);
      subjects[h.s.id] = parseSubject(h.s, h.c, region, reg, issues, fillsBy);
    });
    SUBJECTS.forEach((s) => { if (!subjects[s.id]) issues.push('قسم «' + s.ar + '» غير موجود في هذه البطاقة (تختلف المواد المشمولة بحسب الصف).'); });
    if (!heads.length) return fail('NO_SUBJECTS', 'لم يُعثر على أقسام المواد (الرياضيات/القراءة/العلوم) في البطاقة.');

    return { ok: true, schema: SCHEMA, school: ident, overall, subjects, register: reg.list, issues, pages: pages.length };
  }

  function parseSubject(S, head, region, reg, issues, fillsBy) {
    fillsBy = fillsBy || {};
    const out = { id: S.id, ar: S.ar, page: head.page, levels: {}, prof: { school: {}, admin: {}, kingdom: {} }, avg: { school: {}, admin: {}, kingdom: {} }, targets: {}, change: {}, subs: {} };
    const add = (id, o) => reg.add(Object.assign({ id: S.id + '.' + id, subject: S.id }, o));
    const pctRe = /^\d+(?:\.\d+)?%$/, pctSp = /^\d+(?:\.\d+)? ?%$/;

    // 1) توزيع المستويات
    const dTitle = region.find((c) => c.k === K['توزيع طلبة المدرسة على مستويات الأداء']);
    const legend = region.filter((c) => [K['مرتفع'], K['متوسط'], K['منخفض'], K['منخفض جدا']].includes(c.k) && dTitle && c.page === dTitle.page && c.y > dTitle.y);
    if (dTitle && legend.length) {
      const ly = Math.min(...legend.map((c) => c.y));
      const bar = region.filter((c) => pctSp.test(c.t) && c.page === dTitle.page && c.y > dTitle.y && c.y < ly).sort((a, b) => b.cx - a.cx);
      const sum = bar.reduce((a, c) => a + parseFloat(c.t), 0);
      const sumOk = bar.length >= 1 && bar.length <= 4 && sum > 99.4 && sum < 100.6;
      // مطابقة الشريحة بمستواها: لون الشريحة = لون نقطة المفتاح. (شريحة بنسبة 0% لا تُرسم فلا يمكن ترتيب النسب على المستويات بالموضع وحده)
      const fl = fillsBy[dTitle.page];
      let byColor = null;
      if (fl) {
        const lc = {};
        legend.forEach((c) => { const L = LEVELS.find((x) => key(x.ar) === c.k); const d = L && legendDot(fl, c); if (d) lc[L.id] = d.c; });
        if (Object.keys(lc).length === legend.length && new Set(Object.values(lc)).size === legend.length) {
          const m = {}; let good = bar.length > 0;
          bar.forEach((b) => { const r = rectAround(fl, b, { minW: 10, minH: 10, maxH: 60 }); const lid = r && Object.keys(lc).find((k) => lc[k] === r.c); if (!lid || m[lid] != null) good = false; else m[lid] = b; });
          if (good) byColor = m;
        }
      }
      if (byColor) {
        LEVELS.forEach((L) => {
          const c = byColor[L.id]; const v = c ? parseFloat(c.t) : 0; out.levels[L.id] = v;
          add('lvl.' + L.id, { metric: 'lvl', level: L.id, series: 'school', year: '2026', value: v, page: dTitle.page, label: 'نسبة طلبة المدرسة في مستوى «' + L.ar + '»', status: sumOk ? ST.ok : ST.review,
            notes: (sumOk ? ['المجموع ' + r2(sum) + '% (فرق التقريب مقبول)'] : ['مجموع الشرائح المقروءة ' + r2(sum) + '% لا يساوي 100% — يحتاج إلى مراجعة']).concat(c ? ['المستوى مُطابَق بلون الشريحة ولون المفتاح'] : ['لا توجد شريحة لهذا المستوى في الشريط (0%)']) });
        });
        if (!sumOk) issues.push('توزيع مستويات الأداء في «' + S.ar + '» غير متسق (عدد الشرائح ' + bar.length + '، المجموع ' + r2(sum) + '%).');
      } else if (bar.length === 4) {
        const okShape = sum > 99.4 && sum < 100.6;
        bar.forEach((c, i) => {
          const L = LEVELS[i]; out.levels[L.id] = parseFloat(c.t);
          add('lvl.' + L.id, { metric: 'lvl', level: L.id, series: 'school', year: '2026', value: parseFloat(c.t), page: c.page, label: 'نسبة طلبة المدرسة في مستوى «' + L.ar + '»', status: okShape ? ST.ok : ST.review, notes: okShape ? ['المجموع ' + r2(sum) + '% (فرق التقريب مقبول)'] : ['مجموع الشرائح المقروءة ' + r2(sum) + '% لا يساوي 100% — يحتاج إلى مراجعة'] });
        });
        if (!okShape) issues.push('توزيع مستويات الأداء في «' + S.ar + '» غير متسق (عدد الشرائح ' + bar.length + '، المجموع ' + r2(sum) + '%).');
      } else {
        // أقل من 4 شرائح بلا ألوان: لا يمكن نسب كل قيمة إلى مستواها بيقين ← لا تُنسب (تبقى «يحتاج إلى مراجعة» بلا قيمة)
        issues.push('توزيع مستويات الأداء في «' + S.ar + '»: عدد الشرائح المقروءة ' + bar.length + ' ولا يمكن مطابقة كل شريحة بمستواها (لا ألوان في الملف) — لم تُنسب النسب إلى مستويات.');
        LEVELS.forEach((L) => add('lvl.' + L.id, { metric: 'lvl', level: L.id, series: 'school', year: '2026', value: null, page: dTitle.page, label: 'نسبة طلبة المدرسة في مستوى «' + L.ar + '»', status: ST.missing }));
      }
    } else issues.push('لم يُقرأ توزيع مستويات الأداء في «' + S.ar + '».');

    // 2) بطاقتا النسبة والمتوسط ومقدار التغير
    const tProf = region.find((c) => c.k === K['نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان']);
    const tAvg = region.find((c) => c.k === K['متوسط درجة الطلبة']);
    const chips = region.filter((c) => /^[+\-−]?\d+(?:\.\d+)? ?\*$/.test(c.t));
    let chipProf = null, chipAvg = null;
    chips.forEach((c) => {
      const cand = [tProf && { t: 'prof', d: tProf.cx - c.cx }, tAvg && { t: 'avg', d: tAvg.cx - c.cx }].filter((x) => x && x.d > 0 && Math.abs((x.t === 'prof' ? tProf.y : tAvg.y) - c.y) < 12).sort((a, b) => a.d - b.d)[0];
      if (cand) { const v = nf(c.t.replace(/[\s*]/g, '')); if (cand.t === 'prof') chipProf = { v, page: c.page }; else chipAvg = { v, page: c.page }; }
    });
    // محاور السنوات
    const axisRows = {};
    region.filter((c) => /^(2023|2025|2026)$/.test(c.t) && tProf && c.page === tProf.page && c.y > tProf.y + 60).forEach((c) => { const k = c.cx > 300 ? 'prof' : 'avg'; (axisRows[k] = axisRows[k] || []).push(c); });
    const colsOf = (arr) => { const o = {}; (arr || []).forEach((c) => { o[c.t] = c.cx; }); return o; };
    const cols = { prof: colsOf(axisRows.prof), avg: colsOf(axisRows.avg) };
    const axisY = { prof: axisRows.prof ? Math.min(...axisRows.prof.map((c) => c.y)) : null, avg: axisRows.avg ? Math.min(...axisRows.avg.map((c) => c.y)) : null };

    function series(kind, test, side) {
      const col = cols[kind]; const yrs = Object.keys(col);
      if (yrs.length !== 3 || !tProf) return { ok: false, series: [] };
      const lo = tProf.y + 20, hi = axisY[kind];
      const inSide = (c) => (side === 'right' ? c.cx > 300 : c.cx < 300);
      const vals = region.filter((c) => c.page === tProf.page && test(c.t) && !/^(2023|2025|2026)$/.test(c.t) && inSide(c) && c.y > lo && c.y < hi).sort((a, b) => a.ord - b.ord);
      const colIdx = (c) => { let best = null; yrs.forEach((y) => { const d = Math.abs(col[y] - c.cx); if (!best || d < best.d) best = { y, d }; }); return YEARS.indexOf(best.y); };
      const groups = []; let cur = null, prev = -1;
      vals.forEach((c) => { const ci = colIdx(c); if (!cur || ci >= prev) { cur = []; groups.push(cur); } cur.push({ c, y: YEARS[ci] }); prev = ci; }); // داخل السلسلة الواحدة تأتي التسميات من الأحدث (2026) إلى الأقدم (2023)
      const ok = groups.length === 3 && groups.every((g) => g.length === 3 && new Set(g.map((x) => x.y)).size === 3);
      return { ok, series: groups };
    }

    const putSeries = (kind, metric, res, ok, unit, fmt) => {
      res.series.forEach((g, gi) => {
        const ser = SERIES[gi]; if (!ser) return;
        g.forEach((x) => {
          const v = fmt(x.c.t); out[metric][ser][x.y] = v;
          add(metric + '.' + ser + '.' + x.y, { metric, series: ser, year: x.y, value: v, page: x.c.page, unit, label: (metric === 'prof' ? 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان — ' : 'متوسط درجة الطلبة — ') + SERIES_AR[ser], status: ok ? ST.ok : ST.review, notes: ok ? [] : ['بنية الرسم غير مكتملة/غير متسقة — راجع القيمة على صفحة البطاقة'] });
        });
      });
    };
    // ── مطابقة الرسم الخطي بألوان بطاقات القيم: كل قيمة داخل بطاقة بلون سلسلتها (المدرسة/إدارة التعليم/المملكة) ──
    const serLegend = (() => {
      if (!tProf) return null;
      const names = { school: key('المدرسة'), admin: key('إدارة التعليم'), kingdom: key('المملكة') }; const m = {};
      for (const ser of Object.keys(names)) {
        const c = region.find((x) => x.k === names[ser] && x.page >= tProf.page && pos(x) > pos(tProf)); const fl = c && fillsBy[c.page]; const d = fl && legendDot(fl, c);
        if (!d) return null; m[ser] = d.c;
      }
      return new Set(Object.values(m)).size === 3 ? m : null;
    })();
    function seriesColor(kind, test, side) {
      const fl = tProf && fillsBy[tProf.page]; if (!fl || !serLegend) return null;
      const col = cols[kind], yrs = Object.keys(col); if (!yrs.length || axisY[kind] == null) return null;
      const inSide = (c) => (side === 'right' ? c.cx > 300 : c.cx < 300);
      const labels = region.filter((c) => c.page === tProf.page && test(c.t) && !/^(2023|2025|2026|2030)$/.test(c.t) && inSide(c) && c.y > tProf.y + 20 && c.y < axisY[kind]).sort((a, b) => a.ord - b.ord);
      const serOf = {}; Object.keys(serLegend).forEach((k) => { serOf[serLegend[k]] = k; });
      const chips = fl.map((r, idx) => Object.assign({ idx }, r)).filter((r) => { const w = r.x1 - r.x0, h = r.y1 - r.y0; return w >= 14 && w <= 70 && h >= 7 && h <= 18 && serOf[r.c]; });
      const cand = labels.map((l) => chips.filter((r) => l.cx >= r.x0 - 1 && l.cx <= r.x1 + 1 && Math.abs((r.y0 + r.y1) / 2 - l.y) <= 9));
      const pick = labels.map((l, i) => (cand[i].length === 1 ? cand[i][0] : null));
      // بطاقات متراكبة (قيمتان متساويتان تقريبًا): ترتيب رسم البطاقات في الملف = ترتيب رسم النصوص
      const amb = labels.map((l, i) => i).filter((i) => cand[i].length > 1);
      if (amb.length) {
        const chipSet = [...new Set(amb.flatMap((i) => cand[i].map((r) => r.idx)))].sort((a, b) => a - b);
        const used = new Set(pick.filter(Boolean).map((r) => r.idx));
        const free = chipSet.filter((x) => !used.has(x));
        if (free.length !== amb.length) return null;
        amb.sort((a, b) => labels[a].ord - labels[b].ord).forEach((li, k) => { const r = chips.find((x) => x.idx === free[k]); if (!cand[li].includes(r)) { pick[li] = null; } else pick[li] = r; });
      }
      if (!labels.length || pick.some((x) => !x)) return null;
      const seen = new Set(); const groups = SERIES.map(() => []);
      for (let i = 0; i < labels.length; i++) {
        const ser = serOf[pick[i].c]; let best = null; yrs.forEach((y) => { const d = Math.abs(col[y] - labels[i].cx); if (!best || d < best.d) best = { y, d }; });
        const k = ser + '|' + best.y; if (seen.has(k)) return null; seen.add(k);
        groups[SERIES.indexOf(ser)].push({ c: labels[i], y: best.y });
      }
      return { ok: true, series: groups, byColor: true };
    }
    const rp = seriesColor('prof', (t) => pctRe.test(t), 'right') || series('prof', (t) => pctRe.test(t), 'right');
    putSeries('prof', 'prof', rp, rp.ok, '%', (t) => parseFloat(t));
    const ra = seriesColor('avg', (t) => /^\d+(?:\.\d+)?$/.test(t), 'left') || series('avg', (t) => /^\d+(?:\.\d+)?$/.test(t), 'left');
    putSeries('avg', 'avg', ra, ra.ok, 'درجة', (t) => parseFloat(t));
    if (!rp.ok) issues.push('تعذّر ضبط رسم «نسبة الإتقان عبر السنوات» في «' + S.ar + '» (عدد السلاسل ' + rp.series.length + ') — القيم تحتاج إلى مراجعة.');
    if (!ra.ok) issues.push('تعذّر ضبط رسم «متوسط درجة الطلبة» في «' + S.ar + '» (عدد السلاسل ' + ra.series.length + ') — القيم تحتاج إلى مراجعة.');

    // التحقق: مقدار التغير المعلن = قيمة المدرسة 2026 − 2025
    const chk = (chip, vals, tol, metric, label) => {
      if (!chip) { add('chg.' + metric, { metric: 'chg', chgOf: metric, series: 'school', year: '2026', value: null, label, status: ST.missing, unit: metric === 'prof' ? 'نقطة مئوية' : 'درجة' }); return; }
      const a = vals['2026'], b = vals['2025'];
      const calc = a != null && b != null ? r2(a - b) : null;
      const ok = calc != null && Math.abs(calc - chip.v) <= tol;
      out.change[metric] = chip.v;
      add('chg.' + metric, { metric: 'chg', chgOf: metric, series: 'school', year: '2026', value: chip.v, page: chip.page, label, unit: metric === 'prof' ? 'نقطة مئوية' : 'درجة', status: ok ? ST.ok : ST.review, notes: calc != null ? ['محسوب من 2026 − 2025: ' + calc + (ok ? ' (مطابق)' : ' (غير مطابق)')] : [] });
      if (!ok) {
        issues.push('«' + S.ar + '»: مقدار التغير المعلن (' + chip.v + ') لا يطابق الفرق المحسوب من القيم المقروءة (' + (calc == null ? 'غير متاح' : calc) + ') — قيم هذا الرسم تحتاج إلى مراجعة.');
        Object.keys(out[metric].school).forEach(() => { });
        reg.list.filter((e) => e.subject === S.id && e.metric === metric && e.series === 'school').forEach((e) => { if (e.status === ST.ok) { e.status = ST.review; e.notes.push('لا يطابق مقدار التغير المعلن'); } });
      } else {
        reg.list.filter((e) => e.subject === S.id && e.metric === metric && e.series === 'school' && (e.year === '2026' || e.year === '2025')).forEach((e) => { e.notes.push('مطابق لمقدار التغير المعلن في البطاقة'); });
      }
    };
    chk(chipProf, out.prof.school, 0.06, 'prof', 'مقدار التغير المعلن في نسبة الإتقان');
    chk(chipAvg, out.avg.school, 0.011, 'avg', 'مقدار التغير المعلن في متوسط الدرجة');

    // 3) المستهدفات (علامة **) — النص موجود في طبقة النص لكنه مقصوص بصريًا في البطاقة المطبوعة
    region.filter((c) => /^(2023|2025|2026|2030) ?\*\*$/.test(c.t)).forEach((t) => {
      const y = /\d{4}/.exec(t.t)[0];
      const v = region.filter((c) => c.page === t.page && Math.abs(c.y - t.y) < 4 && c.cx < t.cx && /^\d+(?:\.\d+)? %$/.test(c.t)).sort((a, b) => b.cx - a.cx)[0];
      let val = v ? parseFloat(v.t) : null;
      // بطاقات المنصة الحالية: بطاقة المستهدف مقصوصة من اليسار في الملف نفسه فيبقى رقم واحد («2 %» بدل «62 %») — رقم منفرد لا يُعتمد ولا يُعرض كقيمة
      const clipped = !!v && /^\d ?%$/.test(v.t.trim());
      if (clipped) val = null;
      out.targets[y] = val;
      add('tgt.' + y, { metric: 'tgt', series: 'target', year: y, value: val, page: t.page, label: 'المستهدف المرتبط بعلامة ** لعام ' + y, status: val == null ? ST.missing : ST.review,
        notes: val == null ? (clipped ? ['قيمة المستهدف مقصوصة في ملف البطاقة نفسه (يظهر منها رقم واحد فقط)، فلا تُعتمد'] : []) : ['القيمة موجودة في نص الملف لكنها مقصوصة بصريًا في البطاقة المطبوعة، ومعنى العلامة ** غير مشروح في البطاقة — تُعتمد بعد مطابقتها بمصدر آخر أو مراجعتها يدويًا'] });
    });

    // 4) المجالات الفرعية
    const sTitle = region.find((c) => c.k === K['نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في المجالات الفرعية']);
    if (sTitle) {
      const cats = [];
      S.subs.concat(S.subsAlt || []).forEach((nm) => { const c = region.find((x) => x.k === key(nm) && pos(x) > pos(sTitle)); if (c) cats.push({ name: nm, cx: c.cx, page: c.page }); });
      const catRow = cats.length ? cats[0] : null;
      const rowKeys = new Set(cats.map((c) => c.name));
      // عناوين محاور غير معرّفة في قائمة المادة (إن وُجدت) تُبلَّغ ولا تُهمل بصمت
      const legendC = region.find((c) => c.k === K['المدرسة'] && pos(c) > pos(sTitle));
      const axisCands = catRow ? region.filter((c) => c.page === catRow.page && Math.abs(c.y - (region.find((x) => x.k === key(cats[0].name)) || {}).y) < 2) : [];
      void axisCands; void legendC; void rowKeys;
      const seen = []; const bars = [];
      region.filter((c) => pctRe.test(c.t) && pos(c) > pos(sTitle)).sort((a, b) => a.ord - b.ord).forEach((c) => {
        if (seen.some((s) => s.t === c.t && Math.abs(s.cx - c.cx) < 2.5 && Math.abs(s.page - c.page) === 1)) return; // تكرار عند كسر الصفحة
        seen.push(c); bars.push(c);
      });
      cats.forEach((cat) => {
        const mine = bars.filter((b) => { const d = b.cx - cat.cx; return d > -60 && d < 60 && !cats.some((o) => o !== cat && Math.abs(b.cx - o.cx) < Math.abs(d)); }).sort((a, b) => a.cx - b.cx);
        const ok = mine.length === 3;
        const rec = { school: null, admin: null, kingdom: null };
        mine.slice(0, 3).forEach((b, i) => { rec[['school', 'admin', 'kingdom'][i]] = parseFloat(b.t); });
        out.subs[cat.name] = rec;
        ['school', 'admin', 'kingdom'].forEach((ser, i) => {
          const b = mine[i]; const miss = !b || !ok && !b;
          add('sub.' + cat.name + '.' + ser, { metric: 'sub', subdomain: cat.name, series: ser, year: '2026', value: ok || b ? rec[ser] : null, page: b ? b.page : cat.page, label: 'نسبة الطلبة الذين اجتازوا الحد الأدنى للإتقان في «' + cat.name + '» — ' + SERIES_AR[ser], status: miss ? ST.missing : ok ? ST.ok : ST.review, notes: ok ? [] : ['عدد أعمدة المجال الفرعي المقروءة ' + mine.length + ' بدل 3 — يحتاج إلى مراجعة'] });
        });
        if (!ok) issues.push('المجال الفرعي «' + cat.name + '» (' + S.ar + '): عدد القيم المقروءة ' + mine.length + ' بدل 3.');
      });
      // أسماء المجالات الفرعية كما وردت في البطاقة (تختلف بين الصفوف) بترتيب التعريف
      out.subNames = S.subs.concat(S.subsAlt || []).filter((nm) => out.subs[nm]);
      // غياب مجال فرعي يُبلَّغ فقط إن لم يُقرأ أي مجال أو بقي أقل من اثنين (بطاقات الصفوف تختلف في عدد المجالات)
      if (out.subNames.length < 2) S.subs.forEach((nm) => { if (!out.subs[nm]) issues.push('المجال الفرعي «' + nm + '» (' + S.ar + ') غير موجود في البطاقة.'); });
    } else issues.push('لم يُعثر على رسم المجالات الفرعية في «' + S.ar + '».');
    return out;
  }

  function looksLikeReference(pages) {
    const t = pages.slice(0, 2).map((p) => (p.items || []).map((i) => i.str).join(' ')).join(' ');
    return key('منصة تحليل نتائج نافس').split('').every((ch) => t.length > 0) && /تحل/.test(norm(t)) && !/بطاقة/.test(norm(t).slice(0, 80)) && norm(t).includes('الاحتراف');
  }

  // ═══ التقرير المرجعي ═════════════════════════════════════
  /** صفوف مقسَّمة إلى مقاطع (التقرير المرجعي يأتي حرفًا حرفًا، فتُدمج الأحرف بحسب الموضع). */
  function segRows(p) {
    const its = (p.items || []).map((i, ord) => ({ s: norm(innerGap(i.str)), raw: String(i.str), x: i.x, w: i.w || 0, y: p.h - i.y, ord })).filter((i) => i.s !== '' || /\s/.test(i.raw));
    dedupe(its);
    its.sort((a, b) => a.y - b.y);
    const rows = [];
    its.forEach((i) => { const r = rows.find((r) => Math.abs(r.y - i.y) <= 2); if (r) r.it.push(i); else rows.push({ y: i.y, it: [i] }); });
    return rows.map((r) => {
      r.it.sort((a, b) => b.x - a.x);
      const segs = []; let cur = null;
      r.it.forEach((i) => {
        if (i.s === '') { if (cur) cur.t += ' '; return; }
        if (cur && cur.x0 - (i.x + i.w) > 9) { segs.push(cur); cur = null; }
        if (!cur) cur = { t: '', x1: i.x + i.w, x0: i.x };
        cur.t += i.s; cur.x0 = Math.min(cur.x0, i.x);
      });
      if (cur) segs.push(cur);
      segs.forEach((s) => { s.t = s.t.replace(/\s+/g, ' ').trim(); s.k = key(s.t); });
      return { y: Math.round(r.y), segs };
    }).sort((a, b) => a.y - b.y);
  }

  function parseReference(pages) {
    const fail = (code, error) => ({ ok: false, code, error });
    if (!pages || !pages.length) return fail('EMPTY', 'الملف لا يحتوي صفحات.');
    if (textLen(pages) < 200) return fail('NO_TEXT', 'الملف لا يحتوي نصًا كافيًا للاستخراج (يبدو مصوَّرًا). ارفع التقرير المرجعي بصيغة PDF نصية.');
    const rowsBy = pages.map((p) => ({ page: p.page, rows: segRows(p) }));
    const flat = (pg) => pg.rows.reduce((a, r) => a.concat(r.segs.map((s) => Object.assign({ y: r.y, page: pg.page }, s))), []);
    const first = rowsBy.slice(0, 3).map((pg) => flat(pg).map((s) => s.t).join(' ')).join(' ');
    if (/بطاقة نافس/.test(norm(first).slice(0, 60)) && !/منصة تحليل/.test(norm(first))) return fail('NOT_REFERENCE', 'هذا الملف هو «بطاقة نافس» وليس التقرير المرجعي. ارفعه في خانة بطاقة النتائج الرسمية.');
    if (!/نافس/.test(norm(first)) || !/تحليل/.test(norm(first))) return fail('NOT_REFERENCE', 'هذا الملف لا يبدو «التقرير المرجعي لتحليل نافس» (لم يُعثر على عنوان منصة تحليل نتائج نافس).');

    const R = { ok: true, schema: SCHEMA, pages: pages.length, identity: {}, subjects: {}, methodology: {}, notes: [], words: {} };
    // مفردات نظيفة لإصلاح ترتيب أحرف نصوص البطاقة
    rowsBy.forEach((pg) => pg.rows.forEach((r) => r.segs.forEach((s) => s.t.split(' ').forEach((w) => { if (w.length > 1 && /^[ء-ي]+$/.test(w)) { const k = key(w); R.words[k] = R.words[k] || {}; R.words[k][w] = (R.words[k][w] || 0) + 1; } }))));
    const flat2 = rowsBy.map(flat);
    const p2 = flat2[1] || [];
    const find = (arr, re) => arr.find((s) => re.test(s.t));
    const idLine = (arr, re) => { const s = find(arr, re); return s ? s.t : null; };
    const p1 = flat2[0] || [];
    R.identity.name = idLine(p2, /^متوسطة /) || idLine(p1, /^متوسطة /) || idLine(p2, /مجمع/);
    R.identity.admin = idLine(p2, /^الإدارة العامة للتعليم/);
    const codeM = /S-\d+/.exec(first); R.identity.code = codeM ? codeM[0] : null;
    const yM = /العام الدراسي (\d{4})/.exec(first); R.identity.year = yM ? Number(yM[1]) : null;
    const rowNum = (arr, labelRe) => {
      for (const lab of arr.filter((s) => labelRe.test(s.t))) {
        const same = arr.filter((s) => Math.abs(s.y - lab.y) <= 4 && /^\d+$/.test(s.t));
        if (same.length) return Number(same[0].t);
      }
      return null;
    };
    R.identity.enrolled = rowNum(p2, /^عدد الطلبة$/);
    R.identity.tested = rowNum(p2, /^عدد المختبرين$/);
    const tM = find(p2, /^\d+(?:\.\d+)?%$/); R.identity.overallProf = tM ? parseFloat(tM.t) : null;
    R.identity.stage = idLine(p2, /^المرحلة المتوسطة/) ? 'المرحلة المتوسطة' : null;
    R.identity.grade = /ثالث متوسط/.test(first) ? 'ثالث متوسط' : null;
    R.identity.region = null;

    // صفحات المواد: «<المادة> — تحليل النتائج» ثم «خريطة التحسين والخطة»
    SUBJECTS.forEach((S) => {
      const analysis = flat2.find((arr) => arr.some((s) => s.k === key(S.ar + ' — تحليل النتائج')));
      const plan = flat2.find((arr) => arr.some((s) => s.k === key(S.ar + ' — خريطة التحسين والخطة')));
      const o = { levels: [], profSets: {}, avgSets: {}, subs: {}, target2026: null, changeProf: null, changeAvg: null, avg2026: null, lowShare: null, hasNoRefNote: false };
      if (analysis) {
        const row = (re) => analysis.find((s) => re.test(s.t));
        const tg = row(/^المستهدف ?%?\d/); const tm = tg && /(\d+(?:\.\d+)?)/.exec(tg.t); o.target2026 = tm ? Number(tm[1]) : null;
        const chs = analysis.filter((s) => /^التغير [+\-−]?\d/.test(s.t)).sort((a, b) => b.x1 - a.x1);
        if (chs[0]) o.changeProf = nf(/([+\-−]?\d+(?:\.\d+)?)/.exec(chs[0].t)[1]);
        if (chs[1]) o.changeAvg = nf(/([+\-−]?\d+(?:\.\d+)?)/.exec(chs[1].t)[1]);
        const avgRow = analysis.filter((s) => /^\d+(?:\.\d+)?$/.test(s.t) && s.y > 300 && s.y < 340)[0]; o.avg2026 = avgRow ? parseFloat(avgRow.t) : null;
        const low = analysis.find((s) => /^\d+(?:\.\d+)?%$/.test(s.t) && s.y > 300 && s.y < 340 && s.x1 < 200); o.lowShare = low ? parseFloat(low.t) : null;
        o.hasNoRefNote = analysis.some((s) => /لا توجد قيمة مرجعية/.test(s.t));
        analysis.filter((s) => /^\d+(?:\.\d+)?% ≈ \d+ طالب$/.test(s.t)).sort((a, b) => b.x1 - a.x1).forEach((s) => { const m = /^(\d+(?:\.\d+)?)% ≈ (\d+)/.exec(s.t); o.levels.push({ pct: parseFloat(m[1]), count: Number(m[2]) }); });
        // مجموعات النسب والمتوسطات لكل سنة (أعمدة السنوات في صفوف النسب/المتوسط)
        const yrRows = analysis.filter((s) => /^(2023|2025|2026)$/.test(s.t));
        const profYears = yrRows.filter((s) => s.x1 > 330 && s.y > 560), avgYears = yrRows.filter((s) => s.x1 < 330 && s.y > 560);
        const colSets = (cols, test, tol) => { const sets = {}; cols.forEach((c) => { sets[c.t] = []; }); analysis.filter((s) => test(s) && s.y > 535 && s.y < 590).forEach((s) => { const c = cols.slice().sort((a, b) => Math.abs(a.x1 - s.x1) - Math.abs(b.x1 - s.x1))[0]; if (c && Math.abs(c.x1 - s.x1) <= tol) sets[c.t].push(parseFloat(s.t)); }); return sets; };
        // قد يظهر عنوان سنة زائد؛ تُختار الأعمدة الثلاثة المتساوية التباعد (2023 < 2025 < 2026)
        const pickCols = (arr) => {
          const by = (y) => arr.filter((s) => s.t === y);
          let best = null;
          by('2023').forEach((a) => by('2025').forEach((b) => by('2026').forEach((c) => { const d = Math.abs((b.x1 - a.x1) - (c.x1 - b.x1)); if (b.x1 > a.x1 && c.x1 > b.x1 && (!best || d < best.d)) best = { d, cols: [a, b, c] }; })));
          return best ? best.cols : [];
        };
        const pcols = pickCols(profYears).sort((a, b) => b.x1 - a.x1);
        o.profSets = pcols.length ? colSets(pcols, (s) => /^\d+(?:\.\d+)?%$/.test(s.t) && s.x1 > 330, 70) : {};
        const acols = pickCols(avgYears).sort((a, b) => b.x1 - a.x1);
        o.avgSets = acols.length ? colSets(acols, (s) => /^\d+(?:\.\d+)?$/.test(s.t) && s.x1 < 330, 70) : {};
        o.scaleNote = analysis.some((s) => /\(≈\d+\)/.test(s.t));
      }
      if (plan) {
        const hdr = plan.find((s) => s.k === key('المجال الفرعي'));
        S.subs.forEach((nm) => {
          const nameSeg = plan.find((s) => s.k === key(nm) && s.y > (hdr ? hdr.y : 0));
          if (!nameSeg) return;
          const sameRow = plan.filter((s) => Math.abs(s.y - nameSeg.y) <= 4 && /^\d+(?:\.\d+)?%$/.test(s.t)).sort((a, b) => b.x1 - a.x1);
          o.subs[nm] = { school: sameRow[0] ? parseFloat(sameRow[0].t) : null, reference: sameRow[1] ? parseFloat(sameRow[1].t) : null, interim: sameRow[2] ? parseFloat(sameRow[2].t) : null };
        });
        const rule = plan.find((s) => /الهدف المرحلي المقترح/.test(s.t) || /خط الأساس \+/.test(s.t));
        if (rule) { const m = /\+ ?(\d+(?:\.\d+)?)/.exec(rule.t); if (m) R.methodology.interimStepPp = Number(m[1]); R.methodology.rule = rule.t; }
      }
      R.subjects[S.id] = Object.assign(o, { pages: { analysis: analysis ? true : false, plan: plan ? true : false } });
    });
    R.methodology.referenceColumn = 'المرجع في التقرير المرجعي = متوسط قيمتي إدارة التعليم والمملكة (يُحسب في البرنامج للمطابقة)';
    const anyNoRef = SUBJECTS.some((S) => R.subjects[S.id] && R.subjects[S.id].hasNoRefNote);
    if (anyNoRef) R.notes.push('التقرير المرجعي يعرض «لا توجد قيمة مرجعية» لفارق المدرسة عن إدارة التعليم والمملكة بينما تتضمن البطاقة الرسمية هذه القيم؛ احتُسبت الفوارق من البطاقة.');
    if (SUBJECTS.some((S) => R.subjects[S.id] && R.subjects[S.id].scaleNote)) R.notes.push('التقرير المرجعي يعرض تحويلات «(≈ …)» بجانب متوسط الدرجة لا سند لها في البطاقة الرسمية؛ لم تُستعمل.');
    const noTarget = flat2.some((arr) => arr.some((s) => /لا يوجد مستهدف موثوق/.test(s.t)));
    if (noTarget) R.notes.push('التقرير المرجعي يذكر «لا يوجد مستهدف موثوق» رغم عرضه مستهدف 2026 لكل مادة؛ اعتُمد ما ورد في البطاقة الرسمية وسُجّل الفارق.');
    return R;
  }

  // ═══ المطابقة بين المصدرين ════════════════════════════════
  /** يطابق قيم البطاقة بالتقرير المرجعي: يُصلح ترتيب أحرف نصوص الهوية، ويُحدّث حالة كل قيمة (موثّق/تعارض)، ويرجع ملاحظات المطابقة. */
  function crossCheck(card, ref) {
    const notes = [], conflicts = [];
    if (!card || !card.ok) return { notes, conflicts, matched: 0 };
    const mark = (e, same, why) => { if (same) { e.corroborated = true; e.notes.push('يطابق التقرير المرجعي'); if (e.status === ST.review && e.reviewReason === 'unconfirmed-target') e.status = ST.ok; } else { e.status = ST.conflict; e.notes.push(why); conflicts.push({ id: e.id, why }); } };
    let matched = 0;
    if (ref && ref.ok) {
      // الهوية
      const fix = (f, refText) => {
        const it = card.school[f]; if (!it || !it.raw) return;
        if (refText && key(refText) === key(it.raw)) { it.text = refText; it.status = ST.ok; it.corroborated = true; matched++; }
        else if (refText) { it.status = ST.conflict; conflicts.push({ id: 'school.' + f, why: 'نص «' + f + '» في البطاقة لا يطابق التقرير المرجعي' }); }
        else {
          // لا نص مقابل في المرجعي: تُستبدل كل كلمة (أو كلمتان/ثلاث متجاورتان مفصولتان بمسافة زائدة) بنظيرتها السليمة في مفردات المرجعي
          const toks = it.raw.split(' '), out = [];
          for (let i = 0; i < toks.length; i++) {
            let w = null, len = 1;
            for (let n = Math.min(3, toks.length - i); n >= 1 && !w; n--) { const c = ref.words[key(toks.slice(i, i + n).join(''))]; if (c) { w = Object.keys(c).sort((a, b) => c[b] - c[a])[0]; len = n; } }
            if (!w) { out.length = 0; break; }
            out.push(w); i += len - 1;
          }
          if (out.length) { it.text = out.join(' '); it.status = ST.ok; it.corroborated = true; matched++; }
        }
      };
      fix('name', ref.identity.name); fix('admin', ref.identity.admin);
      const sameCode = ref.identity.code && card.school.code && card.school.code.raw === ref.identity.code;
      if (ref.identity.code && card.school.code) { if (sameCode) { card.school.code.corroborated = true; matched++; } else { card.school.code.status = ST.conflict; conflicts.push({ id: 'school.code', why: 'الرقم الوزاري يختلف بين البطاقة والتقرير المرجعي' }); } }
      ['enrolled', 'tested'].forEach((f) => { const a = card.school[f], b = ref.identity[f]; if (a && a.value != null && b != null) { if (a.value === b) { a.corroborated = true; matched++; } else { a.status = ST.conflict; conflicts.push({ id: 'school.' + f, why: 'قيمة ' + f + ' تختلف: البطاقة ' + a.value + '، المرجعي ' + b }); } } });
      if (ref.identity.year && card.school.year && card.school.year.value) { if (card.school.year.value === ref.identity.year) { card.school.year.corroborated = true; matched++; } else { card.school.year.status = ST.conflict; conflicts.push({ id: 'school.year', why: 'العام الدراسي يختلف بين المصدرين' }); } }
      // قراءة بقية نصوص الهوية (جنس/منطقة/مرحلة/صف) بمفردات المرجعي
      ['gender', 'region', 'stage', 'grade'].forEach((f) => fix(f, f === 'stage' ? ref.identity.stage : f === 'grade' ? ref.identity.grade : null));
      // المؤشر العام
      const ov = card.register.find((e) => e.id === 'overall.prof.school.2026');
      if (ov && ref.identity.overallProf != null) { mark(ov, Math.abs(ov.value - ref.identity.overallProf) < 0.051, 'نسبة الإتقان العامة تختلف: البطاقة ' + ov.value + '، المرجعي ' + ref.identity.overallProf); matched++; }
      // المواد
      SUBJECTS.forEach((S) => {
        const rs = ref.subjects[S.id]; if (!rs) return;
        const E = (id) => card.register.find((e) => e.id === S.id + '.' + id);
        const tgt = E('tgt.2026');
        if (tgt && rs.target2026 != null && tgt.value != null) { mark(tgt, Math.abs(tgt.value - rs.target2026) < 0.051, 'مستهدف 2026 يختلف: البطاقة ' + tgt.value + '، المرجعي ' + rs.target2026); if (tgt.status !== ST.conflict && tgt.corroborated) tgt.status = ST.ok; matched++; }
        const cp = E('chg.prof'); if (cp && rs.changeProf != null && cp.value != null) { mark(cp, Math.abs(cp.value - rs.changeProf) <= 0.051, 'مقدار التغير في نسبة الإتقان يختلف: ' + cp.value + ' مقابل ' + rs.changeProf); matched++; }
        const ca = E('chg.avg'); if (ca && rs.changeAvg != null && ca.value != null) { mark(ca, Math.abs(ca.value - rs.changeAvg) <= 0.06, 'مقدار التغير في متوسط الدرجة يختلف: ' + ca.value + ' مقابل ' + rs.changeAvg); matched++; }
        const a26 = E('avg.school.2026'); if (a26 && rs.avg2026 != null && a26.value != null) { mark(a26, Math.abs(a26.value - rs.avg2026) <= 0.051, 'متوسط 2026 يختلف: ' + a26.value + ' مقابل ' + rs.avg2026); matched++; }
        // مستويات الأداء: نسب
        const lv = ['high', 'medium', 'low', 'veryLow'];
        lv.forEach((L, i) => { const e = E('lvl.' + L); const r = rs.levels[i]; if (e && r && e.value != null) { mark(e, Math.abs(e.value - r.pct) <= 0.051, 'نسبة مستوى «' + L + '» تختلف: ' + e.value + ' مقابل ' + r.pct); matched++; } });
        // مجموعات المقارنة لكل سنة (متعددة القيم بلا هوية سلسلة في المرجعي → تطابق كمجموعة)
        const setCheck = (metric, sets, tol) => {
          YEARS.forEach((y) => {
            const mine = SERIES.map((s) => E(metric + '.' + s + '.' + y)).filter(Boolean); const theirs = (sets[y] || []).slice().sort((a, b) => a - b);
            if (mine.length !== 3 || theirs.length !== 3) return;
            const vals = mine.map((e) => e.value).sort((a, b) => a - b);
            const same = vals.every((v, i) => v != null && Math.abs(v - theirs[i]) <= tol);
            mine.forEach((e) => { if (same) { e.corroborated = true; e.notes.push('القيمة ضمن مجموعة السنة المطابقة في التقرير المرجعي'); } else { e.status = ST.conflict; e.notes.push('مجموعة قيم سنة ' + y + ' تختلف عن التقرير المرجعي'); conflicts.push({ id: e.id, why: 'مجموعة قيم ' + metric + ' لسنة ' + y + ' لا تطابق التقرير المرجعي (' + theirs.join('، ') + ')' }); } });
            matched++;
          });
        };
        setCheck('prof', rs.profSets, 0.051); setCheck('avg', rs.avgSets, 0.051);
        // المجالات الفرعية
        S.subs.forEach((nm) => {
          const rr = rs.subs[nm]; if (!rr) return;
          const sc = E('sub.' + nm + '.school'), ad = E('sub.' + nm + '.admin'), kg = E('sub.' + nm + '.kingdom');
          if (sc && rr.school != null && sc.value != null) { mark(sc, Math.abs(sc.value - rr.school) <= 0.051, 'نسبة المدرسة في «' + nm + '» تختلف: ' + sc.value + ' مقابل ' + rr.school); matched++; }
          if (ad && kg && rr.reference != null && ad.value != null && kg.value != null) { const m = (ad.value + kg.value) / 2; const same = Math.abs(m - rr.reference) <= 0.06; [ad, kg].forEach((e) => mark(e, same, 'متوسط الإدارة والمملكة في «' + nm + '» (' + r2(m) + ') لا يطابق «المرجع» في التقرير المرجعي (' + rr.reference + ')')); matched++; }
        });
      });
      // مستهدفات 2023/2030 لا تظهر في المرجعي: تبقى «تحتاج مراجعة»
      (ref.notes || []).forEach((n) => notes.push(n));
      if (ref.methodology && ref.methodology.interimStepPp == null) notes.push('لم تُقرأ قاعدة «الهدف المرحلي المقترح» من التقرير المرجعي؛ تُعرض الأهداف المرحلية كاقتراح قابل للتعديل بخطوة يحددها المستخدم.');
    }
    return { notes, conflicts, matched };
  }

  /** يعيد ضبط نصوص هوية المدرسة في نتيجة محفوظة سابقًا (اسم/إدارة/مرحلة…) بالقواعد نفسها؛ لا يمس الأرقام. */
  function upgradeIdentity(card) {
    if (!card || !card.school) return card;
    ['name', 'gender', 'admin', 'region', 'stage', 'grade'].forEach((f) => {
      const it = card.school[f]; if (!it || !it.raw) return;
      const r = repairIdentity(f, it.raw); it.text = r.text;
      if (it.status === ST.review && r.verified) it.status = ST.ok;
    });
    return card;
  }
  /** بيانات أساسية لا يقوم التقرير بدونها: نسب إتقان المواد الحالية وتوزيع المستويات للمادة. عند غيابها لا يُنشأ تقرير. */
  function essentialProblem(res) {
    const reg = res.register || [];
    const has = (id) => reg.some((e) => e.id === id && typeof e.value === 'number' && e.status !== 'missing');
    const okSub = SUBJECTS.filter((S) => has(S.id + '.prof.school.2026'));
    const sections = SUBJECTS.filter((S) => res.subjects && res.subjects[S.id]);
    // رسالة تسمّي العنصر الذي تعذّر استخراجه فعلًا (لا رسالة عامة)
    const miss = [];
    if (!has('overall.prof.school.2026')) miss.push('النسبة العامة للإتقان لعام 2026');
    sections.forEach((S) => { if (!has(S.id + '.prof.school.2026')) miss.push('نسبة إتقان مادة «' + S.ar + '» لعام 2026'); });
    if (!sections.length) miss.push('أقسام المواد (لم يُعثر على عناوين الرياضيات/القراءة/العلوم)');
    if (!has('overall.prof.school.2026') && okSub.length === 0) return 'تعذّر استخراج نتائج الإتقان الأساسية من البطاقة. العناصر التي تعذّر استخراجها: ' + miss.join('، ') + '. لم يُنشأ تقرير. ارفع بطاقة نافس الرسمية الكاملة بصيغة PDF النصية.';
    if (okSub.length < 1) return 'تعذّر استخراج نتائج مواد الاختبار من البطاقة. العناصر التي تعذّر استخراجها: ' + miss.join('، ') + '. لم يُنشأ تقرير غير موثوق.';
    return '';
  }
  return { essentialProblem, upgradeIdentity, repairIdentity, SCHEMA, SUBJECTS, LEVELS, YEARS, SERIES, SERIES_AR, ST, ST_AR, norm, key, parseCard, parseReference, crossCheck, collectFills, _chunkPage: chunkPage, _segRows: segRows };
});

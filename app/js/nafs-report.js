/* ════════════════════════════════════════════════════════════
   NafsReport — «تقرير نافس التحليلي وخطة التحسين» (Word / PDF من محتوى واحد)
   ────────────────────────────────────────────────────────────
   make(docx, input) يبني مستند Word عربيًا RTL قابلًا للتحرير (عناوين ونصوص وجداول حقيقية) من كائن التحليل المحفوظ نفسه
   (NafsAnalysis.build) فلا يختلف رقم بين الواجهة وWord وPDF. ويُمرَّر كذلك إلى مُخرِج HTML/PDF (SelfEvalHtml.build عبر maker)،
   فيُنتَج PDF حقيقي من المحتوى نفسه.
   • الرسوم جداول بخلايا ملوّنة وأرقام مكتوبة (قابلة للتحرير ولا تعتمد على اللون وحده).
   • وسوم المصدر: [من البطاقة] [محسوب] [تحليل] [مقترح] [غير متاح]. القيمة المفقودة «غير متاح في المصدر» لا صفرًا.
   • المستهدفات المقترحة والمبادرات والمسؤوليات مقترحات ولا تُعرض كقرارات أو كمستهدفات رسمية.
   input: { A, meta:{revision,savedAt,docs}, schoolName, now }
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nafs-analysis.js'), require('./nafs-extract.js'), require('./report-style.js'));
  else root.NafsReport = factory(root.NafsAnalysis, root.NafsExtract, root.ReportStyle);
})(typeof self !== 'undefined' ? self : this, function (NA, NE, RSx) {
  'use strict';

  const FONT = 'Arial';
  const RS = RSx || { INK: '1B2B3F', SECOND: '3A495E', MUTE: '4A596C', legible: (h) => h };
  const NAVY = '0B2A4A', TEAL = '0D9488', INK = RS.INK, MUTE = RS.MUTE, LINE = 'CBD5E1', SOFT = 'F3F6FA';
  const NAV = NA.NA;
  const num = NA.num, signed = NA.signed;
  const COL = { school: '0D9488', admin: '1570EF', kingdom: '8A97A8', target: 'D97706', high: '079455', medium: '1570EF', low: 'DC6803', veryLow: 'D92D20' };
  const SEV = { high: { c: '8A1F17', f: 'FDECEB' }, medium: { c: '8A4A00', f: 'FDF0E1' }, low: { c: '05603A', f: 'E6F6EE' } };
  const STC = { verified: '05603A', review: '8A4A00', missing: '4B5767', conflict: '8A1F17' };
  const TAG = { src: { ar: 'من البطاقة', color: '05603A' }, calc: { ar: 'محسوب', color: '0A4B8F' }, ana: { ar: 'تحليل', color: '5B2A86' }, sug: { ar: 'مقترح', color: '8A5100' }, na: { ar: 'غير متاح', color: '8A1F17' } };
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const pct = (v) => (v == null ? NAV : num(v) + '%');
  const dateAr = (iso) => { try { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { year: 'numeric', month: 'long', day: 'numeric' }); } catch (_) { return ''; } };

  function make(docx, input) {
    const { A, meta = {} } = input;
    if (!A || !A.ok) throw new Error('NafsReport: لا يوجد تحليل صالح');
    const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, ShadingType, BorderStyle, Header, Footer, PageNumber, PageOrientation, TableOfContents, VerticalAlign, TableLayoutType, LevelFormat, ImageRun } = docx;
    const L = A.latest, P = A.participation, ps = A.subjects.filter((s) => s.present);
    const S = A.school || {};
    const txt = (k) => (S[k] && (S[k].text != null ? S[k].text : S[k].value) != null ? clean(S[k].text != null ? S[k].text : S[k].value) : '');
    const schoolName = clean(input.schoolName) || txt('name') || 'اسم المدرسة غير متوفر';
    const now = input.now ? new Date(input.now) : new Date();
    const fontObj = { ascii: FONT, hAnsi: FONT, cs: FONT, eastAsia: FONT };
    const run = (text, o = {}) => { const sz = Math.round((o.size || 11) * 2); return new TextRun({ text: String(text), font: fontObj, rightToLeft: true, size: sz, sizeComplexScript: sz, bold: !!o.bold, boldComplexScript: !!o.bold, italics: !!o.italics, italicsComplexScript: !!o.italics, color: RS.legible(o.color || INK), language: { value: 'ar-SA', bidirectional: 'ar-SA' } }); };
    const tagRun = (k) => run(` [${TAG[k].ar}]`, { size: 8.5, color: TAG[k].color, bold: true });
    function runs(parts, base = {}) { return (Array.isArray(parts) ? parts : [parts]).map((p) => (p && p.tag ? tagRun(p.tag) : Array.isArray(p) ? run(p[0], Object.assign({}, base, p[1])) : run(p, base))); }
    function para(parts, o = {}) {
      return new Paragraph({ children: runs(parts, { size: o.size, bold: o.bold, color: o.color }), bidirectional: true, alignment: o.align || AlignmentType.START, heading: o.heading, keepNext: !!o.keepNext, keepLines: o.keepLines !== false, pageBreakBefore: !!o.pageBreak,
        spacing: { before: o.before == null ? 0 : o.before, after: o.after == null ? 120 : o.after, line: o.line || 300, lineRule: 'auto' }, numbering: o.bullet ? { reference: 'bul', level: 0 } : undefined, shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined });
    }
    const h1 = (t, o = {}) => para([[t, { size: 17, bold: true, color: NAVY }]], Object.assign({ heading: HeadingLevel.HEADING_1, before: 120, after: 160, keepNext: true }, o));
    const h2 = (t, o = {}) => para([[t, { size: 14, bold: true, color: '12406E' }]], Object.assign({ heading: HeadingLevel.HEADING_2, before: 240, after: 100, keepNext: true }, o));
    const body = (parts, o = {}) => para(parts, Object.assign({ size: 11 }, o));
    const bul = (parts, o = {}) => para(parts, Object.assign({ size: 11, bullet: true, after: 60 }, o));
    const note = (parts, o = {}) => para(parts, Object.assign({ size: 9, color: MUTE, after: 160 }, o));
    const spacer = (after = 120) => new Paragraph({ children: [], spacing: { after } });
    const PW = 9638, LW = 14570;
    const bd = { style: BorderStyle.SINGLE, size: 4, color: LINE };
    const borders = { top: bd, bottom: bd, left: bd, right: bd, insideHorizontal: bd, insideVertical: bd };
    function cell(spec, width, o = {}) {
      let c = spec; if (c == null || typeof c !== 'object' || Array.isArray(c) || c.tag) c = { t: c };
      const size = c.size || o.size || 10;
      const kids = [para(c.t == null ? '' : c.t, { size, bold: c.bold || o.bold, color: c.color || o.color, align: c.align || o.align, after: 0, line: 276, keepLines: true })];
      return new TableCell({ children: kids, width: { size: width, type: WidthType.DXA }, columnSpan: c.span, verticalAlign: VerticalAlign.CENTER, shading: (c.fill || o.fill) ? { type: ShadingType.CLEAR, fill: c.fill || o.fill, color: 'auto' } : undefined, margins: { top: 60, bottom: 60, left: 90, right: 90 } });
    }
    function table(head, rows, widths, o = {}) {
      const total = widths.reduce((a, b) => a + b, 0), trs = [];
      if (head) trs.push(new TableRow({ tableHeader: true, cantSplit: true, children: head.map((h, i) => cell({ t: (h && typeof h === 'object' && !Array.isArray(h) && h.t != null) ? h.t : h, fill: NAVY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER }, widths[i], { size: o.fs || 10 })) }));
      rows.forEach((r, ri) => { let ci = 0; trs.push(new TableRow({ cantSplit: true, children: r.map((c) => { const span = c && c.span ? c.span : 1; const w = widths.slice(ci, ci + span).reduce((a, b) => a + b, 0); ci += span; return cell(c, w, { size: o.fs || 10, fill: o.zebra && ri % 2 ? SOFT : undefined }); }) })); });
      return new Table({ rows: trs, width: { size: total, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders });
    }
    const fit = (arr, total) => { if (!arr.length) return []; const s = arr.reduce((a, b) => a + b, 0) || 1; const out = arr.map((x) => Math.floor(x * total / s)); out[0] += total - out.reduce((a, b) => a + b, 0); return out; };
    const C = (t, o = {}) => Object.assign({ t, align: AlignmentType.CENTER }, o);
    const dl = (v, d) => (v == null ? C(NAV, { color: MUTE, size: 9 }) : C(signed(v, d), { bold: true, color: v > 0 ? '05603A' : v < 0 ? '8A1F17' : MUTE }));

    // مخطط أشرطة قابل للتحرير: جدول (الاسم | الرقم | شريط من خلايا ملوّنة) — لا صور
    function barChart(items, total = PW, max = 100) {
      const w = fit([3.6, 1.2, 5.2], total), barW = w[2] - 180;
      const rows = items.map((it) => {
        const v = it.value == null ? 0 : Math.max(0, Math.min(max, it.value));
        const fillW = Math.max(30, Math.round(barW * v / max));
        const color = it.value == null ? 'CBD5E1' : (it.color || TEAL);
        const nb = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
        const cw = fillW >= barW ? [barW] : [fillW, barW - fillW];
        const inner = new Table({ width: { size: barW, type: WidthType.DXA }, columnWidths: cw, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders: { top: nb, bottom: nb, left: nb, right: nb, insideHorizontal: nb, insideVertical: nb },
          rows: [new TableRow({ height: { value: 240, rule: 'exact' }, children: cw.map((x, k) => new TableCell({ width: { size: x, type: WidthType.DXA }, children: [new Paragraph({ children: [], spacing: { after: 0, line: 200, lineRule: 'auto' } })], shading: { type: ShadingType.CLEAR, fill: k === 0 ? color : 'E8EDF3', color: 'auto' } })) })] });
        return new TableRow({ cantSplit: true, children: [cell({ t: it.name, size: 10 }, w[0]), cell({ t: it.label || pct(it.value), bold: true, align: AlignmentType.CENTER, color: it.value == null ? MUTE : color, size: 10 }, w[1]), new TableCell({ children: [inner, new Paragraph({ children: [], spacing: { after: 0, line: 40, lineRule: 'exact' } })], width: { size: w[2], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 60, bottom: 60, left: 90, right: 90 } })] });
      });
      return new Table({ rows, width: { size: total, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders });
    }
    // شريط مكدّس لمستويات الأداء: صف خلايا عرضها بنسبة كل مستوى
    function stackBar(pcts, total = PW) {
      const lv = NE.LEVELS.filter((l) => typeof pcts[l.id] === 'number' && isFinite(pcts[l.id]));
      // لا شريط عند غياب نسب المستويات (جدول بلا أعمدة كان يُنتج عرضًا NaN ويُسقط تصدير Word كله): تُكتب جملة صريحة بدل ذلك
      if (!lv.length) return body(['نسب مستويات الأداء لهذه المادة غير متاحة في البطاقة.']);
      const w = fit(lv.map((l) => Math.max(pcts[l.id], 4)), total);
      return new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders,
        rows: [new TableRow({ cantSplit: true, children: lv.map((l, i) => cell({ t: `${l.ar} ${num(pcts[l.id])}%`, fill: COL[l.id], color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, size: 8.5 }, w[i])) })] });
    }

    const sections = []; let cur = null, secNo = 0;
    const openSec = (landscape) => { cur = { landscape: !!landscape, kids: [] }; sections.push(cur); };
    const add = (...els) => els.forEach((e) => { if (e) cur.kids.push(e); });
    const H1 = (title, o) => { secNo++; add(h1(`${secNo}. ${title}`, o)); };
    const bullets = (arr, tg) => arr.forEach((t) => add(bul(tg ? [t, { tag: tg }] : t)));
    const stats = { subjects: ps.length, priority: A.priority.length, registerRows: A.register.length, sections: 0 };

    // ═══ الفهرس ═══
    openSec(false);
    add(para([['فهرس المحتويات', { size: 20, bold: true, color: NAVY }]], { after: 200 }));
    add(new TableOfContents('فهرس المحتويات', { hyperlink: true, headingStyleRange: '1-2' }));
    add(note('الفهرس مكتمل وروابط العناوين فيه تعمل. لإضافة أرقام الصفحات: اضغط بزر الفأرة الأيمن عليه ثم «تحديث الحقل» (أو Ctrl+A ثم F9).', { before: 120 }));

    // ═══ 1. الملخص التنفيذي ═══
    H1('الملخص التنفيذي', { pageBreak: true });
    add(body(['يعرض هذا التقرير نتائج مدرسة «' + schoolName + '» في اختبارات نافس كما وردت في بطاقة نافس الرسمية، ويحوّلها إلى تحليل وأولويات وخطة تحسين مقترحة. الأرقام كلها من البطاقة أو محسوبة منها بصيغ معلنة؛ ولا يُنسب أي تغير إلى سبب ما لم تدعمه البيانات.', { tag: 'src' }]));
    A.executive.forEach((t) => add(bul([t, { tag: 'calc' }])));
    add(h2('مؤشرات رئيسية'));
    add(table(['المؤشر', C('القيمة'), 'ملاحظة'], [
      ['نسبة الإتقان في ' + A.overall.label + ' ' + L, C(pct(A.overall.prof[L]), { bold: true }), `التغير عن ${A.years[1]}: ${A.overall.change.d2526 == null ? NAV : signed(A.overall.change.d2526) + ' نقطة مئوية'}`],
    ].concat(ps.map((s) => [`نسبة الإتقان — ${s.ar}`, C(pct(s.current.prof), { bold: true }), s.targetGap.gapPp == null ? 'لا مستهدف متاح' : s.targetGap.met ? `تتجاوز المستهدف الرسمي (${pct(s.targetGap.target)})` : `دون المستهدف الرسمي (${pct(s.targetGap.target)}) بمقدار ${num(s.targetGap.gapPp)} نقطة`]))
      .concat([['نسبة المشاركة', C(P.valid ? pct(P.rate) : NAV, { bold: true }), P.valid ? `${P.tested} مختبرًا من ${P.enrolled} مسجلًا` : P.note]]), fit([4, 1.6, 4.4], PW), { zebra: true }));
    add(h2('أعلى الأولويات'));
    add(table(['#', 'المادة', 'المجال الفرعي', C('الإتقان'), C('الشدة')], A.priority.slice(0, 5).map((p) => [C(String(p.rank)), p.subjectAr, p.subdomain, C(pct(p.current)), C(p.severityAr, { bold: true, color: p.severity ? SEV[p.severity].c : MUTE, fill: p.severity ? SEV[p.severity].f : undefined })]), fit([0.6, 1.6, 3.4, 1.2, 1.2], PW), { zebra: true }));

    // ═══ 2. المصادر والمنهجية ═══
    H1('مصدر البيانات والمنهجية والتحقق', { pageBreak: true });
    const d = meta.docs || {};
    add(table(null, [
      [{ t: 'الملف الرسمي (المصدر المعتمد)', bold: true, fill: SOFT }, d.card ? [clean(d.card.originalName) + ' — ' + (d.card.pages || '') + ' صفحات — حُلِّل في ' + dateAr(d.card.analyzedAt), { tag: 'src' }] : [NAV, { tag: 'na' }]],
      [{ t: 'نسخة التحليل المحفوظ', bold: true, fill: SOFT }, String(meta.revision != null ? meta.revision : '—') + (meta.savedAt ? ' — ' + dateAr(meta.savedAt) : '')],
      [{ t: 'تاريخ طباعة البطاقة', bold: true, fill: SOFT }, S.printedAt || NAV],
    ], fit([3, 7], PW)));
    add(h2('منهجية التحقق'));
    bullets(['البطاقة الرسمية هي المصدر الوحيد للنتائج والمستهدفات.', (A.imageMode ? 'بطاقة مصوَّرة (بلا نص): لم تُقرأ أي قيمة آليًا؛ أدخل المستخدم كل رقم بنفسه من صورة البطاقة وأقرّ بصحته، وما لم يُدخل يبقى «غير متاح».' : 'تُقرأ الأرقام من نص ملف PDF نفسه لا من صور، وتُصنّف كل قيمة: موثّق / يحتاج إلى مراجعة / غير متاح في المصدر / متعارض.'), 'فحوص اتساق داخلية: مجموع المستويات الأربعة ≈ 100%، ومرتفع + متوسط ≈ نسبة الإتقان، والتغير المحسوب = التغير المعلن في البطاقة.', 'القيمة المفقودة لا تُحسب صفرًا، والقيم المشتقة من قيم تحتاج مراجعة تحمل الحالة نفسها.', 'ترتيب سلاسل الرسوم (المملكة ← الإدارة ← المدرسة) في البطاقة مُستنتج من ترتيب الرسم في الملف وتحقق منه بالتغير المعلن ومطابقة التقرير المرجعي.']);
    const D = A.dataQuality;
    add(h2('جودة البيانات'));
    add(table(['الحالة', C('العدد')], [['موثّق', C(String(D.verified), { color: STC.verified, bold: true })], ['يحتاج إلى مراجعة', C(String(D.review), { color: STC.review, bold: true })], ['غير متاح في المصدر', C(String(D.missing), { color: STC.missing, bold: true })], ['متعارض', C(String(D.conflict), { color: STC.conflict, bold: true })], ['راجعها المستخدم يدويًا', C(String(D.reviewed))], [{ t: 'المجموع', bold: true }, C(String(D.total), { bold: true })]], fit([6, 2], PW)));
    add(h2('فحوص الاتساق الداخلي'));
    A.checks.forEach((c) => add(bul([(c.ok ? '✔ ' : '✘ ') + c.text, { tag: 'calc' }], { color: c.ok ? INK : '8A1F17' })));
    const pendRev = A.register.filter((e) => e.status !== 'verified');
    if (pendRev.length) { add(h2('قيم تحتاج إلى مراجعة')); add(table(['الرمز', 'المؤشر', C('القيمة'), 'الحالة', 'السبب'], pendRev.map((e) => [{ t: e.id, size: 8.5 }, e.label, C(e.value == null ? NAV : num(e.value)), { t: NE.ST_AR[e.status], color: STC[e.status], bold: true }, (e.notes || []).join(' ')]), fit([2.2, 3, 0.9, 1.5, 4], PW), { fs: 9, zebra: true })); }

    // ═══ 3. السياق والمشاركة ═══
    H1('سياق المدرسة والمشاركة', { pageBreak: true });
    add(table(null, [['المدرسة', txt('name')], ['الرقم الوزاري', txt('code')], ['الجنس', txt('gender')], ['المرحلة / الصف', [txt('stage'), txt('grade')].filter(Boolean).join(' — ')], ['العام الدراسي', txt('year')], ['إدارة التعليم', txt('admin')], ['المنطقة', txt('region')]].map(([k, v]) => [{ t: k, bold: true, fill: SOFT }, v ? [v, { tag: 'src' }] : [NAV, { tag: 'na' }]]), fit([3, 7], PW)));
    add(h2('المشاركة'));
    if (P.valid) {
      add(table(['المؤشر', C('القيمة'), 'الصيغة'], [['المسجلون', C(String(P.enrolled)), 'من البطاقة'], ['المختبرون', C(String(P.tested)), 'من البطاقة'], ['غير المختبرين', C(String(P.untested)), 'المسجلون − المختبرون'], ['نسبة المشاركة', C(pct(P.rate), { bold: true }), 'المختبرون ÷ المسجلون × 100']], fit([3, 1.5, 5], PW), { zebra: true }));
      add(spacer(60)); add(barChart([{ name: 'المختبرون', value: P.rate, color: COL.school }, { name: 'غير المختبرين', value: P.untestedRate, color: 'A8B3C2' }]));
      add(note(P.note, { before: 100 }));
      add(h2('النطاق الحدّي لنسبة الإتقان بين المسجلين'));
      add(table(['المجال', C('المعلنة للمختبرين'), C('الحد الأدنى'), C('الحد الأعلى')], [[A.overall.label, C(pct(A.overall.prof[L])), C(A.overall.bounds ? pct(A.overall.bounds.low) : NAV), C(A.overall.bounds ? pct(A.overall.bounds.high) : NAV)]].concat(ps.map((s) => [s.ar, C(pct(s.current.prof)), C(s.bounds ? pct(s.bounds.low) : NAV), C(s.bounds ? pct(s.bounds.high) : NAV)])), fit([3, 2, 2, 2], PW), { zebra: true }));
      add(note('الحدّان أدنى وأعلى قيمة ممكنة حسابيًا إن لم يبلغ أحد من غير المختبرين الإتقان أو بلغوه جميعًا؛ لا يُقدَّر بهما الأداء الفعلي لغير المختبرين.', { before: 80 }));
    } else add(body([P.note, { tag: 'na' }]));

    // ═══ 4. النتائج العامة والاتجاه ═══
    H1('النتائج العامة والاتجاه التاريخي', { pageBreak: true });
    add(body(['الأعوام المتاحة في البطاقة: ' + A.years.join('، ') + ' (لا توجد نتائج لعام 2024). كل عام فوج مختلف من الطلبة؛ المقارنة بين أفواج لا تتبّع لنفس الطلبة، ولا يُحكم بدلالة إحصائية.', { tag: 'src' }]));
    add(table(['المادة', ...A.years.map((y) => C(y)), C(`${A.years[0]}→${A.years[1]}`), C(`${A.years[1]}→${A.years[2]}`), C('نسبي ' + A.years[1] + '→' + A.years[2])], [[{ t: A.overall.label, bold: true }, ...A.years.map((y) => C(pct(A.overall.prof[y]))), C(NAV, { color: MUTE }), dl(A.overall.change.d2526), C(A.overall.prof[A.years[1]] ? signed((A.overall.prof[L] - A.overall.prof[A.years[1]]) / A.overall.prof[A.years[1]] * 100) + '%' : NAV)]].concat(ps.map((s) => [s.ar, ...A.years.map((y) => C(pct(s.series.school.prof[y]))), dl(s.trend.prof.school.d2325), dl(s.trend.prof.school.d2526), C(s.trend.prof.school.rel2526 == null ? NAV : signed(s.trend.prof.school.rel2526) + '%')])), fit([2.6, 1, 1, 1, 1.4, 1.4, 1.4], PW), { zebra: true }));
    add(note('التغير بالنقاط المئوية فرق مباشر؛ والنسبي = الفرق ÷ القيمة السابقة × 100.', { before: 80 }));
    add(h2('نسبة الإتقان ' + L + ': المدرسة مقابل المرجعيات والمستهدف الرسمي'));
    ps.forEach((s) => {
      add(para([[s.ar, { bold: true }]], { after: 40, keepNext: true }));
      add(barChart([{ name: 'المدرسة', value: s.series.school.prof[L], color: COL.school }, { name: 'إدارة التعليم', value: s.series.admin.prof[L], color: COL.admin }, { name: 'المملكة', value: s.series.kingdom.prof[L], color: COL.kingdom }, { name: 'المستهدف الرسمي ' + L, value: s.targets['2026'].value, color: COL.target }]));
      add(spacer(100));
    });

    // ═══ المواد ═══
    ps.forEach((s) => {
      H1(`${s.ar}`, { pageBreak: true });
      add(table(['المؤشر', C('القيمة'), 'ملاحظة'], [
        [`نسبة الإتقان ${L}`, C(pct(s.current.prof), { bold: true }), `التغير عن ${A.years[1]}: ${s.trend.prof.school.d2526 == null ? NAV : signed(s.trend.prof.school.d2526) + ' نقطة'}`],
        [`متوسط الدرجة ${L}`, C(s.current.avg == null ? NAV : num(s.current.avg, 2), { bold: true }), `التغير عن ${A.years[1]}: ${s.trend.avg.school.d2526 == null ? NAV : signed(s.trend.avg.school.d2526, 2)}`],
        ['الفرق عن إدارة التعليم', dl(s.vs.profAdmin), 'نقطة مئوية في نسبة الإتقان'], ['الفرق عن المملكة', dl(s.vs.profKingdom), 'نقطة مئوية في نسبة الإتقان'],
        [`المستهدف الرسمي ${L}`, C(pct(s.targetGap.target), { bold: true }), s.targetGap.gapPp == null ? NAV : s.targetGap.met ? `محقق (+${num(-s.targetGap.gapPp)} نقطة)` : `الفجوة ${num(s.targetGap.gapPp)} نقطة` + (s.studentsToTarget != null ? ` ≈ ${s.studentsToTarget} طالبًا إضافيًا بافتراض ثبات عدد المختبرين` : '')],
      ], fit([3.2, 1.4, 5.4], PW), { zebra: true }));
      add(h2('نسبة الإتقان عبر الأعوام'));
      const row = (n, k, kind, dec) => [n, ...A.years.map((y) => C(s.series[k][kind][y] == null ? NAV : num(s.series[k][kind][y], dec))), dl(s.trend[kind][k].d2325, dec), dl(s.trend[kind][k].d2526, dec), dl(s.trend[kind][k].d2326, dec)];
      add(table(['السلسلة', ...A.years.map((y) => C(y)), C(`${A.years[0]}→${A.years[1]}`), C(`${A.years[1]}→${A.years[2]}`), C(`${A.years[0]}→${A.years[2]}`)], [row('المدرسة', 'school', 'prof', 1), row('إدارة التعليم', 'admin', 'prof', 1), row('المملكة', 'kingdom', 'prof', 1)], fit([2.4, 1, 1, 1, 1.4, 1.4, 1.4], PW), { zebra: true }));
      add(h2('متوسط الدرجة'));
      add(table(['السلسلة', ...A.years.map((y) => C(y)), C(`${A.years[0]}→${A.years[1]}`), C(`${A.years[1]}→${A.years[2]}`), C(`${A.years[0]}→${A.years[2]}`)], [row('المدرسة', 'school', 'avg', 2), row('إدارة التعليم', 'admin', 'avg', 2), row('المملكة', 'kingdom', 'avg', 2)], fit([2.4, 1, 1, 1, 1.4, 1.4, 1.4], PW), { zebra: true }));
      add(h2(`المجالات الفرعية (متاحة لعام ${L} فقط)`));
      add(table(['المجال الفرعي', C('المدرسة'), C('الإدارة'), C('المملكة'), C('عن الإدارة'), C('عن المملكة'), C('هدف مرحلي مقترح')], s.subs.map((o) => [{ t: o.name, bold: o.name === s.weakestSub }, C(pct(o.school), { bold: true }), C(pct(o.admin)), C(pct(o.kingdom)), dl(o.gapAdmin), dl(o.gapKingdom), C(o.interim == null ? NAV : pct(o.interim))]), fit([3, 1.1, 1.1, 1.1, 1.3, 1.3, 1.6], PW), { zebra: true }));
      add(note(`الهدف المرحلي المقترح = نسبة المدرسة + ${s.subs[0] ? s.subs[0].interimStep : 8} نقاط مئوية، اقتراح قابل للتعديل وليس مستهدفًا رسميًا.`, { before: 80 }));
      add(barChart(s.subs.map((o) => ({ name: o.name + ' — المدرسة', value: o.school, color: COL.school }))));
      add(h2('التفسير')); bullets(s.interpretation, 'ana');
      add(h2('الخطوات المقترحة')); bullets(s.steps, 'sug');
      add(h2('حدود التحليل')); bullets(s.limits);
    });

    // ═══ مستويات الأداء ═══
    H1('مستويات الأداء', { pageBreak: true });
    add(body(['توزيع المختبرين على المستويات الأربعة ' + L + '. الأعداد تقديرية = النسبة × عدد المختبرين (' + (P.valid ? P.tested : NAV) + ') ومجموعها يساوي عدد المختبرين؛ فقد تختلف الأعداد الفعلية بطالب واحد لأن النسب مقرّبة.', { tag: 'calc' }]));
    ps.forEach((s) => { add(para([[s.ar, { bold: true }]], { after: 40, keepNext: true })); add(stackBar(s.levels.pcts)); add(spacer(100)); });
    add(table(['المادة', ...NE.LEVELS.map((l) => C(l.ar)), C('المجموع'), C('منخفض + منخفض جدًا'), 'أعداد تقديرية (م/مت/من/مج)'], ps.map((s) => [s.ar, ...NE.LEVELS.map((l) => C(pct(s.levels.pcts[l.id]))), C(s.levels.sum == null ? NAV : pct(s.levels.sum)), C(pct(s.levels.lowShare), { bold: true }), s.levels.counts ? NE.LEVELS.map((l) => s.levels.counts[l.id]).join(' / ') : NAV]), fit([1.8, 1, 1, 1, 1.2, 1.1, 1.5, 2.2], PW), { zebra: true, fs: 9 }));
    add(note('لا يُفترض أن الطلبة غير المختبرين يشبهون المختبرين، ولا تُوزَّع نسبهم على المستويات.'));

    // ═══ المقارنات ═══
    H1('المقارنات المرجعية والفجوات', { pageBreak: true });
    add(table(['المادة', C('نسبة الإتقان'), C('عن الإدارة'), C('عن المملكة'), C('متوسط الدرجة عن الإدارة'), C('متوسط الدرجة عن المملكة'), C('المستهدف الرسمي'), C('الفجوة')], ps.map((s) => [s.ar, C(pct(s.current.prof)), dl(s.vs.profAdmin), dl(s.vs.profKingdom), dl(s.vs.avgAdmin, 2), dl(s.vs.avgKingdom, 2), C(pct(s.targetGap.target)), s.targetGap.gapPp == null ? C(NAV) : C(s.targetGap.met ? '✔ +' + num(-s.targetGap.gapPp) : '−' + num(s.targetGap.gapPp), { bold: true, color: s.targetGap.met ? '05603A' : '8A1F17' })]), fit([1.8, 1.2, 1.2, 1.2, 1.5, 1.5, 1.4, 1.2], PW), { zebra: true, fs: 9 }));
    add(h2('الفرق بين المجالات الفرعية والمرجعيات (نقطة مئوية)'));
    const hm = (v) => (v == null ? C(NAV, { color: MUTE, size: 9 }) : C(signed(v), { bold: true, color: v > 0.5 ? '05603A' : v < -0.5 ? '8A1F17' : MUTE, fill: v > 0.5 ? 'D9F2E4' : v < -0.5 ? 'FBDAD7' : 'EEF1F5' }));
    const subRows = []; ps.forEach((s) => s.subs.forEach((o) => subRows.push([s.ar, o.name, C(pct(o.school)), hm(o.gapAdmin), hm(o.gapKingdom), hm(o.gapBench)])));
    add(table(['المادة', 'المجال الفرعي', C('المدرسة'), C('عن الإدارة'), C('عن المملكة'), C('عن المرجع الأعلى')], subRows, fit([1.6, 3.2, 1.2, 1.3, 1.3, 1.5], PW), { fs: 9.5 }));
    add(note('الخلفية الخضراء: أعلى من المرجعية؛ الحمراء: أدنى منها؛ الرقم مكتوب في كل خلية فلا يُعتمد على اللون وحده.', { before: 80 }));

    // ═══ الفرضيات ═══
    H1('فرضيات الأسباب وتصنيفها', { pageBreak: true });
    add(body('تُصنَّف كل عبارة بحسب ما يمكن إثباته من البيانات الحالية: «مؤكّد» يعني أن الرقم نفسه ثابت في البطاقة، و«فرضية» تحتاج بيانات داخلية للتحقق، و«غير قابل للتحديد» لا تجيب عنه البطاقة.'));
    ['confirmed', 'hypothesis', 'unknown'].forEach((k) => {
      const list = A.hypotheses.filter((x) => x.cls === k);
      add(h2(NA.CLASS_AR[k] + ' (' + list.length + ')'));
      add(table(['العبارة', 'الدليل المتاح', 'كيف يُتحقق / ما المطلوب'], list.map((x) => [x.title, x.evidence, x.verify || '—']), fit([3.4, 3.4, 3.2], PW), { zebra: true, fs: 9.5 }));
    });

    // ═══ مصفوفة الأولويات (أفقي) ═══
    openSec(true); H1('مصفوفة الأولويات');
    add(note([['القاعدة: ', { bold: true }], A.rule.text, { tag: 'calc' }]));
    add(table(['#', 'المادة', 'المجال الفرعي', C('النتيجة'), 'المرجعية', C('الفجوة'), C('الشدة'), 'الأهمية/الأثر', 'التدخل المقترح', 'الزمن', 'الدور', 'الدليل', 'مؤشر القياس'], A.priority.map((p) => [C(String(p.rank), { bold: true }), p.subjectAr, p.subdomain, C(pct(p.current), { bold: true }), { t: p.benchmarkText, size: 8.5 }, dl(p.gapBench), C(p.severityAr + (p.score != null ? ` (${p.score}/12)` : ''), { bold: true, color: p.severity ? SEV[p.severity].c : MUTE, fill: p.severity ? SEV[p.severity].f : undefined, size: 8.5 }), { t: p.importanceAr, size: 8.5, color: p.importance ? INK : MUTE }, { t: p.intervention, size: 8.5 }, { t: p.timeline, size: 8.5 }, { t: p.role, size: 8.5 }, { t: p.evidence, size: 8 }, { t: p.kpi, size: 8.5 }]), fit([0.4, 1, 1.5, 0.8, 1.6, 0.8, 1, 1.1, 3, 0.9, 1.4, 2.4, 1.6], LW), { fs: 9, zebra: true }));
    add(note('«الأهمية/الأثر» تُترك لتقدير فريق المدرسة (يمكن تحديدها في البرنامج)، ولا تُحتسب تلقائيًا لأن البطاقة لا تتضمن ما يسمح بتقديرها.', { before: 100 }));

    // ═══ الخطط ═══
    const initRows = (items) => items.map((i) => [{ t: i.id, size: 8.5 }, { t: i.title, bold: true, size: 9 }, { t: i.description, size: 8.5 }, { t: i.subdomain || '—', size: 8.5 }, { t: i.ownerOverride || i.owner || 'يحدده فريق المدرسة', size: 8.5 }, { t: i.startWeek ? `الأسبوع ${i.startWeek}–${i.endWeek}` : 'يحدده فريق المدرسة', size: 8.5 }, { t: i.kpi, size: 8.5 }, C(i.baseline == null ? '—' : num(i.baseline), { size: 8.5 }), C(i.target == null ? 'يحدده الفريق' : num(i.target), { size: 8.5 }), { t: i.evidence, size: 8.5 }, { t: i.risk, size: 8.5 }, { t: i.statusAr, size: 8.5, bold: true }]);
    const initHead = ['#', 'المبادرة', 'الوصف والمبرر', 'المجال الفرعي', 'المسؤول', 'الفترة', 'مؤشر النجاح', C('الأساس'), C('المستهدف المقترح'), 'وسيلة التحقق', 'المخاطر', 'الحالة'];
    const initW = fit([1, 1.4, 2.9, 1.3, 1.5, 1, 2, 0.7, 1, 1.4, 1.2, 0.9], LW);
    H1('الخطط المقترحة للمواد');
    add(note('المبادرات والمسؤوليات والمدد مقترحة وقابلة للتعديل، وحالتها «' + NA.INIT_STATUS.todo + '» ما لم يغيّرها فريق المدرسة في البرنامج.'));
    A.subjectPlans.forEach((p) => {
      add(h2(`خطة ${p.ar}`)); add(body([['الهدف: ', { bold: true }], p.goal, { tag: 'sug' }]));
      add(table(initHead, initRows(p.items), initW, { fs: 8.5, zebra: true }));
    });
    H1('الخطة المتكاملة على مستوى المدرسة');
    add(table(initHead, initRows(A.integrated), initW, { fs: 8.5, zebra: true }));
    const ip = A.initProgress;
    add(note(`تقدّم الخطط: ${ip.completionRate == null ? NAV : num(ip.completionRate) + '%'} مكتمل (${ip.counts.done} من ${ip.total}) · قيد التنفيذ ${ip.counts.doing} · متأخر ${ip.counts.late} · لم يبدأ ${ip.counts.todo}.`, { before: 100 }));
    H1('خارطة الطريق لـ12 أسبوعًا');
    add(note('أسابيع نسبية من لحظة انطلاق الخطة؛ لا تواريخ فعلية لأن المدرسة لم تحدد تاريخ البدء.'));
    add(table(['الأسبوع', 'المحور', 'المهام', 'المخرج', 'المسؤول'], A.roadmap.map((w) => [C(String(w.week), { bold: true }), { t: w.focus, bold: true }, w.tasks, w.deliverable, w.owner]), fit([0.8, 2, 6, 3, 2.4], LW), { zebra: true }));

    // ═══ المستهدفات والمتابعة ═══
    openSec(false); H1('المستهدفات والمتابعة');
    add(body(['المستهدف الرسمي من بطاقة نافس وحدها. مستهدف المدرسة المقترح يدخله فريق المدرسة ولا يُعرض في أي موضع كأنه رسمي.', { tag: 'src' }]));
    add(table(['المادة', C('الحالي ' + L), C('المستهدف الرسمي ' + L), C('الفجوة (نقطة)'), C('الرسمي 2030'), C('الفجوة عن 2030'), C('مستهدف المدرسة المقترح'), C('فجوته')], A.tracking.map((t) => [t.ar, C(pct(t.baseline), { bold: true }), C(pct(t.official.value)), t.gapOfficial == null ? C(NAV) : C(t.gapOfficial > 0 ? num(t.gapOfficial) : '✔ محقق', { bold: true }), C(pct(t.official2030.value) + (t.official2030.status === 'review' ? ' *' : '')), (typeof t.official2030.value === 'number' && typeof t.baseline === 'number') ? C(t.baseline >= t.official2030.value ? '✔ محقق' : num(Math.round((t.official2030.value - t.baseline) * 10) / 10), { bold: true }) : C(NAV), C(t.proposed.value == null ? 'لم يُحدد' : pct(t.proposed.value)), t.proposed.gapPp == null ? C('—') : dl(t.proposed.gapPp)]), fit([1.7, 1.1, 1.4, 1.1, 1.2, 1.1, 1.5, 1.0], PW), { zebra: true, fs: 9 }));
    add(note('* مستهدفا 2023 و2030 في البطاقة مقصوصان بصريًا في نسخة الطباعة (علامة ** غير مشروحة)، لذلك يبقيان «يحتاج إلى مراجعة» حتى يؤكدهما المستخدم.', { before: 80 }));
    add(barChart(A.tracking.map((t) => ({ name: t.ar + ' — الحالي', value: t.baseline, color: COL.school })).concat(A.tracking.map((t) => ({ name: t.ar + ' — المستهدف الرسمي', value: t.official.value, color: COL.target })))));
    add(h2('قياسات المتابعة'));
    const fRows = []; A.tracking.forEach((t) => t.followups.forEach((f) => { const c1 = NA.trackingCalc(t.baseline, t.official.value, f.value), c2 = NA.trackingCalc(t.baseline, t.proposed.value, f.value); fRows.push([t.ar, clean(f.label) || '—', C(pct(f.value), { bold: true }), dl(c1.absImprovement), C(c1.relImprovement == null ? NAV : signed(c1.relImprovement) + '%'), C(c1.completion == null ? NAV : pct(c1.completion)), C(c2.completion == null ? NAV : pct(c2.completion))]); }));
    if (fRows.length) add(table(['المادة', 'القياس', C('القيمة'), C('التحسن المطلق'), C('التحسن النسبي'), C('الإنجاز نحو الرسمي'), C('الإنجاز نحو المقترح')], fRows, fit([1.5, 2.4, 1, 1.3, 1.3, 1.5, 1.5], PW), { zebra: true, fs: 9.5 }));
    else add(body(['لم تُدخل المدرسة قياسات متابعة بعد؛ لا تُعرض نسب إنجاز.', { tag: 'na' }]));
    add(h2('صيغ الحساب'));
    bullets(['الفجوة بالنقاط المئوية = المستهدف − الحالي.', 'التحسن المطلق = قياس المتابعة − الحالي.', 'التحسن النسبي = التحسن المطلق ÷ الحالي × 100.', 'نسبة الإنجاز = (قياس المتابعة − الحالي) ÷ (المستهدف − الحالي) × 100، وتظهر فقط حين يكون المستهدف أعلى من الحالي.', 'حالات المبادرات: لم يبدأ / قيد التنفيذ / متأخر / مكتمل، يحددها فريق المدرسة.']);

    // ═══ القيود ═══
    H1('القيود والملاحظات', { pageBreak: true });
    bullets(['النتائج خاصة بالطلبة المختبرين فقط، ولا يُفترض أن غير المختبرين يشبهونهم.', 'كل عام فوج مختلف؛ لا تتبّع لنفس الطلبة، ولا دلالة إحصائية، ولا إسناد سببي.', 'لا نتائج لعام 2024 في البطاقة، ولا اتجاه تاريخي للمجالات الفرعية.', 'نصوص عربية في البطاقة المطبوعة ذات ترتيب حروف مختل في طبقة النص؛ أُصلحت أسماء الهوية بمطابقة التقرير المرجعي حين رُفع، وإلا ظلت «تحتاج إلى مراجعة».', 'سلاسل الرسوم (المملكة/الإدارة/المدرسة) مستنتجة من ترتيب الرسم في الملف، وتحقق منها التغير المعلن والتقرير المرجعي.', 'لا يدعم البرنامج التعرف الضوئي (OCR): الملف الممسوح ضوئيًا يُرفض برسالة واضحة.', 'الخطط والمبادرات والمسؤوليات والمدد والأهداف المرحلية مقترحات لا قرارات معتمدة.'].concat(A.refNotes || []));

    // ═══ ملحق الرسوم البيانية: الرسوم نفسها الواردة في نسخة PDF، صورًا عالية الدقة (تُحوَّل من SVG في البرنامج) ═══
    const CI = (input.chartImages || []).filter((c) => c && c.data && c.data.length && c.width > 0 && c.height > 0);
    if (CI.length && ImageRun) {
      openSec(false); H1('ملحق: الرسوم البيانية');
      add(note(`الرسوم البيانية الـ${CI.length} نفسها الموجودة في نسخة PDF من التقرير، مضمّنة صورًا عالية الدقة (الأرقام فيها من التحليل نفسه). يمكن نسخها أو تغيير حجمها في Word.`));
      CI.forEach((c) => {
        const w = Math.min(600, c.width), h = Math.round(c.height * w / c.width);
        add(para([[c.title, { size: 11, bold: true, color: '12406E' }]], { before: 160, after: 60, keepNext: true }));
        add(new Paragraph({ children: [new ImageRun({ type: 'png', data: c.data, transformation: { width: w, height: h }, altText: { title: c.title, description: c.title, name: c.title } })], alignment: AlignmentType.CENTER, spacing: { after: 160 }, keepLines: true }));
      });
    }

    // ═══ ملحق سجل المؤشرات (أفقي) ═══
    openSec(true); H1('ملحق: سجل المؤشرات المستخرجة');
    add(note('كل مؤشر مقروء من بطاقة نافس الرسمية مع صفحته وحالة التحقق منه.'));
    add(table(['الرمز', 'المؤشر', 'المادة', 'المجال الفرعي', C('السنة'), C('القيمة'), 'الوحدة', C('الصفحة'), 'الحالة', 'ملاحظات'], A.register.map((e) => [{ t: e.id, size: 8 }, { t: e.label, size: 8.5 }, e.subject ? (A.subjects.find((s) => s.id === e.subject) || {}).ar || e.subject : 'المجالات الثلاثة', { t: e.sub || (e.metric === 'lvl' ? 'مستوى الأداء' : '—'), size: 8.5 }, C(e.year || '—'), C(e.value == null ? NAV : num(e.value, e.unit === 'درجة' ? 2 : 1), { bold: true }), e.unit || '', C(e.page ? String(e.page) : '—'), { t: NE.ST_AR[e.status] + (e.reviewed ? ' (راجعه المستخدم)' : ''), color: STC[e.status], bold: true, size: 8.5 }, { t: (e.notes || []).join(' ') || '—', size: 8 }]), fit([2.3, 3.4, 1.1, 1.8, 0.6, 0.8, 0.9, 0.6, 1.6, 2.6], LW), { fs: 8.5, zebra: true }));

    // ═══ الغلاف والتجميع ═══
    const cover = [];
    cover.push(spacer(1200));
    cover.push(table(null, [[{ t: [['تقرير نافس التحليلي وخطة التحسين', { size: 30, bold: true, color: 'FFFFFF' }]], fill: NAVY, align: AlignmentType.CENTER, size: 30 }]], [PW]));
    cover.push(spacer(300));
    cover.push(para([[schoolName, { size: 26, bold: true, color: NAVY }]], { align: AlignmentType.CENTER, after: 160 }));
    [[txt('stage'), txt('grade')].filter(Boolean).join(' — '), txt('year') ? 'العام الدراسي ' + txt('year') : '', txt('admin')].filter(Boolean).forEach((t) => cover.push(para([[t, { size: 12, color: MUTE }]], { align: AlignmentType.CENTER, after: 60 })));
    cover.push(spacer(400));
    cover.push(para([['المصدر: بطاقة نافس الرسمية' + (S.printedAt ? ' (طُبعت ' + S.printedAt + ')' : ''), { size: 11, color: MUTE }]], { align: AlignmentType.CENTER, after: 60 }));
    cover.push(para([[`أُنشئ بتاريخ ${dateAr(now.toISOString())}`, { size: 10, color: MUTE }]], { align: AlignmentType.CENTER }));

    const hdr = () => new Header({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, spacing: { after: 60 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: TEAL, space: 4 } }, children: [run(`${schoolName} — تقرير نافس التحليلي وخطة التحسين`, { size: 9, color: MUTE })] })] });
    const ftr = () => new Footer({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['صفحة ', PageNumber.CURRENT, ' من ', PageNumber.TOTAL_PAGES], font: fontObj, rightToLeft: true, size: 18, sizeComplexScript: 18, color: MUTE, language: { value: 'ar-SA', bidirectional: 'ar-SA' } })] })] });
    const margin = { top: 1134, bottom: 1134, left: 1134, right: 1134, header: 567, footer: 567 };
    const docSections = [{ properties: { page: { margin, size: { width: 11906, height: 16838 } } }, children: cover }];
    sections.forEach((sc) => docSections.push({ properties: { page: { margin, size: sc.landscape ? { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE } : { width: 11906, height: 16838 } } }, headers: { default: hdr() }, footers: { default: ftr() }, children: sc.kids }));
    stats.sections = secNo;
    const hs = (id, size, color, before, after, bottom) => ({ id, name: id.replace('Heading', 'Heading '), basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: fontObj, size: size * 2, sizeComplexScript: size * 2, bold: true, boldComplexScript: true, color, rightToLeft: true }, paragraph: { spacing: { before, after }, keepNext: true, border: bottom ? { bottom: { style: BorderStyle.SINGLE, size: 8, color: TEAL, space: 4 } } : undefined } });
    const document = new Document({
      creator: schoolName, title: 'تقرير نافس التحليلي وخطة التحسين', subject: 'تحليل بطاقة نافس وخطة التحسين', description: 'مبني على التحليل المحفوظ في البرنامج (النسخة ' + (meta.revision != null ? meta.revision : '') + ')',
      styles: { default: { document: { run: { font: fontObj, size: 22, sizeComplexScript: 22, rightToLeft: true, language: { value: 'ar-SA', bidirectional: 'ar-SA' } }, paragraph: { spacing: { line: 300, lineRule: 'auto' } } } }, paragraphStyles: [hs('Heading1', 17, NAVY, 120, 160, true), hs('Heading2', 14, '12406E', 240, 100, false), hs('Heading3', 12, INK, 200, 80, false)] },
      numbering: { config: [{ reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.START, style: { paragraph: { indent: { start: 360, hanging: 260 } } } }] }] },
      sections: docSections,
    });
    return { document, summary: stats };
  }
  return { make };
});

/* ════════════════════════════════════════════════════════════
   GatReportDocx — «تقرير تحليل بطاقة القدرات والتحصيلي» بصيغة Word (DOCX) قابل للتحرير
   ────────────────────────────────────────────────────────────
   make(docx, input) يبني مستندًا عربيًا RTL من GatAnalysis.build نفسه (نفس أرقام PDF).
   • الرسوم أشرطة من خلايا ملوّنة وأرقام مكتوبة (قابلة للتحرير ولا تعتمد على اللون وحده)، وملحق اختياري بصور الرسوم نفسها.
   • القيمة المفقودة «غير متاح في المصدر» لا صفرًا. وسوم المصدر: من البطاقة / تقريبي من الرسم / محسوب / تحليل / توصية تحليلية.
   input: { A, now, chartImages?:[{title,data,width,height}] }
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./gat-analysis.js'));
  else root.GatReportDocx = factory(root.GatAnalysis);
})(typeof self !== 'undefined' ? self : this, function (GA) {
  'use strict';

  const FONT = 'Arial';
  const NAVY = '0B2A4A', TEAL = '0D9488', INK = '1B2B3F', MUTE = '4A596C', LINE = 'CBD5E1', SOFT = 'F3F6FA';
  const NAV = GA.NA, isNum = GA.isNum;
  const LVC = { high: '0E7C7B', medium: '7CC1BC', low: 'E7BB6A', veryLow: 'B8661A' }, LVT = { high: 'FFFFFF', medium: NAVY, low: NAVY, veryLow: 'FFFFFF' };
  const SERC = [['school', 'المدرسة', '0E7C7B'], ['admin', 'إدارة التعليم', '355C8C'], ['kingdom', 'المملكة', '8A97A8']];
  const TAG = { src: ['من البطاقة', '05603A'], gr: ['تقريبي من الرسم', '8A5100'], calc: ['محسوب', '0A4B8F'], ana: ['تحليل', '5B2A86'], sug: ['توصية تحليلية', '8A5100'], na: ['غير متاح', '8A1F17'] };
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const fmt = (v, d) => (isNum(v) ? String(Math.round(v * Math.pow(10, d == null ? 1 : d)) / Math.pow(10, d == null ? 1 : d)) : NAV);
  const pct = (v, d) => (isNum(v) ? fmt(v, d) + '%' : NAV);
  const sgn = (v, d, u) => (isNum(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), d) + (u || '') : NAV);
  const dateAr = (iso) => { try { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { year: 'numeric', month: 'long', day: 'numeric' }); } catch (_) { return ''; } };

  function make(docx, input) {
    const A = input && input.A;
    if (!A || !A.ok) throw new Error('GatReportDocx: لا يوجد تحليل صالح');
    const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, ShadingType, BorderStyle, Header, Footer, PageNumber, VerticalAlign, TableLayoutType, LevelFormat, ImageRun } = docx;
    const S = A.school || {};
    const txt = (k) => (S[k] && S[k].text ? clean(S[k].text) : '');
    const schoolName = clean(input.schoolName) || txt('name') || 'اسم المدرسة غير متوفر';
    const now = input.now ? new Date(input.now) : new Date();
    const fontObj = { ascii: FONT, hAnsi: FONT, cs: FONT, eastAsia: FONT };
    const run = (text, o) => { o = o || {}; const sz = Math.round((o.size || 11) * 2); return new TextRun({ text: String(text), font: fontObj, rightToLeft: true, size: sz, sizeComplexScript: sz, bold: !!o.bold, boldComplexScript: !!o.bold, color: o.color || INK, language: { value: 'ar-SA', bidirectional: 'ar-SA' } }); };
    const tagRun = (k) => run(' [' + TAG[k][0] + ']', { size: 8.5, color: TAG[k][1], bold: true });
    const runs = (parts, base) => (Array.isArray(parts) ? parts : [parts]).map((p) => (p && p.tag ? tagRun(p.tag) : Array.isArray(p) ? run(p[0], Object.assign({}, base, p[1])) : run(p, base)));
    function para(parts, o) {
      o = o || {};
      return new Paragraph({ children: runs(parts, { size: o.size, bold: o.bold, color: o.color }), bidirectional: true, alignment: o.align || AlignmentType.START, heading: o.heading, keepNext: !!o.keepNext, keepLines: o.keepLines !== false, pageBreakBefore: !!o.pageBreak,
        spacing: { before: o.before == null ? 0 : o.before, after: o.after == null ? 120 : o.after, line: o.line || 300, lineRule: 'auto' }, numbering: o.bullet ? { reference: 'bul', level: 0 } : undefined, shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined });
    }
    const h1 = (t, o) => para([[t, { size: 17, bold: true, color: NAVY }]], Object.assign({ heading: HeadingLevel.HEADING_1, before: 120, after: 160, keepNext: true }, o));
    const h2 = (t, o) => para([[t, { size: 14, bold: true, color: '12406E' }]], Object.assign({ heading: HeadingLevel.HEADING_2, before: 240, after: 100, keepNext: true }, o));
    const body = (parts, o) => para(parts, Object.assign({ size: 11 }, o));
    const bul = (parts, o) => para(parts, Object.assign({ size: 11, bullet: true, after: 60 }, o));
    const note = (parts, o) => para(parts, Object.assign({ size: 9, color: MUTE, after: 160 }, o));
    const spacer = (after) => new Paragraph({ children: [], spacing: { after: after == null ? 120 : after } });
    const PW = 9638;
    const bd = { style: BorderStyle.SINGLE, size: 4, color: LINE };
    const borders = { top: bd, bottom: bd, left: bd, right: bd, insideHorizontal: bd, insideVertical: bd };
    function cell(spec, width, o) {
      o = o || {};
      let c = spec; if (c == null || typeof c !== 'object' || Array.isArray(c) || c.tag) c = { t: c };
      const size = c.size || o.size || 10;
      return new TableCell({ children: [para(c.t == null ? '' : c.t, { size, bold: c.bold || o.bold, color: c.color || o.color, align: c.align || o.align, after: 0, line: 276 })], width: { size: width, type: WidthType.DXA }, columnSpan: c.span, verticalAlign: VerticalAlign.CENTER, shading: (c.fill || o.fill) ? { type: ShadingType.CLEAR, fill: c.fill || o.fill, color: 'auto' } : undefined, margins: { top: 60, bottom: 60, left: 90, right: 90 } });
    }
    function table(head, rows, widths, o) {
      o = o || {};
      const total = widths.reduce((a, b) => a + b, 0), trs = [];
      if (head) trs.push(new TableRow({ tableHeader: true, cantSplit: true, children: head.map((h, i) => cell({ t: (h && typeof h === 'object' && h.t != null) ? h.t : h, fill: NAVY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER }, widths[i], { size: o.fs || 10 })) }));
      rows.forEach((r, ri) => trs.push(new TableRow({ cantSplit: true, children: r.map((c, ci) => cell(c, widths[ci], { size: o.fs || 10, fill: o.zebra && ri % 2 ? SOFT : undefined })) })));
      return new Table({ rows: trs, width: { size: total, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders });
    }
    const fit = (arr, total) => { const s = arr.reduce((a, b) => a + b, 0) || 1; const out = arr.map((x) => Math.floor(x * total / s)); out[0] += total - out.reduce((a, b) => a + b, 0); return out; };
    const C = (t, o) => Object.assign({ t, align: AlignmentType.CENTER }, o || {});
    const NB = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

    /** شريط أفقي من خلايا ملوّنة: العرض المرسوم = القيمة ÷ max (المحور يبدأ من الصفر). */
    function barChart(items, max) {
      max = max || 100;
      const w = fit([3.4, 1.3, 5.3], PW), barW = w[2] - 180;
      const rows = items.map((it) => {
        const v = isNum(it.value) ? Math.max(0, Math.min(max, it.value)) : 0;
        const fillW = Math.max(30, Math.round(barW * v / max)), color = isNum(it.value) ? it.color : 'CBD5E1';
        const cw = fillW >= barW ? [barW] : [fillW, barW - fillW];
        const inner = new Table({ width: { size: barW, type: WidthType.DXA }, columnWidths: cw, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders: { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB },
          rows: [new TableRow({ height: { value: 240, rule: 'exact' }, children: cw.map((x, k) => new TableCell({ width: { size: x, type: WidthType.DXA }, children: [new Paragraph({ children: [], spacing: { after: 0, line: 200, lineRule: 'auto' } })], shading: { type: ShadingType.CLEAR, fill: k === 0 ? color : 'E8EDF3', color: 'auto' } })) })] });
        return new TableRow({ cantSplit: true, children: [cell({ t: it.name, size: 10 }, w[0]), cell({ t: it.label || pct(it.value), bold: true, align: AlignmentType.CENTER, color: isNum(it.value) ? it.color : MUTE, size: 10 }, w[1]),
          new TableCell({ children: [inner, new Paragraph({ children: [], spacing: { after: 0, line: 40, lineRule: 'exact' } })], width: { size: w[2], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 60, bottom: 60, left: 90, right: 90 } })] });
      });
      return new Table({ rows, width: { size: PW, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders });
    }
    /** شريط مكدّس لمستويات الأداء: خلية لكل مستوى بعرض نسبي (حد أدنى للقراءة) والنسبة مكتوبة داخلها. */
    function stackBar(t) {
      const lv = t.levels.filter((l) => isNum(l.value));
      if (!lv.length) return body(['نسب مستويات الأداء غير متاحة في البطاقة لهذا الاختبار.']);
      const w = fit(lv.map((l) => Math.max(l.value, 12)), PW);
      return new Table({ width: { size: PW, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders,
        rows: [new TableRow({ cantSplit: true, children: lv.map((l, i) => cell({ t: (l.value < 10 ? '' : l.ar + ' ') + pct(l.value) + (l.status === 'review' ? '*' : ''), fill: LVC[l.id], color: LVT[l.id], bold: true, align: AlignmentType.CENTER, size: 8.5 }, w[i])) })] });
    }
    /** سلّم مستويات الأداء: شرائح بعرض نسبي لحدود البطاقة (الصفر يمينًا) وصف أسفلها يحدّد موضع المتوسط. */
    function bandsBar(t) {
      const D = t.derived; if (!D || !D.bands || !isNum(t.avg)) return null;
      const order = D.bands.slice(); const w = fit(order.map((b) => Math.max(b.to - b.from, 8)), PW);
      const tot = order.reduce((a, b) => a + Math.max(b.to - b.from, 8), 0);
      const bandTbl = new Table({ width: { size: PW, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders,
        rows: [new TableRow({ cantSplit: true, children: order.map((b, i) => cell({ t: GA.LV_AR[b.id] + ' (' + b.from + '–' + b.to + ')', fill: LVC[b.id], color: LVT[b.id], bold: true, align: AlignmentType.CENTER, size: 8.5 }, w[i])) })] });
      // موضع المتوسط داخل الشرائح (بنفس تناسب عرضها الفعلي)
      let acc = 0, pos = 0; order.forEach((b, i) => { const span = Math.max(b.to - b.from, 8); if (t.avg >= b.from && t.avg < b.to + (i === 3 ? 0.0001 : 0)) pos = acc + ((t.avg - b.from) / (b.to - b.from || 1)) * w[i]; acc += w[i]; });
      pos = Math.round(Math.min(Math.max(pos, 600), PW - 600));
      const mw = [pos - 600, 1200, PW - pos - 600].map((x) => Math.max(x, 100));
      const NBD = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB };
      const markTbl = new Table({ width: { size: mw.reduce((a, b) => a + b, 0), type: WidthType.DXA }, columnWidths: mw, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders: NBD,
        rows: [new TableRow({ cantSplit: true, children: mw.map((x, k) => new TableCell({ width: { size: x, type: WidthType.DXA }, borders: { top: NB, bottom: NB, left: NB, right: NB }, children: [para(k === 1 ? [['▲ ' + fmt(t.avg, 1), { bold: true, color: NAVY, size: 10 }]] : '', { align: AlignmentType.CENTER, after: 0, size: 10 })] })) })] });
      return [bandTbl, markTbl];
    }
    /** جدول فوارق ملوّن (أخضر = المدرسة أعلى، كهرماني = أدنى) مع سهم يوضّح الاتجاه. */
    const gapRows = (items) => items.filter((x) => isNum(x[1])).map((x) => [x[0], C((x[1] > 0 ? '▲ ' : x[1] < 0 ? '▼ ' : '') + sgn(x[1], 2), { bold: true, color: x[1] > 0 ? '05603A' : x[1] < 0 ? '9A5B00' : MUTE })]);
    const list = (arr, tg) => (arr.length ? arr.map((x) => bul(tg ? [x, { tag: tg }] : x)) : [note('لا توجد بنود مدعومة بالبيانات المتاحة.')]);

    const sections = []; let cur = null;
    const openSec = () => { cur = { kids: [] }; sections.push(cur); };
    const add = function () { Array.prototype.slice.call(arguments).forEach((e) => { if (e) (Array.isArray(e) ? e : [e]).forEach((x) => cur.kids.push(x)); }); };
    let secNo = 0; const H1 = (t, o) => { secNo++; add(h1(secNo + '. ' + t, o)); };

    // ═══ الملخص التنفيذي ═══
    openSec(); H1('الملخص التنفيذي');
    add(body(['يعرض هذا التقرير نتائج مدرسة «' + schoolName + '» كما وردت في بطاقة القدرات والتحصيلي، مع حساب الفوارق والمؤشرات المشتقة وتحديد نقاط القوة وفرص التحسين' + (A.tests.length > 1 ? '، ويعرض كل اختبار على حدة.' : '.')]));
    add(table(['الاختبار', C('المختبرون'), C('المتوسط'), C('التغير'), C('المرتفع'), C('منخفض + منخفض جدًا'), C('فارق عن المملكة'), C('الترتيب على المملكة')],
      A.tests.map((t) => [{ t: t.title, bold: true, size: 9 }, C(isNum(t.tested) ? String(t.tested) : NAV), C(fmt(t.avg, 1)), C(sgn(t.change, 2, '%'), { color: isNum(t.change) ? (t.change < 0 ? '8A1F17' : '05603A') : MUTE }), C(pct(t.highShare)), C(pct(t.lowShare)), C(sgn(t.gapKingdom, 2)), C(t.ranking.kingdom && isNum(t.ranking.kingdom.pct) ? pct(t.ranking.kingdom.pct, 2) : NAV)]),
      fit([2.4, 1, 1, 1.1, 1, 1.4, 1.2, 1.4], PW), { zebra: true, fs: 9 }));
    if (A.overall.testedTotalNote) add(note([A.overall.testedTotalNote + ' ومقياسا الاختبارين مختلفان، فيُعرضان جنبًا إلى جنب دون المفاضلة بينهما.'], { before: 120 }));
    A.tests.forEach((t) => {
      add(h2('أبرز النتائج — ' + t.kind + (t.track ? ' (' + t.track + ')' : '')));
      add(para([['نقاط القوة', { bold: true, color: '05603A' }], { tag: 'ana' }], { after: 40, keepNext: true }));
      add(list(t.strengths.slice(0, 3)));
      add(para([['فرص التحسين', { bold: true, color: '8A4A00' }], { tag: 'ana' }], { after: 40, keepNext: true }));
      add(list(t.improvements.slice(0, 3)));
    });
    add(para([['تنبيه منهجي: ', { bold: true }], 'نقاط القوة وفرص التحسين والتوصيات تحليل مبني على أرقام البطاقة وليست نتائج رسمية صادرة عن المنصة. القيم الموسومة «تقريبي من الرسم» لم تُكتب أرقامًا في البطاقة بل قُدِّرت من هندسة الرسوم.'], { size: 9.5, fill: 'EFF6FF', before: 120 }));

    // ═══ مقارنة الاختبارين ═══
    if (A.compare) {
      const c = A.compare; openSec(); H1('مقارنة الاختبارين');
      add(body(['تضع هذه الصفحة الاختبارين جنبًا إلى جنب عبر مؤشرات نسبية لكل اختبار مقابل مرجعه.']));
      const metrics = [['متوسط المدرسة (رسم المقارنة)', (r) => pct(r.school, 2)], ['متوسط إدارة التعليم', (r) => pct(r.admin, 2)], ['متوسط المملكة', (r) => pct(r.kingdom, 2)], ['الفارق عن إدارة التعليم (نقطة)', (r) => sgn(r.gapAdmin, 2)], ['الفارق عن المملكة (نقطة)', (r) => sgn(r.gapKingdom, 2)], ['نسبة المستوى المرتفع', (r) => pct(r.high)], ['منخفض + منخفض جدًا', (r) => pct(r.low)], ['النسبة الترتيبية على المملكة', (r) => pct(r.rankK, 2)], ['النسبة الترتيبية على إدارة التعليم', (r) => pct(r.rankA, 2)], ['مقدار التغير', (r) => sgn(r.change, 2, '%')]];
      add(table(['المؤشر'].concat(c.rows.map((r) => C(r.title))), metrics.map((m) => [{ t: m[0], size: 9.5 }].concat(c.rows.map((r) => C(m[1](r), { bold: true })))), fit([3].concat(c.rows.map(() => 2.2)), PW), { zebra: true }));
      const bc = (title, key, color, dec) => { const items = c.rows.filter((r) => isNum(r[key])).map((r) => ({ name: r.title, value: r[key], color, label: pct(r[key], dec) })); if (items.length > 1) { add(h2(title)); add(barChart(items, 100)); } };
      bc('نسبة المستوى المرتفع في الاختبارين', 'high', '0E7C7B', 1); bc('نسبة المستويين المنخفض والمنخفض جدًا', 'low', 'B8661A', 1); bc('النسبة المئوية الترتيبية على المملكة', 'rankK', '0E7C7B', 2);
      add(h2('ملاحظات المقارنة')); add(list(c.notes, 'calc')); add(note(c.caution));
    }

    // ═══ فصل لكل اختبار ═══
    A.tests.forEach((t) => {
      openSec(); H1(t.kind + (t.track ? ' — ' + t.track : ''));
      add(table(['المؤشر', C('القيمة'), 'المصدر'], [
        ['عدد المختبرين', C(isNum(t.tested) ? String(t.tested) : NAV, { bold: true }), { t: [{ tag: isNum(t.tested) ? 'src' : 'na' }] }],
        ['متوسط الدرجات', C(fmt(t.avg, 1), { bold: true }), { t: [{ tag: isNum(t.avg) ? 'src' : 'na' }] }],
        ['مستوى الأداء بحسب المتوسط', C(t.perfLevel ? GA.LV_AR[t.perfLevel] : NAV, { bold: true }), { t: [{ tag: t.perfLevel ? 'calc' : 'na' }] }],
        ['مقدار التغير', C(sgn(t.change, 2, '%'), { bold: true, color: isNum(t.change) ? (t.change < 0 ? '8A1F17' : '05603A') : MUTE }), { t: [{ tag: isNum(t.change) ? 'src' : 'na' }] }],
      ], fit([4, 2, 3], PW), { zebra: true }));

      if (t.derived && t.derived.sentences.length) { add(h2('قراءات مشتقة من الأرقام')); add(list(t.derived.sentences, 'calc')); }
      const bb = bandsBar(t);
      if (bb) { add(h2('موقع المتوسط على سلّم مستويات الأداء')); add(bb); add(note('الشرائح بحسب حدود المستويات في البطاقة؛ ▲ = متوسط المدرسة (' + fmt(t.avg, 1) + ').' + (isNum(t.cmp.admin) ? ' متوسط إدارة التعليم ' + fmt(t.cmp.admin, 2) + '.' : '') + (isNum(t.cmp.kingdom) ? ' متوسط المملكة ' + fmt(t.cmp.kingdom, 2) + '.' : ''), { before: 60 })); }
      add(h2('توزيع الطلبة على مستويات الأداء'));
      add(stackBar(t));
      if (t.levels.some((l) => l.status === 'review')) add(note('* نسبة غير مكتوبة في البطاقة قُدّرت من عرض الشريحة في الرسم الأصلي.', { before: 60 }));
      const th = t.thresholds || {};
      const rng = (id) => { const x = th[id]; if (!x) return NAV; return x.min != null && x.max != null ? 'من ' + x.min + ' إلى أقل من ' + x.max : x.min != null ? 'من ' + x.min + ' فأكثر' : 'أقل من ' + x.max; };
      add(spacer(60));
      const cnt = (id) => { const c = t.derived && t.derived.counts.find((q) => q.id === id); return c && isNum(c.count) ? '≈ ' + c.count : NAV; };
      add(table(['مستوى الأداء', C('نسبة الطلبة'), C('العدد التقديري'), 'الحد من البطاقة', 'المصدر'], t.levels.map((l) => [{ t: l.ar, fill: LVC[l.id], color: LVT[l.id], bold: true }, C(pct(l.value), { bold: true }), C([cnt(l.id), { tag: 'calc' }]), rng(l.id), { t: [{ tag: !isNum(l.value) ? 'na' : l.source === 'graphic' ? 'gr' : 'src' }] }]), fit([2, 1.5, 1.8, 2.7, 2], PW)));
      add(note('العدد التقديري = النسبة × عدد المختبرين، مقرَّبًا لأقرب عدد صحيح؛ وليس رقمًا رسميًا.', { before: 60 }));

      add(h2('المقارنة بإدارة التعليم والمملكة' + (t.year ? ' (' + t.year + ')' : '')));
      const cmpItems = SERC.map((s) => ({ name: s[1], value: t.cmp[s[0]], color: s[2], label: pct(t.cmp[s[0]], 2) })).filter((x) => isNum(x.value));
      if (cmpItems.length >= 2 && isNum(t.cmp.school)) {
        add(barChart(cmpItems, 100));
        add(note('المحور يبدأ من الصفر وينتهي عند 100%.', { before: 60 }));
        add(table(['الجهة', C('متوسط درجة المختبرين'), C('فارق المدرسة عنها (نقطة مئوية)')], SERC.map((s) => [s[1], C(pct(t.cmp[s[0]], 2), { bold: true }), C(s[0] === 'school' ? '—' : sgn(isNum(t.cmp[s[0]]) && isNum(t.cmp.school) ? Math.round((t.cmp.school - t.cmp[s[0]]) * 100) / 100 : null, 2))]), fit([3, 3, 3.6], PW)));
        const gr = gapRows([['فارق المدرسة عن إدارة التعليم (نقطة)', t.gapAdmin], ['فارق المدرسة عن المملكة (نقطة)', t.gapKingdom]]);
        if (gr.length) { add(spacer(60)); add(table(['الفارق', C('القيمة')], gr, fit([6, 3], PW))); const rl = []; if (t.derived && isNum(t.derived.relAdmin)) rl.push('عن إدارة التعليم ' + sgn(t.derived.relAdmin, 1) + '% من متوسطها'); if (t.derived && isNum(t.derived.relKingdom)) rl.push('عن المملكة ' + sgn(t.derived.relKingdom, 1) + '% من متوسطها'); if (rl.length) add(note('الفارق النسبي (الفارق ÷ متوسط المرجع): ' + rl.join('، ') + '.', { before: 60 })); }
      } else add(body(['لا تتوفر في البطاقة قيم كافية للمقارنة لهذا الاختبار.']));

      add(h2('المجالات الفرعية'));
      if (t.subSorted.length) {
        add(barChart(t.subSorted.map((s) => ({ name: s.name, value: s.value, color: isNum(t.avg) && s.value < t.avg ? 'D9961F' : '0E7C7B', label: '≈' + pct(s.value) })), 100));
        add(note('القيم مقدّرة من طول الأعمدة في رسم البطاقة (دقة تقريبية)؛ الكهرماني = أقل من متوسط الاختبار.' + (isNum(t.avg) ? ' متوسط الاختبار: ' + fmt(t.avg, 1) + '.' : ''), { before: 60 }));
        if (t.derived && t.derived.subNote) add(note(t.derived.subNote, { before: 60 }));
        add(table(['المجال الفرعي', C('المتوسط التقريبي'), C('الانحراف عن متوسط المجالات'), 'المصدر'], t.subSorted.map((s) => [s.name, C(pct(s.value), { bold: true }), C(t.derived && isNum(t.derived.subMean) ? sgn(Math.round((s.value - t.derived.subMean) * 10) / 10, 1) : NAV), { t: [{ tag: 'gr' }] }]), fit([3, 2.2, 2.6, 2], PW), { zebra: true }));
      } else add(body(['لا تتضمن البطاقة تفصيلًا للمجالات الفرعية لهذا الاختبار.']));

      add(h2('الترتيب النسبي'));
      const rk = [['على مستوى المملكة', t.ranking.kingdom, '0E7C7B'], ['على مستوى إدارة التعليم', t.ranking.admin, '355C8C']].filter((r) => r[1] && isNum(r[1].pct));
      if (rk.length) {
        add(barChart(rk.map((r) => ({ name: r[0], value: r[1].pct, color: r[2], label: pct(r[1].pct, 2) })), 100));
        add(note('النسبة المئوية الترتيبية = (عدد المدارس − الرتبة) ÷ (عدد المدارس − 1) × 100 (100 = الأعلى).', { before: 60 }));
        add(table(['النطاق', C('النسبة المئوية الترتيبية'), C('الرتبة'), C('عدد المدارس'), C('ضمن أعلى (%)')], rk.map((r) => [r[0], C(pct(r[1].pct, 2), { bold: true }), C(isNum(r[1].rank) ? String(r[1].rank) : NAV), C(isNum(r[1].total) ? String(r[1].total) : NAV), C(isNum(r[1].rank) && isNum(r[1].total) && r[1].total > 0 ? pct(Math.round(r[1].rank / r[1].total * 1000) / 10, 1) : NAV)]), fit([3, 2.6, 1.4, 1.8, 1.8], PW)));
      } else add(body(['لا تتضمن البطاقة بيانات ترتيب لهذا الاختبار.']));

      add(h2('نقاط القوة')); add(list(t.strengths, 'ana'));
      add(h2('فرص التحسين')); add(list(t.improvements, 'ana'));
      add(h2('التوصيات'));
      if (t.recommendations.length) add(table(['#', 'التوصية ' + '(تحليلية)', 'مبنية على'], t.recommendations.map((r, i) => [C(String(i + 1)), r.text, { t: r.basis, size: 9 }]), fit([0.6, 6.4, 2.6], PW), { zebra: true }));
      else add(body(['لا توصيات مدعومة بالبيانات المتاحة.']));
      if (t.notes.length) add(note(['ملاحظات القراءة: ' + t.notes.join(' ')], { before: 100 }));
    });

    // ═══ أولويات المتابعة ═══
    if (A.priorities && A.priorities.length) {
      openSec(); H1('أولويات المتابعة');
      add(body(['بنود مرتّبة من الأرقام نفسها (الفجوات السلبية ثم اتجاه التغير ثم الفئات الدنيا ثم المجالات الأضعف ثم فرص الارتقاء)، ولكل بند مؤشر يُعاد قياسه في الدورة القادمة.', { tag: 'sug' }]));
      add(table(['#', 'الاختبار', 'المحور', 'ما تُظهره الأرقام', 'مؤشر المتابعة', C('القيمة الحالية')], A.priorities.map((x, i) => [C(String(i + 1)), { t: x.test, size: 9 }, { t: x.area, size: 9 }, { t: x.finding, size: 9 }, { t: x.measure, size: 9 }, C(x.value, { bold: true, size: 9 })]), fit([0.5, 1.8, 1.8, 3.4, 2.2, 1.2], PW), { zebra: true, fs: 9 }));
      add(note('الترتيب مبني على قواعد حسابية بسيطة وليس حكمًا تربويًا؛ وتقدّر إدارة المدرسة الأولويات الفعلية في ضوء سياقها.', { before: 100 }));
    }

    // ═══ ملحق الرسوم (صور اختيارية) ═══
    const CI = (input.chartImages || []).filter((c) => c && c.data && c.data.length && c.width > 0 && c.height > 0);
    if (CI.length && ImageRun) {
      openSec(); H1('ملحق: الرسوم البيانية');
      add(note('الرسوم نفسها الموجودة في نسخة PDF من التقرير، مضمّنة صورًا عالية الدقة.'));
      CI.forEach((c) => {
        const w = Math.min(600, c.width), h = Math.round(c.height * w / c.width);
        add(para([[c.title, { size: 11, bold: true, color: '12406E' }]], { before: 160, after: 60, keepNext: true }));
        add(new Paragraph({ children: [new ImageRun({ type: 'png', data: c.data, transformation: { width: w, height: h }, altText: { title: c.title, description: c.title, name: c.title } })], alignment: AlignmentType.CENTER, spacing: { after: 160 }, keepLines: true }));
      });
    }

    // ═══ الملحق: جودة البيانات ═══
    openSec(); H1('ملحق: جودة البيانات والمصادر');
    const SRC = { text: 'نص البطاقة', graphic: 'رسم (تقريبي)', calc: 'محسوب' }, STA = { verified: 'موثّق', review: 'يحتاج إلى مراجعة', missing: NAV };
    add(table(['البند', C('القيمة'), C('الصفحة'), 'المصدر', 'الحالة'], A.register.map((e) => [{ t: e.label, size: 8.5 }, C(e.value == null ? NAV : fmt(e.value, 2) + (e.unit === '%' ? '%' : ''), { size: 9 }), C(String(e.page)), { t: SRC[e.source] || e.source, size: 8.5 }, { t: STA[e.status] || e.status, size: 8.5, color: e.status === 'review' ? '8A4A00' : e.status === 'missing' ? '8A1F17' : '05603A' }]), fit([5.2, 1.6, 0.9, 1.7, 1.6], PW), { zebra: true, fs: 8.5 }));
    add(h2('حدود مستويات الأداء في البطاقة'));
    add(table(['الاختبار', C('مرتفع'), C('متوسط'), C('منخفض'), C('منخفض جدًا')], A.tests.map((t) => [{ t: t.title, size: 9 }].concat(['high', 'medium', 'low', 'veryLow'].map((id) => C(t.thresholds && t.thresholds[id] && t.thresholds[id].min != null ? (t.thresholds[id].max != null ? t.thresholds[id].min + ' – أقل من ' + t.thresholds[id].max : t.thresholds[id].min + ' فأكثر') : t.thresholds && t.thresholds[id] && t.thresholds[id].max != null ? 'أقل من ' + t.thresholds[id].max : NAV, { size: 9 })))), fit([2.6, 1.6, 1.8, 1.8, 1.8], PW), { zebra: true, fs: 9 }));
    add(h2('المصطلحات وطرق الحساب'));
    add(table(['المصطلح', 'المعنى / طريقة الحساب'], [['متوسط الدرجات', 'متوسط درجات المختبرين كما يرد في بطاقة المدرسة.'], ['الفارق عن المرجع', 'متوسط المدرسة − متوسط إدارة التعليم أو المملكة (من رسم المقارنة) بالنقاط المئوية.'], ['الفارق النسبي', 'الفارق ÷ متوسط المرجع × 100.'], ['النسبة المئوية الترتيبية', '(عدد المدارس − الرتبة) ÷ (عدد المدارس − 1) × 100؛ وكلما اقتربت من 100 كان الترتيب أعلى.'], ['ضمن أعلى (%)', 'الرتبة ÷ عدد المدارس × 100.'], ['العدد التقديري للطلبة', 'نسبة المستوى × عدد المختبرين، مقرَّبًا لأقرب عدد صحيح؛ تقدير لا رقم رسمي.'], ['تقريبي من الرسم', 'قيمة لم تُكتب رقمًا في البطاقة وقُدِّرت من هندسة الرسم.']].map((r) => [{ t: r[0], bold: true, size: 9.5 }, { t: r[1], size: 9.5 }]), fit([2.4, 7], PW), { zebra: true, fs: 9.5 }));
    const q = A.quality;
    if (q.issues.length) { add(h2('تنبيهات اتساق')); q.issues.forEach((x) => add(bul(x))); }
    if (q.review.length) { add(h2('قيم تحتاج مراجعة')); q.review.forEach((r) => add(bul(r.label + (r.note ? ' — ' + r.note : '')))); }
    add(note(['طريقة الاستخراج: قراءة نص ملف PDF وإحداثيات عناصره وألوان رسومه، وتُوسَم كل قيمة بمصدرها وصفحتها. فحوص الاتساق: مجموع المستويات ≈ 100%، تطابق متوسط الرسم مع المتوسط المكتوب، وتطابق النسبة الترتيبية مع الرتبة وعدد المدارس.'], { before: 160 }));

    // ═══ الغلاف والتجميع ═══
    const cover = [spacer(1200), table(null, [[{ t: [['تقرير تحليل بطاقة القدرات والتحصيلي', { size: 28, bold: true, color: 'FFFFFF' }]], fill: NAVY, align: AlignmentType.CENTER, size: 28 }]], [PW]), spacer(300),
      para([[schoolName, { size: 26, bold: true, color: NAVY }]], { align: AlignmentType.CENTER, after: 160 })];
    [[txt('stage'), txt('gender')].filter(Boolean).join(' — '), txt('region'), txt('admin'), A.tests.map((t) => t.title).join('، '), (function () { const y = A.tests.map((t) => t.year).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i); return y.length ? 'السنة المرجعية ' + y.join('، ') : ''; })()].filter(Boolean).forEach((t) => cover.push(para([[t, { size: 12, color: MUTE }]], { align: AlignmentType.CENTER, after: 60 })));
    cover.push(spacer(400));
    cover.push(para([['المصدر: بطاقة القدرات والتحصيلي' + (S.printedAt ? ' (طُبعت ' + S.printedAt + ')' : ''), { size: 11, color: MUTE }]], { align: AlignmentType.CENTER, after: 60 }));
    cover.push(para([['أُنشئ بتاريخ ' + dateAr(now.toISOString()), { size: 10, color: MUTE }]], { align: AlignmentType.CENTER }));
    const hdr = () => new Header({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, spacing: { after: 60 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: TEAL, space: 4 } }, children: [run(schoolName + ' — تقرير القدرات والتحصيلي', { size: 9, color: MUTE })] })] });
    const ftr = () => new Footer({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['صفحة ', PageNumber.CURRENT, ' من ', PageNumber.TOTAL_PAGES], font: fontObj, rightToLeft: true, size: 18, sizeComplexScript: 18, color: MUTE, language: { value: 'ar-SA', bidirectional: 'ar-SA' } })] })] });
    const margin = { top: 1134, bottom: 1134, left: 1134, right: 1134, header: 567, footer: 567 };
    const size = { width: 11906, height: 16838 };
    const docSections = [{ properties: { page: { margin, size } }, children: cover }].concat(sections.map((sc, i) => ({ properties: { page: { margin, size } }, headers: { default: hdr() }, footers: { default: ftr() }, children: sc.kids })));
    const hs = (id, sz, color, before, after, bottom) => ({ id, name: id.replace('Heading', 'Heading '), basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: fontObj, size: sz * 2, sizeComplexScript: sz * 2, bold: true, boldComplexScript: true, color, rightToLeft: true }, paragraph: { spacing: { before, after }, keepNext: true, border: bottom ? { bottom: { style: BorderStyle.SINGLE, size: 8, color: TEAL, space: 4 } } : undefined } });
    const document = new Document({
      creator: schoolName, title: 'تقرير تحليل بطاقة القدرات والتحصيلي', subject: 'تحليل بطاقة القدرات والتحصيلي', description: 'مبني على بيانات البطاقة المرفوعة',
      styles: { default: { document: { run: { font: fontObj, size: 22, sizeComplexScript: 22, rightToLeft: true, language: { value: 'ar-SA', bidirectional: 'ar-SA' } }, paragraph: { spacing: { line: 300, lineRule: 'auto' } } } }, paragraphStyles: [hs('Heading1', 17, NAVY, 120, 160, true), hs('Heading2', 14, '12406E', 240, 100, false)] },
      numbering: { config: [{ reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.START, style: { paragraph: { indent: { start: 360, hanging: 260 } } } }] }] },
      sections: docSections,
    });
    return { document, summary: { tests: A.tests.length, sections: sections.length, registerRows: A.register.length } };
  }
  return { make };
});

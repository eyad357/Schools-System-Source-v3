/* ════════════════════════════════════════════════════════════
   SelfEvalReport — «التقرير التحليلي للتقويم الذاتي» (Word / DOCX)
   ────────────────────────────────────────────────────────────
   يبني وثيقة Word عربية (RTL) قابلة للتحرير بالكامل — عناوين ونصوص وجداول حقيقية، لا صور للصفحات —
   من نموذج «التحليل والتقييم» الحالي نفسه (نفس المصدر الذي يبني «العرض القيادي»):
     AnalysisView.buildModel(الاستجابة المحفوظة /api/evaluation)  ←  AnalysisExport._derive / _diagnosis (مشتركان).

   قواعد البيانات (مفروضة في الكود):
     • لا قيم مخترعة. كل رقم يأتي من المُدخل. ما لا يتوفر يُكتب «غير متاح».
     • تمييز المصدر داخل الوثيقة: [من التقرير] نتائج منقولة · [محسوب] حسابات مباشرة بقاعدة معلنة ·
       [تحليل] تفسير مبني على النتائج · [مقترح] توصيات قابلة للتعديل · [غير متاح] يحتاج إدخالًا من المدرسة.
     • المبادرات والمسؤوليات والمدد والمخاطر مقترحات/إطار تعبئة — لا تُعرض كقرارات معتمدة ولا كتنفيذ فعلي.
     • حالة التنفيذ ونسبة الإنجاز لا تُملأ (لا بيانات تنفيذ في المصدر).
   الوحدة بلا اعتماد على DOM: تستقبل مكتبة docx وتُرجع { document, summary } ويتولى المستدعي التحزيم.
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./analysis-export.js'), require('./improvement-plans.js'), require('./report-style.js'), require('./report-ref-assets.js'));
  else root.SelfEvalReport = factory(root.AnalysisExport, root.ImprovementPlans, root.ReportStyle, root.ReportRefAssets);
})(typeof self !== 'undefined' ? self : this, function (AX, IP, RSx, RA) {
  'use strict';

  const FONT = 'Arial';
  const TARGET = AX.TARGET; // 90 — حد التميز في مفتاح مستويات التقرير (مرجع مقارنة وليس مستهدفًا معتمدًا)
  const TBD = 'غير متاح';
  const NA = 'غير متاح';
  const RS = RSx || { INK: '1B2B3F', SECOND: '3A495E', MUTE: '4A596C', legible: (h) => h };
  const NAVY = '0B2A4A', TEAL = '0D9488', INK = RS.INK, MUTE = RS.MUTE, LINE = 'CBD5E1', SOFT = 'F3F6FA';
  const ST = {
    excellent: { ar: 'التميز', color: '079455', tint: 'E6F6EE' },
    progress: { ar: 'التقدم', color: '1570EF', tint: 'E8F0FE' },
    launch: { ar: 'الانطلاق', color: 'B45309', tint: 'FDF0E1' },
    prep: { ar: 'التهيئة', color: 'D92D20', tint: 'FDECEB' },
  };
  const ORDER = ['excellent', 'progress', 'launch', 'prep'];
  const LEVEL = { prep: 'عاجلة', launch: 'عالية', progress: 'متوسطة' };            // مستوى الأولوية من فئة الأداء
  const TYPE_LABEL = { gov: 'حكومية', private: 'أهلية / عالمية', ec: 'الطفولة المبكرة - رياض الأطفال', se: 'تربية خاصة' };
  const TAG = {
    src: { ar: 'من التقرير', color: '05603A' },
    calc: { ar: 'محسوب', color: '0A4B8F' },
    ana: { ar: 'تحليل', color: '5B2A86' },
    sug: { ar: 'مقترح', color: '8A5100' },
    na: { ar: 'غير متاح', color: '8A1F17' },
  };

  const r2 = (v) => Math.round(v * 100) / 100;
  const pct = (v) => (v == null ? NA : r2(v) + '%');
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const codeCmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
  const stOf = (v) => (v == null ? null : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');
  const dateAr = (iso) => { try { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { year: 'numeric', month: 'long', day: 'numeric' }); } catch (_) { return ''; } };

  /** مؤشرات الخطة التفصيلية: كل مؤشر دون 75 (الانطلاق/التهيئة)؛ وإن قلّت عن 5 تُستكمل بأدنى المؤشرات دون حد التميز حتى 5؛ بحد أقصى 15. */
  function selectPriority(D) {
    const below75 = D.gaps.filter((i) => i.value < 75);
    let pick = below75.slice(0, 15);
    if (pick.length < 5) pick = D.gaps.slice(0, Math.min(5, D.gaps.length));
    return pick;
  }
  /** مسارات (مبادرات): المؤشرات ذات الأولوية مجمّعة بالمعيار، الأدنى نتيجة أولًا. */
  function tracksOf(P) {
    const map = new Map();
    P.forEach((i) => { const k = i.stdId || i.code; if (!map.has(k)) map.set(k, []); map.get(k).push(i); });
    return [...map.entries()].map(([stdId, list]) => ({ stdId, list: list.slice().sort((a, b) => a.value - b.value) }))
      .sort((a, b) => a.list[0].value - b.list[0].value || codeCmp(a.stdId, b.stdId));
  }

  function make(docx, input) {
    const { model: M, resp: R, school, images = {}, guide = {}, targets = null } = input;
    const {
      Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, ShadingType, BorderStyle,
      Header, Footer, PageNumber, PageOrientation, TableOfContents, ImageRun, VerticalAlign, TableLayoutType, LevelFormat,
    } = docx;
    const D = AX._derive(M);
    const KW = (M && M.reportType === 'external') ? 'الخارجي' : 'الذاتي';   // نوع التقرير المحلَّل: «التقويم الخارجي» لتقرير الهيئة الخارجي، والأصل «الذاتي»
    const schoolName = clean(input.schoolName) || '';
    const sNameOrNA = schoolName || 'اسم المدرسة غير متوفر';
    const now = input.now ? new Date(input.now) : new Date();
    const rep = (R && R.report) || {};
    const fam = targets && targets.targets ? targets.targets : {};
    const tgt = (level, id) => { const t = fam[level + ':' + id]; return t && typeof t.value === 'number' ? t.value : null; };
    const P = selectPriority(D);
    const PL = IP.build(M, { targets });     // المصدر المشترك لخطط المؤشرات (الواجهة + التقرير + العرض)
    const tracks = tracksOf(P);
    const hasGaps = D.gaps.length > 0;
    const allInds = M.inds.filter((i) => i.code).slice().sort((a, b) => codeCmp(a.code, b.code));
    const stats = { gaps: D.gaps.length, priority: P.map((i) => i.code), tracks: tracks.map((t) => t.stdId), indicators: allInds.length, plans: PL.verify, planCodes: PL.items.map((i) => i.code) };

    // ── لبنات النص ────────────────────────────────────────────
    // ملف «خطط تحسين المؤشرات» المستقل له سلّم أحجام أكبر (نص 12 · جداول 11.5 · عناوين 14–20) لراحة القراءة والطباعة؛ التقرير التحليلي يبقى بأحجامه المعتمدة.
    const BIG = !!input.plansOnly;
    const SZ = BIG ? { body: 12, note: 10.5, cell: 11.5, h1: 20, h2: 16, h3: 14, tag: 10 } : { body: 11, note: 9, cell: 10, h1: 17, h2: 14, h3: 12, tag: 8.5 };
    const fontObj = { ascii: FONT, hAnsi: FONT, cs: FONT, eastAsia: FONT };
    const run = (text, o = {}) => {
      const sz = Math.round((o.size || 11) * 2);
      return new TextRun({ text: String(text), font: fontObj, rightToLeft: true, size: sz, sizeComplexScript: sz, bold: !!o.bold, boldComplexScript: !!o.bold,
        italics: !!o.italics, italicsComplexScript: !!o.italics, color: RS.legible(o.color || INK), language: { value: 'ar-SA', bidirectional: 'ar-SA' } });
    };
    const tagRun = (k) => run(` [${TAG[k].ar}]`, { size: SZ.tag, color: TAG[k].color, bold: true });
    // parts: نص، أو مصفوفة أجزاء؛ الجزء = نص | [نص، خيارات] | { tag }
    function runs(parts, base = {}) {
      const arr = Array.isArray(parts) ? parts : [parts];
      return arr.map((p) => {
        if (p && p.tag) return tagRun(p.tag);
        if (Array.isArray(p)) return run(p[0], Object.assign({}, base, p[1]));
        return run(p, base);
      });
    }
    let KEEP = false; // أثناء بناء بطاقة: كل فقراتها keepNext فتبقى البطاقة كاملة في صفحة واحدة
    function para(parts, o = {}) {
      return new Paragraph({
        children: runs(parts, { size: o.size, bold: o.bold, color: o.color }), bidirectional: true,
        alignment: o.align || AlignmentType.START, heading: o.heading, keepNext: !!o.keepNext || KEEP, keepLines: o.keepLines !== false,
        pageBreakBefore: !!o.pageBreak, spacing: { before: o.before == null ? 0 : o.before, after: o.after == null ? 120 : o.after, line: o.line || 300, lineRule: 'auto' },
        numbering: o.bullet ? { reference: 'bul', level: 0 } : undefined, shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined,
      });
    }
    const h1 = (t, o = {}) => para([[t, { size: SZ.h1, bold: true, color: NAVY }]], Object.assign({ heading: HeadingLevel.HEADING_1, before: 120, after: 160, keepNext: true }, o));
    const h2 = (t, o = {}) => para([[t, { size: SZ.h2, bold: true, color: '12406E' }]], Object.assign({ heading: HeadingLevel.HEADING_2, before: 240, after: 100, keepNext: true }, o));
    const h3 = (t, o = {}) => para([[t, { size: SZ.h3, bold: true, color: INK }]], Object.assign({ heading: HeadingLevel.HEADING_3, before: 200, after: 80, keepNext: true }, o));
    const body = (parts, o = {}) => para(parts, Object.assign({ size: SZ.body }, o));
    const bul = (parts, o = {}) => para(parts, Object.assign({ size: SZ.body, bullet: true, after: 60 }, o));
    const note = (parts, o = {}) => para(parts, Object.assign({ size: SZ.note, color: MUTE, after: 160 }, o));
    const source = (k, txt) => para([['المصدر: ', { bold: true }], [txt, {}], { tag: k }], { size: SZ.note, color: MUTE, after: 200 });
    const spacer = (after = 120) => new Paragraph({ children: [], spacing: { after } });

    // ── الجداول ───────────────────────────────────────────────
    // خطط مُعدّة حديثًا (الطفولة المبكرة/التربية الخاصة): تُبيَّن صراحةً أنها ليست من ملفات الخطط المرجعية
    const newPlansNote = () => '';
    const PW = 9638, LW = 14570; // عرض المحتوى (dxa) عمودي / أفقي
    const bd = { style: BorderStyle.SINGLE, size: 4, color: LINE };
    const borders = { top: bd, bottom: bd, left: bd, right: bd, insideHorizontal: bd, insideVertical: bd };
    const nbd = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, noBorders = { top: nbd, bottom: nbd, left: nbd, right: nbd, insideHorizontal: nbd, insideVertical: nbd };
    // خلية: نص | {t:parts, fill, bold, color, align, span, size} | عناصر جاهزة (مصفوفة)
    function cell(spec, width, o = {}) {
      let c = spec;
      if (c == null || typeof c !== 'object' || Array.isArray(c) || c.tag || (c.__elements)) c = { t: c };
      const size = c.size || o.size || SZ.cell;
      let kids;
      if (c.el) kids = c.el;
      else {
        const parts = c.t == null ? '' : c.t;
        kids = [para(parts, { size, bold: c.bold || o.bold, color: c.color || o.color, align: c.align || o.align, after: 0, line: BIG ? 300 : 276, keepLines: true, keepNext: !!c.keep || !!o.keep })];
      }
      return new TableCell({
        children: kids, width: { size: width, type: WidthType.DXA }, columnSpan: c.span, verticalAlign: VerticalAlign.CENTER,
        shading: (c.fill || o.fill) ? { type: ShadingType.CLEAR, fill: c.fill || o.fill, color: 'auto' } : undefined,
        margins: o.compact ? { top: 36, bottom: 36, left: 80, right: 80 } : BIG ? { top: 80, bottom: 80, left: 120, right: 120 } : { top: 60, bottom: 60, left: 90, right: 90 },
      });
    }
    function table(head, rows, widths, o = {}) {
      const total = widths.reduce((a, b) => a + b, 0);
      const trs = [];
      if (head) trs.push(new TableRow({ tableHeader: true, cantSplit: true, children: head.map((h, i) => cell({ t: h, fill: o.headFill || NAVY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER }, widths[i], { size: o.fs || SZ.cell, keep: o.keepAll, compact: o.compact })) }));
      rows.forEach((r, ri) => {
        let ci = 0;
        trs.push(new TableRow({ cantSplit: true, children: r.map((c) => {
          const span = c && c.span ? c.span : 1; const w = widths.slice(ci, ci + span).reduce((a, b) => a + b, 0); ci += span;
          return cell(c, w, { size: o.fs || SZ.cell, fill: o.zebra && ri % 2 ? (o.zebraFill || SOFT) : undefined, keep: o.keepAll && ri < rows.length - 1, compact: o.compact });
        }) }));
      });
      return new Table({ rows: trs, width: { size: total, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders: o.plain ? noBorders : borders });
    }
    const fit = (arr, total) => { const s = arr.reduce((a, b) => a + b, 0); const out = arr.map((x) => Math.floor(x * total / s)); out[0] += total - out.reduce((a, b) => a + b, 0); return out; };
    const statusCell = (st) => ({ t: st ? ST[st].ar : NA, bold: true, color: st ? ST[st].color : MUTE, align: AlignmentType.CENTER });
    const valCell = (v, st) => ({ t: pct(v), bold: true, color: st ? ST[st].color : MUTE, align: AlignmentType.CENTER });

    // مخطط أشرطة قابل للتحرير (جدول بخلايا ملوّنة): الاسم | القيمة | شريط
    function barChart(items, total = PW) {
      const w = fit([4.2, 1.2, 4.6], total), barW = w[2] - 180;
      const rows = items.map((it) => {
        const v = it.value == null ? 0 : Math.max(0, Math.min(100, it.value));
        const fillW = Math.max(30, Math.round(barW * v / 100));
        const color = it.value == null ? 'CBD5E1' : ST[it.status || stOf(it.value)].color;
        const inner = new Table({
          width: { size: barW, type: WidthType.DXA }, columnWidths: fillW >= barW ? [barW] : [fillW, barW - fillW], layout: TableLayoutType.FIXED, visuallyRightToLeft: true,
          borders: { top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
          rows: [new TableRow({ height: { value: 240, rule: 'exact' }, children: (fillW >= barW ? [barW] : [fillW, barW - fillW]).map((cw, k) => new TableCell({ width: { size: cw, type: WidthType.DXA }, children: [new Paragraph({ children: [], spacing: { after: 0, line: 200, lineRule: 'auto' } })], shading: { type: ShadingType.CLEAR, fill: k === 0 ? color : 'E8EDF3', color: 'auto' } })) })],
        });
        return new TableRow({ cantSplit: true, children: [
          cell({ t: it.name, size: 10 }, w[0]), cell({ t: it.label || pct(it.value), bold: true, align: AlignmentType.CENTER, color: it.value == null ? MUTE : color, size: 10 }, w[1]),
          cell({ el: [inner, new Paragraph({ children: [], spacing: { after: 0, line: 40, lineRule: 'exact' } })] }, w[2]),
        ] });
      });
      return new Table({ rows, width: { size: total, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders });
    }

    function img(i, maxW) {
      if (!i || !i.data) return null;
      const bytes = i.data instanceof Uint8Array ? i.data : (typeof Buffer !== 'undefined' ? Buffer.from(String(i.data).replace(/^data:[^,]+,/, ''), 'base64') : Uint8Array.from(atob(String(i.data).replace(/^data:[^,]+,/, '')), (c) => c.charCodeAt(0)));
      const k = Math.min(1, maxW / i.w);
      return new ImageRun({ type: i.type || 'jpg', data: bytes, transformation: { width: Math.round(i.w * k), height: Math.round(i.h * k) },
        altText: { title: i.alt || 'صورة من تقرير الهيئة', description: i.alt || 'صورة منقولة من تقرير الهيئة', name: i.alt || 'image' } });
    }
    const imgPara = (i, maxW, alt, align) => { const r = img(Object.assign({ alt }, i), maxW); return r ? new Paragraph({ children: [r], alignment: align || AlignmentType.CENTER, spacing: { after: 100, line: 240, lineRule: 'auto' } }) : null; };

    // ── تعريفات مشتقة ─────────────────────────────────────────
    const stdOf = (i) => M.stdMap[i.stdId];
    const stdName = (i) => (stdOf(i) ? stdOf(i).name : i.stdName || i.stdId || NA);
    const domName = (i) => (M.domMap[i.domainId] ? M.domMap[i.domainId].name : i.domainName || ('المجال ' + i.domainId));
    const itext = (i) => i.text || 'نص المؤشر غير متاح في بنية البرنامج';
    const gapOf = (v) => r2(Math.max(0, TARGET - v));
    const evText = (i) => (i.ev ? `${i.ev.count} ملفًا — ${i.ev.complete ? 'مكتملة' : 'غير مكتملة'}` : NA);
    const provenance = (x) => (x.corrected ? 'قيمة أكّدتها/صحّحتها المدرسة' : x.computed ? 'محسوبة من المؤشرات — غير رسمية' : 'من تقرير الهيئة');
    const crowd = {}; D.gaps.forEach((i) => { crowd[i.stdId] = (crowd[i.stdId] || 0) + 1; });
    const children = []; // محتوى القسم الرئيسي (بعد الغلاف) — يُقسَّم لأقسام Word لاحقًا
    const sections = []; // {landscape, kids}
    let cur = null;
    const openSec = (landscape) => { cur = { landscape: !!landscape, kids: [] }; sections.push(cur); };
    const add = (...els) => els.forEach((e) => { if (e) cur.kids.push(e); });
    const W_ = () => (cur.landscape ? LW : PW);
    let secNo = 1;
    const H1 = (title, o) => { secNo++; add(h1(`${secNo}. ${title}`, o)); };

    // ═══ الصفحة الأولى بعد الغلاف: فهرس المحتويات ═══
    openSec(false);
    add(para([['فهرس المحتويات', { size: 20, bold: true, color: NAVY }]], { after: 200, before: 0 }));
    add(new TableOfContents('فهرس المحتويات', { hyperlink: true, headingStyleRange: '1-2' }));
    add(note('الفهرس مكتمل وروابط العناوين فيه تعمل. لإضافة أرقام الصفحات: اضغط بزر الفأرة الأيمن عليه ثم «تحديث الحقل» (أو Ctrl+A ثم F9).', { before: 120 }));

    // ═══ 2. البيانات الأساسية ═══
    H1('البيانات الأساسية', { pageBreak: true });
    {
      const wd = fit([3, 7], PW), rows = [];
      const push = (k, v, tag) => rows.push([{ t: k, bold: true, fill: SOFT }, { t: v ? (tag ? [clean(v), { tag }] : clean(v)) : [NA, { tag: 'na' }] }]);
      push('اسم المدرسة', schoolName, schoolName ? 'src' : null);
      push('المرحلة التعليمية', school && school.stage, 'src');
      push('نوع المدرسة (المحدد في البرنامج)', TYPE_LABEL[M.schoolType] || '', 'src');
      push('الرقم الوزاري', school && school.ministry_num, 'src');
      push('إدارة التعليم (كما أُدخلت في البرنامج)', school && school.admin_name, 'src');
      rows.push([{ t: 'المسار', bold: true, fill: SOFT }, { t: [NA, { tag: 'na' }] }]);
      rows.push([{ t: 'عدد الطلاب والمعلمين', bold: true, fill: SOFT }, { t: images.schoolCard ? ['تظهر الأرقام كما وردت في بطاقة بيانات المدرسة أدناه (صورة منقولة)، ولم تُحوَّل إلى نص لعدم الجزم بقراءتها.', { tag: 'src' }] : [NA, { tag: 'na' }] }]);
      push('ملف التقرير المحلَّل', rep.originalName, 'src');
      push('عدد صفحات التقرير', rep.pageCount ? String(rep.pageCount) : '', 'src');
      push('تاريخ إنشاء ملف التقرير', rep.pdfCreationDate ? dateAr(rep.pdfCreationDate) : '', 'src');
      push('تاريخ تحليل التقرير في البرنامج', R && R.savedAt ? dateAr(R.savedAt) : '', 'calc');
      add(table(null, rows, wd));
      add(note('«نوع المدرسة» و«المرحلة» و«الرقم الوزاري» و«إدارة التعليم» مأخوذة من بيانات المدرسة في البرنامج دون استنتاج من الاسم. لم تُضف أي إحصاءات غير موثقة.', { before: 100 }));
      if (R && R.schoolTypeAtAnalysis && R.currentSchoolType && R.schoolTypeAtAnalysis !== R.currentSchoolType) add(note([[`تنبيه: حُلِّل التقرير حين كان نوع المدرسة «${TYPE_LABEL[R.schoolTypeAtAnalysis] || R.schoolTypeAtAnalysis}»، والنوع الحالي «${TYPE_LABEL[R.currentSchoolType] || R.currentSchoolType}». يعتمد ربط المؤشرات على الرقم ضمن نوع المدرسة؛ قد تختلف المطابقة، فيُستحسن إعادة تحليل التقرير.`, { bold: true }]], { color: 'B45309' }));
      if (images.schoolCard) { add(h3('بطاقة بيانات المدرسة كما وردت في تقرير الهيئة'), imgPara(images.schoolCard, 560, 'بطاقة بيانات المدرسة من تقرير الهيئة'), note('صورة منقولة من الصفحة الأولى للتقرير؛ هي الجزء الوحيد من الوثيقة غير القابل للتحرير.')); }
      if (images.cycle) { add(h3('دورة التقويم'), imgPara(images.cycle, 320, 'دورة التقويم من تقرير الهيئة', AlignmentType.START)); }
    }

    // ═══ 3. الملخص التنفيذي ═══
    const Dg = AX._diagnosis(M, D);
    H1('الملخص التنفيذي', { pageBreak: true });
    {
      const o = M.overall;
      add(body([[o.value != null ? `بلغت النتيجة العامة للمدرسة في تقرير الهيئة ${pct(o.value)}${o.status ? ' (مستوى «' + ST[o.status].ar + '»)' : ''}.` : 'لم تُستخرج النتيجة العامة من التقرير.', {}], { tag: o.value != null ? 'src' : 'na' }]));
      add(body([[`حُلِّل ${D.total} مؤشرًا بنتائج مقروءة من أصل ${allInds.length} مؤشرًا في التقرير؛ منها ${D.counts.excellent} بمستوى التميز و${D.counts.progress} بالتقدم و${D.counts.launch} بالانطلاق و${D.counts.prep} بالتهيئة.`, {}], { tag: 'calc' }]));
      add(h3('أبرز نقاط القوة'));
      const strong = D.desc.filter((i) => i.value >= TARGET).slice(0, 5);
      if (D.domAsc.length) add(bul([[`أعلى المجالات نتيجة: «${D.domAsc[D.domAsc.length - 1].name}» (${pct(D.domAsc[D.domAsc.length - 1].value)}).`, {}], { tag: 'src' }]));
      strong.forEach((i) => add(bul([[`${i.code}: ${itext(i)} — ${pct(i.value)}`, {}], { tag: 'src' }])));
      if (!strong.length && !D.domAsc.length) add(body([NA, { tag: 'na' }]));
      add(h3('أهم فجوات التحسين'));
      if (hasGaps) {
        if (D.domAsc.length && D.domAsc[0].value < TARGET) add(bul([[`أدنى المجالات نتيجة: «${D.domAsc[0].name}» (${pct(D.domAsc[0].value)}).`, {}], { tag: 'src' }]));
        add(bul([[`${D.gaps.length} مؤشرًا دون حد التميز (${TARGET}%)، منها ${D.gaps.filter((i) => i.value < 75).length} دون 75%.`, {}], { tag: 'calc' }]));
        D.gaps.slice(0, 5).forEach((i) => add(bul([[`${i.code}: ${itext(i)} — ${pct(i.value)} (${ST[i.status].ar})`, {}], { tag: 'src' }])));
      } else add(body('لا توجد مؤشرات دون حد التميز في نتائج هذا التقرير؛ يتركز التوجه على استدامة الأداء.'));
      add(h3('أولويات تستحق اهتمام القيادة المدرسية'));
      if (hasGaps) {
        add(bul([['البدء بالمؤشرات الأدنى نتيجة: ' + P.slice(0, 3).map((i) => i.code).join('، ') + `، ثم بقية الخطط العلاجية فالتطويرية (لكل مؤشر منطبق خطة مستقلة: ${PL.verify.listed} خطة).`, {}], { tag: 'ana' }]));
        add(bul([[`حصر الجهد في ${tracks.length} مسارات تحسين مقترحة مجمّعة بالمعيار (انظر القسم «بطاقات المبادرات»).`, {}], { tag: 'sug' }]));
        add(bul([['تحديد المسؤولين والمدد والمستهدفات المعتمدة؛ فهي غير متوفرة في المصدر وتُترك للمدرسة.', {}], { tag: 'sug' }]));
      } else add(bul([['توثيق ممارسات المؤشرات المتميزة وتحديث الشواهد وإعادة التقييم في الدورة اللاحقة.', {}], { tag: 'sug' }]));
      add(note('كل ما سبق مبني على تقرير الهيئة المرفوع وحده. وسوم المصدر بين الأقواس توضح ما هو منقول وما هو محسوب أو تحليلي أو مقترح.'));
    }

    // ═══ 4. الملخص العام لنتائج التقويم ═══
    H1('الملخص العام لنتائج التقويم', { pageBreak: true });
    {
      const ov = M.overall;
      add(table(['البند', 'القيمة', 'المصدر / قاعدة الحساب'], [
        ['النتيجة العامة', valCell(ov.value, ov.status), ov.corrected ? 'قيمة أكّدتها المدرسة' : 'من تقرير الهيئة'],
        ['عدد المجالات التي أمكن استخراجها', { t: String(M.doms.length), align: AlignmentType.CENTER }, 'عدّ مباشر'],
        ['عدد المعايير', { t: String(M.stds.length), align: AlignmentType.CENTER }, 'عدّ مباشر'],
        ['عدد المؤشرات في التقرير / المقروءة القيمة', { t: `${allInds.length} / ${D.total}`, align: AlignmentType.CENTER }, 'المقروءة = التي لها قيمة رقمية موثوقة'],
        ['مؤشرات دون حد التميز (دون 90%)', { t: String(D.gaps.length), align: AlignmentType.CENTER }, `${D.gaps.length} من ${D.total} (${D.total ? r2(D.gaps.length / D.total * 100) : 0}%) — قاعدة: القيمة < 90 وفق مفتاح التقرير`],
        ['مؤشرات في الانطلاق أو التهيئة (دون 75%)', { t: String(D.counts.launch + D.counts.prep), align: AlignmentType.CENTER }, 'القيمة < 75'],
        ['مؤشرات تحتاج مراجعة قيمتها', { t: String(M.reviewItems.filter((x) => x.kind === 'indicators').length), align: AlignmentType.CENTER }, 'قيم لم تُقرأ بثقة كافية ولم تؤكدها المدرسة'],
        ['مؤشرات في البرنامج غير واردة في التقرير', { t: String(M.absent.length), align: AlignmentType.CENTER }, 'مقارنة بنية البرنامج بنتائج التقرير'],
      ], fit([4, 2, 4.2], PW), { zebra: true }));
      add(source('calc', 'عدّ وحساب مباشران من نتائج التقرير؛ النتيجة العامة منقولة كما وردت.'));
      add(h2('توزيع مستويات الأداء'));
      const dist = ORDER.map((k) => ({ name: ST[k].ar, value: D.total ? D.counts[k] / D.total * 100 : 0, status: k, label: `${D.counts[k]} — ${D.total ? r2(D.counts[k] / D.total * 100) : 0}%` }));
      add(barChart(dist));
      add(source('calc', 'نسبة كل مستوى = عدد مؤشراته ÷ عدد المؤشرات المقروءة؛ حدود المستويات (90/75/50) من مفتاح مستويات التقرير.'));
      add(h2('توزيع المؤشرات حسب المجال'));
      add(table(['المجال', 'النتيجة', 'التميز', 'التقدم', 'الانطلاق', 'التهيئة'], M.doms.map((d) => {
        const c = { excellent: 0, progress: 0, launch: 0, prep: 0 }; D.inds.filter((i) => i.domainId === d.id).forEach((i) => { c[i.status || stOf(i.value)]++; });
        return [d.name, valCell(d.value, d.status), ...ORDER.map((k) => ({ t: String(c[k]), align: AlignmentType.CENTER, color: c[k] ? ST[k].color : MUTE, bold: !!c[k] }))];
      }), fit([3.4, 1.3, 1, 1, 1, 1], PW), { zebra: true }));
      add(source('src', 'نتيجة المجال من التقرير (أو محسوبة إن لم تُقرأ، وتُوسم في قسم تحليل المجالات)؛ الأعداد محسوبة.'));
      add(h2('اكتمال الشواهد'));
      const withEv = D.inds.filter((i) => i.ev);
      if (withEv.length) {
        const done = withEv.filter((i) => i.ev.complete).length;
        add(body([[`لدى ${withEv.length} مؤشرًا بيانات شواهد في البرنامج؛ منها ${done} مؤشرًا مكتمل الشواهد و${withEv.length - done} غير مكتمل.`, {}], { tag: 'calc' }]));
        add(note('اكتمال الشواهد في البرنامج لا يدل على جودة الأداء، وقلتها لا تعني بالضرورة ضعفه. غياب شواهد في البرنامج لا يعني غيابها لدى المدرسة.'));
      } else add(body([['لا تتوفر بيانات شواهد مرتبطة بالمؤشرات في البرنامج حاليًا.', {}], { tag: 'na' }]));
    }

    // ═══ 5. تحليل المجالات ═══
    H1('تحليل المجالات', { pageBreak: true });
    M.doms.forEach((d, di) => {
      const stds = M.stds.filter((s) => s.domainId === d.id), inds = D.inds.filter((i) => i.domainId === d.id);
      add(h2(`المجال ${d.id}: ${d.name}`, di ? { pageBreak: true } : {}));
      const T = tgt('domain', d.id);
      add(table(null, [
        [{ t: 'نتيجة المجال', bold: true, fill: SOFT }, { t: [pct(d.value) + (d.status ? ' — ' + ST[d.status].ar : ''), { tag: d.value == null ? 'na' : (d.computed ? 'calc' : 'src') }], bold: true, color: d.status ? ST[d.status].color : MUTE }, { t: 'مصدر القيمة', bold: true, fill: SOFT }, provenance(d)],
        [{ t: 'عدد المعايير / المؤشرات', bold: true, fill: SOFT }, `${stds.length} / ${M.inds.filter((i) => i.domainId === d.id).length}`, { t: 'مستهدف المدرسة', bold: true, fill: SOFT }, T != null ? [pct(T), { tag: 'src' }] : TBD],
      ], fit([2.2, 3, 2, 2.6], PW)));
      add(spacer(80));
      if (stds.length) { add(barChart(stds.map((s) => ({ name: `${s.name} (${s.id})`, value: s.value, status: s.status })))); add(note(`نتائج معايير المجال — ${stds.some((s) => s.computed) ? 'القيم الموسومة «محسوبة» في جدول المعايير أدناه محسوبة من المؤشرات وليست رسمية.' : 'منقولة من التقرير.'}`, { before: 60 })); }
      add(table(['المعيار', 'النتيجة', 'المستوى', 'مصدر القيمة', 'مؤشرات دون التميز'], stds.map((s) => [s.name + ' (' + s.id + ')', valCell(s.value, s.status), statusCell(s.status), provenance(s), { t: String(inds.filter((i) => i.stdId === s.id && i.value < TARGET).length), align: AlignmentType.CENTER }]), fit([3.4, 1.2, 1.4, 2.3, 1.4], PW), { zebra: true }));
      add(spacer(60));
      add(h3('أبرز نقاط القوة'));
      const sts = inds.filter((i) => i.value >= TARGET).sort((a, b) => b.value - a.value).slice(0, 3);
      if (sts.length) sts.forEach((i) => add(bul([[`${i.code}: ${itext(i)} — ${pct(i.value)}`, {}], { tag: 'src' }]))); else add(body([['لا توجد مؤشرات بمستوى التميز في هذا المجال.', {}], { tag: 'calc' }]));
      add(h3('المؤشرات والفجوات التي تستحق التحسين'));
      const gp = inds.filter((i) => i.value < TARGET).sort((a, b) => a.value - b.value);
      if (gp.length) { gp.slice(0, 5).forEach((i) => add(bul([[`${i.code}: ${itext(i)} — ${pct(i.value)} (${ST[i.status].ar})، الفجوة عن 90%: ${gapOf(i.value)} نقطة`, {}], { tag: 'src' }]))); if (gp.length > 5) add(note(`+ ${gp.length - 5} مؤشرات أخرى دون التميز مفصلة في قسم تحليل المعايير والمؤشرات.`)); }
      else add(body([['لا توجد مؤشرات دون حد التميز في هذا المجال.', {}], { tag: 'calc' }]));
      add(h3('قراءة تحليلية'));
      if (inds.length) {
        const mn = inds[0], mx = inds[0]; let lo = inds[0], hi = inds[0]; inds.forEach((i) => { if (i.value < lo.value) lo = i; if (i.value > hi.value) hi = i; }); void mn; void mx;
        add(body([[`تراوحت نتائج مؤشرات المجال بين ${pct(lo.value)} (${lo.code}) و${pct(hi.value)} (${hi.code}) — تفاوت ${r2(hi.value - lo.value)} نقطة. ${gp.length === 0 ? 'جميع مؤشرات المجال بمستوى التميز.' : gp.length * 2 <= inds.length ? `تتركز الفجوات في ${gp.length} من ${inds.length} مؤشرات، فقد يكفي معالجتها بتدخلات محددة دون مراجعة المجال كله (فرضية تحتاج تحققًا من فريق المدرسة).` : `${gp.length} من ${inds.length} مؤشرات دون التميز، وقد يشير ذلك إلى مسألة شاملة في المجال (فرضية تحتاج تحققًا).`}`, {}], { tag: 'ana' }]));
      } else add(body([['لا توجد مؤشرات بقيم مقروءة لهذا المجال.', {}], { tag: 'na' }]));
    });

    // ═══ 6. تحليل المعايير والمؤشرات ═══
    H1('تحليل المعايير والمؤشرات', { pageBreak: true });
    add(body('تُعرض مؤشرات كل معيار بأسمائها ومعرّفاتها الرسمية كما في نتائج النظام دون دمج أو تعديل. عمود «القراءة» تصنيف مباشر: «قوة» عند 90% فأكثر، و«تحسين» دونها.'));
    M.stds.forEach((s) => {
      const rows = allInds.filter((i) => i.matched && i.stdId === s.id);
      if (!rows.length) return;
      add(h3(`${s.name} (${s.id}) — ${pct(s.value)}${s.status ? ' · ' + ST[s.status].ar : ''}`));
      add(table(['المؤشر', 'النتيجة', 'المستوى', 'القراءة', 'الأدلة في البرنامج', 'ملاحظات'], rows.map((i) => {
        const nt = []; if (i.review && !i.corrected) nt.push('قيمة تحتاج مراجعة'); if (i.corrected) nt.push('قيمة أكّدتها المدرسة'); if (i.value == null) nt.push('القيمة غير مقروءة'); if (i.priv) nt.push('مؤشر خاص بالمدارس الأهلية');
        return [{ t: [[i.code + ' — ', { bold: true }], itext(i)] }, valCell(i.value, i.status), statusCell(i.status), { t: i.value == null ? NA : i.value >= TARGET ? 'قوة' : 'تحسين', align: AlignmentType.CENTER, color: i.value == null ? MUTE : i.value >= TARGET ? ST.excellent.color : ST.launch.color, bold: true }, { t: evText(i), align: AlignmentType.CENTER }, nt.join('؛ ') || '—'];
      }), fit([3.9, 1.1, 1.3, 1, 1.8, 1.6], PW), { zebra: true, fs: 9.5 }));
    });
    add(source('src', 'النتائج منقولة من تقرير الهيئة؛ «القراءة» محسوبة بقاعدة 90%؛ أعداد الشواهد من بيانات البرنامج الحالية. لم تُخترع شواهد ولا ملاحظات ولا درجات.'));
    if (M.unmatched.length) {
      add(h3('مؤشرات وردت في التقرير ولم تُطابق بنية البرنامج'));
      add(table(['رقم المؤشر كما قُرئ', 'النتيجة', 'ملاحظة'], M.unmatched.map((i) => [{ t: i.code || '؟', bold: true }, valCell(i.value, i.status), i.badCode ? 'رقم المؤشر غير موثوق أو مكرر أو غير مطابق لبنية البرنامج' : 'غير موجود في بنية البرنامج الحالية']), fit([3, 1.5, 5], PW), { zebra: true }));
    }
    if (M.absent.length) {
      add(h3('مؤشرات في البرنامج غير واردة في نتائج التقرير'));
      add(table(['المؤشر', 'النص', 'الحالة'], M.absent.map((a) => [{ t: a.code, bold: true }, a.text, [NA, { tag: 'na' }]]), fit([1.4, 6.5, 1.8], PW), { zebra: true, fs: 9.5 }));
    }

    // ═══ 7. القراءة التحليلية الشاملة ═══
    H1('القراءة التحليلية الشاملة', { pageBreak: true });
    add(h3('حقائق يدعمها التقرير'));
    Dg.facts.forEach((t) => add(bul([[t, {}], { tag: 'src' }])));
    const strongStds = M.stds.filter((s) => s.value != null && s.value >= TARGET);
    if (strongStds.length) add(bul([[`معايير بمستوى التميز: ${strongStds.map((s) => '«' + s.name + '»').join('، ')}.`, {}], { tag: 'src' }]));
    add(h3('أنماط وفجوات مشتركة'));
    const multi = Object.keys(crowd).filter((k) => crowd[k] >= 2).sort((a, b) => crowd[b] - crowd[a]);
    if (multi.length) multi.slice(0, 5).forEach((k) => { const sd = M.stdMap[k]; add(bul([[`معيار «${sd ? sd.name : k}» يضم ${crowd[k]} مؤشرات دون التميز (${D.gaps.filter((i) => i.stdId === k).map((i) => i.code).join('، ')}).`, {}], { tag: 'calc' }])); });
    else add(body([['لا يتكرر أكثر من مؤشر دون التميز داخل معيار واحد؛ الفجوات متفرقة.', {}], { tag: 'calc' }]));
    add(h3('فرضيات تحليلية تحتاج إلى تحقق'));
    Dg.hyp.forEach((t) => add(bul([[t, {}], { tag: 'ana' }])));
    add(note('تقرير الهيئة لا يذكر أسباب النتائج؛ لذلك تُعد التفسيرات أعلاه فرضيات حتى يتحقق منها فريق المدرسة ببيانات الأداء الفعلية.'));
    add(h3('أسئلة للتحقق قبل القرار'));
    Dg.qs.forEach((t) => add(bul([[t, {}], { tag: 'ana' }])));

    // ═══ خطط التحسين: خطة مستقلة لكل مؤشر منطبق (المصدر: ImprovementPlans — نفسه للواجهة والعرض القيادي) ═══
    const L = (t) => ({ t, bold: true, fill: SOFT });
    const CHK = (a) => a.map((x) => '□ ' + x).join('   ');

    /** القسم 12: تحليل تفصيلي ديناميكي من نتائج المدرسة الفعلية فقط (يحل محل خطط المؤشرات التفصيلية في هذا التقرير). */
    function analysisDeep() {
      openSec(false);
      H1('التحليل التفصيلي للنتائج والمقارنات', { pageBreak: true });
      const I = D.inds;
      if (!I.length) { add(body([['لا توجد نتائج مؤشرات مقروءة تكفي لإعداد تحليل تفصيلي.', {}], { tag: 'na' }])); return; }
      const sdv = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) * (x - m)))); };
      const gapV = (i) => Math.max(0, TARGET - i.value);
      const totalGap = I.reduce((s, i) => s + gapV(i), 0);
      add(body([[`يبني هذا القسم قراءة أعمق على ${I.length} مؤشرًا لها نتائج مقروءة في تقرير الهيئة${D.doms.length ? ' موزعة على ' + D.doms.length + ' مجالات' : ''}، ويقيس كل فجوة بالنقاط عن مرجع التميز (${TARGET}%). ما يُحسب من أرقام التقرير موسوم «محسوب»، وما يتجاوز ذلك موسوم «تحليل» أو «مقترح» ويحتاج إلى تحقق فريق المدرسة.`, {}], { tag: 'ana' }]));
      // 12.1 المجالات: حصة كل مجال من الفجوة الكلية
      const rows = M.doms.map((d) => {
        const xs = I.filter((i) => String(i.domainId) === String(d.id)); if (!xs.length) return null;
        const vs = xs.map((i) => i.value), g = xs.reduce((s, i) => s + gapV(i), 0);
        return { d, n: xs.length, avg: mean(vs), lo: Math.min.apply(null, vs), hi: Math.max.apply(null, vs), sd: sdv(vs), low: xs.filter((i) => i.value < 75).length, g, share: sh(g), ishare: r2(xs.length * 100 / I.length) };
      }).filter(Boolean);
      if (rows.length) {
        add(h2('مقارنة المجالات: أين تتركز الفجوة؟'));
        add(barChart(rows.map((r) => ({ name: `${r.d.name} (${r.d.id})`, value: r.share, status: r.d.status || stOf(r.avg), label: r.share + '%' }))));
        add(note('الأشرطة تبيّن حصة كل مجال من إجمالي الفجوة عن 90% (بالنقاط)، لا نتيجة المجال نفسها.', { before: 40 }));
        add(table(['المجال', 'المؤشرات', 'متوسط المؤشرات', 'الأدنى', 'الأعلى', 'المدى (نقطة)', 'دون 75%', 'حصة الفجوة'], rows.map((r) => [
          { t: `${r.d.name} (${r.d.id})`, size: 9 }, { t: String(r.n), align: AlignmentType.CENTER }, valCell(r.avg, stOf(r.avg)), valCell(r.lo, stOf(r.lo)), valCell(r.hi, stOf(r.hi)),
          { t: String(r2(r.hi - r.lo)), align: AlignmentType.CENTER }, { t: String(r.low), align: AlignmentType.CENTER, bold: r.low > 0, color: r.low ? ST.prep.color : MUTE }, { t: r.share + '%', bold: true, align: AlignmentType.CENTER },
        ]), fit([3, 1.3, 1.4, 1, 1, 1.2, 1, 1.2], PW), { zebra: true, fs: 9 }));
        add(h3('توزيع مستويات المؤشرات في كل مجال'));
        add(stackChart(rows.map((r) => ({ name: `${r.d.name} (${r.d.id})`, segs: segsOf(distOf(I.filter((i) => String(i.domainId) === String(r.d.id)))) }))));
        legendP();
        add(source('calc', 'المتوسطات والمدى وحصص الفجوة محسوبة من نتائج المؤشرات في تقرير الهيئة؛ متوسط المؤشرات قد يختلف عن نتيجة المجال المعتمدة لاختلاف طريقة الحساب.'));
        const top = rows.slice().sort((a, b) => b.share - a.share)[0], over = rows.filter((r) => r.share - r.ishare >= 5 && r.share > 0).sort((a, b) => (b.share - b.ishare) - (a.share - a.ishare));
        if (totalGap <= 0) add(body([['لا توجد فجوة عن حد التميز في أي مؤشر؛ يتركز التحليل على الاستدامة والتوثيق.', {}], { tag: 'calc' }]));
        else {
          add(bul([[`أكبر المجالات إسهامًا في الفجوة «${top.d.name}» بحصة ${top.share}% من إجمالي الفجوة${top.share >= 40 ? '، أي أن الفجوة متركزة فيه وأي تحسين فيه ينعكس مباشرة على النتيجة العامة' : '، فالفجوة موزعة نسبيًا ولا يكفي معها التركيز على مجال واحد'}.`, {}], { tag: 'calc' }]));
          if (over.length) add(bul([[`مجالات حصتها من الفجوة أعلى من حصتها من عدد المؤشرات: ${over.slice(0, 3).map((r) => `«${r.d.name}» (${r.share}% من الفجوة مقابل ${r.ishare}% من المؤشرات)`).join('، ')}.`, {}], { tag: 'calc' }]));
        }
      }
      // 12.2 التفاوت داخل المجالات
      const spread = rows.filter((r) => r.n >= 3).sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));
      if (spread.length) {
        add(h2('التفاوت داخل المجالات'));
        spread.slice(0, 4).forEach((r) => { const m = r.hi - r.lo; add(bul([[`«${r.d.name}»: تراوحت المؤشرات بين ${pct(r.lo)} و${pct(r.hi)} (مدى ${r2(m)} نقطة، انحراف معياري ${r2(r.sd)}) — ${m >= 40 ? 'تفاوت كبير' : m >= 20 ? 'تفاوت متوسط' : 'تقارب نسبي'}.`, {}], { tag: 'calc' }])); });
        const wide = spread.filter((r) => r.hi - r.lo >= 40);
        if (wide.length) add(bul([[`فرضية: التفاوت الكبير داخل ${wide.slice(0, 2).map((r) => '«' + r.d.name + '»').join(' و')} قد يشير إلى اختلاف انتظام التطبيق أو اكتمال الشواهد بين مؤشراته لا إلى ضعف عام في المجال؛ يلزم فحص المؤشرات الدنيا قبل تعميم أي إجراء.`, {}], { tag: 'ana' }]));
        else add(bul([['فرضية: تقارب مؤشرات المجالات يرجّح أن الأداء يتأثر بعوامل مشتركة على مستوى المجال (قيادة، سياسات، موارد) أكثر منه بحالات متفرقة.', {}], { tag: 'ana' }]));
      }
      // 12.3 المعايير: الأقوى والأضعف مقارنة بمجالها
      const sv = D.stdsAsc;
      if (sv.length >= 2) {
        add(h2('المعايير: الأقوى والأضعف'));
        const pick = sv.length >= 6 ? sv.slice(0, 3).concat(sv.slice(-3)) : sv;
        add(barChart(pick.map((s) => ({ name: `${s.name} (${s.id})`, value: s.value, status: s.status || stOf(s.value) }))));
        const dv = (s) => { const d = M.domMap[s.domainId]; return d && d.value != null ? r2(s.value - d.value) : null; };
        add(table(['المعيار', 'النتيجة', 'المستوى', 'الفرق عن نتيجة مجاله', 'مؤشرات دون التميز'], pick.map((s) => { const x = dv(s), n = I.filter((i) => i.stdId === s.id && i.value < TARGET).length; return [
          { t: `${s.name} (${s.id})`, size: 9 }, valCell(s.value, s.status || stOf(s.value)), statusCell(s.status || stOf(s.value)),
          { t: x == null ? NA : (x > 0 ? '+' : '') + x + ' نقطة', align: AlignmentType.CENTER, color: x == null ? MUTE : x < 0 ? ST.prep.color : ST.excellent.color, bold: true }, { t: String(n), align: AlignmentType.CENTER }]; }),
          fit([4, 1.2, 1.3, 1.8, 1.4], PW), { zebra: true, fs: 9 }));
        add(source('calc', 'الفرق = نتيجة المعيار − نتيجة مجاله كما وردت في التقرير.'));
        const w = sv[0], b = sv[sv.length - 1];
        add(body([[`الفارق بين أعلى المعايير «${b.name}» (${pct(b.value)}) وأدناها «${w.name}» (${pct(w.value)}) هو ${r2(b.value - w.value)} نقطة${b.value - w.value >= 30 ? '، وهو فارق واسع يستدعي توجيه الجهد إلى المعايير الدنيا قبل غيرها' : '، وهو فارق محدود يدل على تقارب مستوى الأداء بين المعايير'}.`, {}], { tag: 'calc' }]));
      }
      // 12.4 تركّز الفجوة في المؤشرات
      if (totalGap > 0) {
        add(h2('تركّز الفجوة في المؤشرات'));
        let acc = 0, k = 0; const tl = D.gaps.slice(0, 8).map((i) => { acc += gapV(i); k++; return [i, sh(acc)]; });
        let need = 0, a2 = 0; for (const i of D.gaps) { a2 += gapV(i); need++; if (a2 >= totalGap / 2) break; }
        add(body([[`يكفي معالجة ${need} من أصل ${D.gaps.length} مؤشرًا دون التميز لتغطية نصف الفجوة الكلية تقريبًا؛ ${need <= Math.ceil(D.gaps.length / 4) ? 'فالفجوة مركّزة في عدد قليل من المؤشرات ويُوصى بمعالجتها أولًا' : 'فالفجوة موزعة على عدد كبير من المؤشرات ويلزم تجميعها في مسارات مشتركة'}.`, {}], { tag: 'calc' }]));
        add(table(['المؤشر', 'النتيجة', 'المستوى', 'الفجوة عن 90%', 'التراكمي من الفجوة'], tl.map(([i, c]) => [
          { t: [[i.code + ' — ', { bold: true }], itext(i)], size: 9 }, valCell(i.value, i.status || stOf(i.value)), statusCell(i.status || stOf(i.value)), { t: String(r2(gapV(i))), align: AlignmentType.CENTER, bold: true }, { t: c + '%', align: AlignmentType.CENTER }]),
          fit([5.6, 1.1, 1.3, 1.3, 1.5], PW), { zebra: true, fs: 9 }));
        add(source('calc', 'ترتيب المؤشرات تصاعديًا بالنتيجة (الأكبر فجوة أولًا) من تقرير الهيئة؛ التراكمي نسبة إلى مجموع الفجوات.'));
      }
      // 12.5 قريبة من التميز + حرجة
      const crit = D.asc.filter((i) => i.value < 50);
      if (D.nearExc.length || crit.length) {
        add(h2('فرص سريعة وحالات حرجة'));
        if (D.nearExc.length) add(bul([[`${D.nearExc.length} مؤشرًا بين 85% و90% (أقرب إلى التميز): ${D.nearExc.slice(0, 4).map((i) => `${i.code} (${pct(i.value)})`).join('، ')}${D.nearExc.length > 4 ? ' ...' : ''}. معالجتها لا تحتاج مبادرات كبيرة، وقد يكفي لسد فجوتها استكمال التوثيق أو الشواهد (فرضية تحتاج تحققًا).`, {}], { tag: 'calc' }]));
        if (crit.length) add(bul([[`${crit.length} مؤشرًا دون 50% (مرحلة التهيئة)، أدناها ${crit.slice(0, 3).map((i) => `${i.code} (${pct(i.value)})`).join('، ')}: تستحق معالجة عاجلة ومتابعة أقصر دورة.`, {}], { tag: 'calc' }]));
      }
      // 12.6 من النتائج إلى الأولويات
      add(h2('من النتائج إلى الأولويات والتوصيات'));
      const c = D.counts, tiers = [
        ['عاجلة', 'أقل من 50% (التهيئة)', c.prep, 'خطة علاجية بمسؤول ومدة قصيرة ومتابعة أسبوعية أو نصف شهرية'],
        ['عالية', 'من 50% إلى أقل من 75% (الانطلاق)', c.launch, 'معالجة الأسباب المشتركة داخل المعيار الواحد بمبادرة واحدة بدل مبادرات متفرقة'],
        ['متوسطة', 'من 75% إلى أقل من 90% (التقدم)', c.progress, 'استكمال الشواهد وتثبيت الممارسة لنقلها إلى التميز'],
        ['استدامة', '90% فأكثر (التميز)', c.excellent, 'توثيق الممارسات الناجحة ونشرها داخل المدرسة'],
      ].filter((t) => t[2] > 0);
      add(table(['الأولوية', 'النطاق', 'عدد المؤشرات', 'توجيه تنفيذي مقترح'], tiers.map((t) => [{ t: t[0], bold: true }, t[1], { t: String(t[2]), align: AlignmentType.CENTER, bold: true }, t[3]]), fit([1.2, 2.8, 1.7, 4.8], PW), { zebra: true, fs: 9.5 }));
      add(source('sug', 'الأعداد من التقرير؛ التوجيهات مقترحة وتُعتمد من لجنة التقويم وقيادة المدرسة.'));
      const rec = [];
      if (rows.length && totalGap > 0) { const top = rows.slice().sort((a, b) => b.share - a.share)[0]; rec.push(`ابدأ بمجال «${top.d.name}» لأنه الأكبر إسهامًا في الفجوة (${top.share}%).`); }
      if (sv.length >= 2 && sv[0].value < 75) rec.push(`عيّن مسؤولًا لمعيار «${sv[0].name}» (${pct(sv[0].value)}) بصفته أدنى المعايير، وراجع تقدمه في دورة متابعة قصيرة.`);
      if (D.nearExc.length) rec.push(`خصص أسبوعين لاستكمال شواهد المؤشرات القريبة من التميز (${D.nearExc.length}) لتحقيق مكاسب سريعة.`);
      if (c.excellent) rec.push(`وثّق ممارسات ${c.excellent} مؤشرًا متميزًا واستفد منها في المؤشرات الأضعف داخل المجال نفسه.`);
      if (rec.length) { add(h3('توصيات تنفيذية مستخلصة')); rec.forEach((t) => add(bul([[t, {}], { tag: 'sug' }]))); }
      add(note('أسباب التفاوت لا يذكرها تقرير الهيئة؛ فالفرضيات الواردة هنا تحتاج تحققًا ببيانات المدرسة (شواهد، ملاحظات صفية، سجلات) قبل بناء قرار عليها. خطة كل مؤشر على حدة متاحة في تقرير «خطط تحسين المؤشرات» المستقل.', { before: 80 }));
    }
    // ═══ الدراسة الموسّعة: المجالات ← المعايير ← المؤشرات ← خطة المتابعة (من بيانات التقرير الفعلية فقط) ═══
    const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    const totalGapAll = D.inds.reduce((s, i) => s + Math.max(0, TARGET - i.value), 0);
    const sh = (x) => (totalGapAll > 0 ? r2(x * 100 / totalGapAll) : 0);
    const stKey = (i) => i.status || stOf(i.value);
    const shortT = (t, n = 62) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
    const distOf = (xs) => { const c = { excellent: 0, progress: 0, launch: 0, prep: 0 }; xs.forEach((i) => { c[stKey(i)]++; }); return c; };
    const segsOf = (c) => ['excellent', 'progress', 'launch', 'prep'].map((k) => ({ n: c[k], color: ST[k].color }));
    const chunks = (a, n) => { const o = []; for (let k = 0; k < a.length; k += n) o.push(a.slice(k, k + n)); return o; };
    const legendP = () => add(body([['■ ', { color: ST.excellent.color }], ['التميز (90%+)   ', {}], ['■ ', { color: ST.progress.color }], ['التقدم (75–<90)   ', {}], ['■ ', { color: ST.launch.color }], ['الانطلاق (50–<75)   ', {}], ['■ ', { color: ST.prep.color }], ['التهيئة (<50)', {}]], { size: 9, after: 80 }));
    function stackChart(items, total = PW) {
      const w = fit([4.2, 5.8], total), bw = w[1] - 220;
      const rows = items.map((it) => {
        const sg = it.segs.filter((x) => x.n > 0), tot = sg.reduce((s, x) => s + x.n, 0);
        if (!tot) return [{ t: it.name, size: 10 }, { t: 'لا مؤشرات مقروءة', color: MUTE, size: 9 }];
        const inner = table(null, [sg.map((x) => ({ t: String(x.n), fill: x.color, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER }))], fit(sg.map((x) => Math.max(x.n, tot * 0.07)), bw), { plain: true, fs: 9, compact: true });
        return [{ t: it.name, size: 10 }, { el: [inner] }];
      });
      return table(null, rows, w, { fs: 10 });
    }
    const gapSum = (xs) => xs.reduce((s, i) => s + Math.max(0, TARGET - i.value), 0);
    const stdBlockText = (s, xs, dom, rank, nStd) => {
      const vs = xs.map((i) => i.value), lo = xs.reduce((a, b) => (b.value < a.value ? b : a)), hi = xs.reduce((a, b) => (b.value > a.value ? b : a)), rg = hi.value - lo.value, below = xs.filter((i) => i.value < TARGET), low75 = xs.filter((i) => i.value < 75);
      const out = [];
      if (!below.length) out.push(`جميع مؤشرات المعيار (${xs.length}) بمستوى التميز؛ أدنى مؤشر ${lo.code} (${pct(lo.value)}) بهامش ${r2(lo.value - TARGET)} نقطة فوق حد التميز، وهو الأولى بالمراقبة للحفاظ على الاستدامة.`);
      else if (xs.length >= 3 && low75.length === 1 && below.length === 1) out.push(`حالة منفردة: مؤشر واحد دون التميز هو ${lo.code} (${pct(lo.value)}) بينما بقية المؤشرات (${xs.length - 1}) بمستوى التميز؛ يرجّح ذلك أن المعالجة موضعية ولا تتطلب مراجعة المعيار كله.`);
      else if (xs.length >= 3 && rg < 15 && below.length === xs.length) out.push(`جميع المؤشرات دون التميز وبتقارب واضح (مدى ${r2(rg)} نقطة)؛ تقارب كهذا يرجّح سببًا مشتركًا على مستوى المعيار (سياسة أو إجراء أو شواهد) أكثر منه ضعفًا في مؤشر بعينه — وهي فرضية تحتاج تحققًا.`);
      else if (rg >= 30) out.push(`تفاوت واسع داخل المعيار (مدى ${r2(rg)} نقطة بين ${lo.code} و${hi.code})؛ فالتطبيق غير متجانس، ويُبدأ بالمؤشرات الدنيا مع الاستفادة من ممارسة ${hi.code} المتقدمة.`);
      else out.push(`${below.length} من ${xs.length} مؤشرات دون التميز، وأدناها ${lo.code} (${pct(lo.value)}) وأعلاها ${hi.code} (${pct(hi.value)}) بمدى ${r2(rg)} نقطة.`);
      if (dom && dom.value != null && s.value != null) { const d = r2(s.value - dom.value); out.push(`ترتيبه ${rank} من ${nStd} معايير في المجال، ${d >= 0 ? 'فوق' : 'دون'} نتيجة المجال بـ ${Math.abs(d)} نقطة.`); }
      return { text: out.join(' '), lo, hi, below, low75, rg, vs };
    };
    function studyDomains() {
      const I = D.inds; if (!I.length) return;
      openSec(false);
      H1('دراسة المجالات', { pageBreak: true });
      add(body([['لكل مجال: ملخص النتيجة، وتوزيع مستويات مؤشراته داخل كل معيار، وأبرز المؤشرات قوةً وضعفًا، ثم قراءة تحليلية. رسوم المعايير ونتائجها الأساسية في القسم «تحليل المجالات»؛ والتركيز هنا على التوزيع والفجوات.', {}], { tag: 'ana' }]));
      M.doms.forEach((d, di) => {
        const xs = I.filter((i) => String(i.domainId) === String(d.id)); if (!xs.length) return;
        const stds = M.stds.filter((s) => String(s.domainId) === String(d.id)), c = distOf(xs), g = gapSum(xs);
        add(h2(`المجال ${d.id}: ${d.name}`, di ? { pageBreak: true } : {}));
        add(table(null, [[{ t: 'نتيجة المجال', bold: true, fill: SOFT }, { t: pct(d.value) + (d.status ? ' — ' + ST[d.status].ar : ''), bold: true, color: d.status ? ST[d.status].color : MUTE }, { t: 'المعايير / المؤشرات المقروءة', bold: true, fill: SOFT }, `${stds.length} / ${xs.length}`],
          [{ t: 'مؤشرات بالتميز', bold: true, fill: SOFT }, `${c.excellent} (${r2(c.excellent * 100 / xs.length)}%)`, { t: 'مؤشرات دون 75%', bold: true, fill: SOFT }, `${c.launch + c.prep} (${r2((c.launch + c.prep) * 100 / xs.length)}%)`]], fit([2.2, 3, 2.4, 2.4], PW), { fs: 9.5 }));
        add(h3('توزيع مستويات المؤشرات حسب المعيار'));
        const sv = stds.map((s) => ({ s, xs: xs.filter((i) => i.stdId === s.id) })).filter((o) => o.xs.length);
        add(stackChart(sv.map((o) => ({ name: `${shortT(o.s.name, 40)} (${o.s.id})`, segs: segsOf(distOf(o.xs)) }))));
        legendP();
        add(h3('أقوى المؤشرات وأضعفها في المجال'));
        const asc = xs.slice().sort((a, b) => a.value - b.value), k = Math.min(5, Math.floor(xs.length / 2) || 1);
        add(barChart(asc.slice(0, k).concat(xs.length > 1 ? asc.slice(-k).reverse() : []).map((i) => ({ name: `${i.code} — ${shortT(itext(i), 48)}`, value: i.value, status: stKey(i) }))));
        add(note(`الأشرطة: أدنى ${k} مؤشرات ثم أعلى ${xs.length > 1 ? k : 0} مؤشرات في المجال.`, { before: 40 }));
        add(h3('قراءة تحليلية'));
        const bySt = sv.map((o) => ({ s: o.s, g: gapSum(o.xs), n: o.xs.length, avg: mean(o.xs.map((i) => i.value)) })).sort((a, b) => b.g - a.g);
        const lo = asc[0], hi = asc[asc.length - 1];
        add(bul([[`تراوحت مؤشرات المجال بين ${pct(lo.value)} (${lo.code}) و${pct(hi.value)} (${hi.code})؛ ${c.excellent} من ${xs.length} بالتميز و${c.progress} في التقدم و${c.launch} في الانطلاق و${c.prep} في التهيئة.`, {}], { tag: 'calc' }]));
        if (g > 0 && bySt[0].g > 0) { const sh1 = r2(bySt[0].g * 100 / g); add(bul([[`أكبر المعايير إسهامًا في فجوة المجال «${bySt[0].s.name}» بحصة ${sh1}%${sh1 >= 50 ? ' — الفجوة متركزة فيه، ومعالجته تحرّك نتيجة المجال بصورة ملموسة' : ' — الفجوة موزعة بين أكثر من معيار'}.`, {}], { tag: 'calc' }])); }
        else add(bul([['لا فجوة عن حد التميز في هذا المجال؛ يتركز الاهتمام على توثيق الممارسات واستدامتها.', {}], { tag: 'calc' }]));
        const hiAvg = bySt.slice().sort((a, b) => b.avg - a.avg)[0];
        if (sv.length > 1) add(bul([[`أقوى المعايير متوسطًا «${hiAvg.s.name}» (${r2(hiAvg.avg)}%)، وأضعفها «${bySt.slice().sort((a, b) => a.avg - b.avg)[0].s.name}» (${r2(bySt.slice().sort((a, b) => a.avg - b.avg)[0].avg)}%).`, {}], { tag: 'calc' }]));
        add(bul([[(c.launch + c.prep) ? `فرضية: تعدد المؤشرات الضعيفة (${c.launch + c.prep}) قد يرتبط بضعف الشواهد أو انتظام المتابعة في هذا المجال، ولا يتيح التقرير الجزم بالسبب.` : `فرضية: ارتفاع مستوى المجال قد يعكس ممارسات مستقرة وشواهد مكتملة، وينبغي التحقق من توثيقها قبل اعتبارها مضمونة الاستدامة.`, {}], { tag: 'ana' }]));
      });
      add(source('calc', 'جميع الأعداد والنسب محسوبة من نتائج المؤشرات في تقرير الهيئة؛ لم تُستبدل نتائج المجالات الرسمية بمتوسطات.'));
    }
    function studyStandards() {
      const I = D.inds; if (!I.length) return;
      openSec(false);
      H1('دراسة المعايير', { pageBreak: true });
      add(body([['لكل معيار: موقعه داخل مجاله، ورسم لنتائج مؤشراته، ومقارنة الأعلى والأدنى، وتوزيع المستويات، واستنتاج يحدد أولوية التحسين أو استدامة التميز. تُقسَّم الرسوم إلى مجموعات عند كثرة المؤشرات.', {}], { tag: 'ana' }]));
      let first = true;
      M.doms.forEach((d) => {
        const stds = M.stds.filter((s) => String(s.domainId) === String(d.id) && I.some((i) => i.stdId === s.id));
        if (!stds.length) return;
        const ranked = stds.filter((s) => s.value != null).sort((a, b) => b.value - a.value);
        add(h2(`المجال ${d.id}: ${d.name}`, first ? {} : { pageBreak: true })); first = false;
        stds.forEach((s) => {
          const xs = I.filter((i) => i.stdId === s.id).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
          const rank = ranked.indexOf(s) + 1, sb = stdBlockText(s, xs, d, rank || '—', ranked.length), c = distOf(xs);
          add(h3(`${s.name} (${s.id}) — ${pct(s.value)}${s.status ? ' · ' + ST[s.status].ar : ''}`));
          chunks(xs, 8).forEach((part, pi) => { add(barChart(part.map((i) => ({ name: `${i.code} — ${shortT(itext(i), 52)}`, value: i.value, status: stKey(i) })))); if (pi < Math.ceil(xs.length / 8) - 1) add(spacer(40)); });
          add(spacer(40));
          add(stackChart([{ name: 'توزيع مستويات المؤشرات', segs: segsOf(c) }]));
          add(note(`الأعداد داخل الشريط: ${['excellent', 'progress', 'launch', 'prep'].filter((k) => c[k]).map((k) => `${ST[k].ar} ${c[k]}`).join('، ')}.`, { before: 30, after: 60 }));
          add(body([[sb.text, {}], { tag: 'calc' }]));
          const gp = gapSum(xs);
          add(body([[sb.below.length ? `الأولوية: ${sb.low75.length ? 'تدخل عاجل/عالٍ في ' + sb.low75.map((i) => i.code).join('، ') + ' (دون 75%)' : 'ارتقاء بمؤشرات التقدم (' + sb.below.map((i) => i.code).join('، ') + ') إلى التميز'}؛ مجموع فجوة المعيار ${r2(gp)} نقطة.` : 'الأولوية: استدامة التميز وتحديث الشواهد دوريًا.', {}], { tag: 'sug' }]));
        });
      });
      add(source('calc', 'الترتيب والفروق وتوزيع المستويات محسوبة من نتائج التقرير؛ الاستنتاجات المسبوقة بـ«فرضية» أو «الأولوية» تحليلية/مقترحة وتحتاج مراجعة فريق المدرسة.'));
    }
    function studyIndicators() {
      const I = D.inds; if (!I.length) return;
      openSec(false);
      H1('دراسة المؤشرات وترتيب أولويات التدخل', { pageBreak: true });
      add(body([['تُجمَّع المؤشرات بحسب مستوى الأداء، وتُرتَّب داخل كل مجموعة تصاعديًا بالنتيجة (الأكبر فجوة أولًا). الرسوم مقسمة إلى مجموعات صغيرة للمقروئية.', {}], { tag: 'ana' }]));
      const groups = [['prep', 'مجموعة التهيئة (أقل من 50%) — أعلى الأولويات'], ['launch', 'مجموعة الانطلاق (50% إلى أقل من 75%)'], ['progress', 'مجموعة التقدم (75% إلى أقل من 90%)']];
      groups.forEach(([k, title]) => {
        const xs = I.filter((i) => stKey(i) === k).sort((a, b) => a.value - b.value); if (!xs.length) return;
        add(h2(`${title}: ${xs.length} مؤشرًا`));
        chunks(xs, 8).forEach((part) => { add(barChart(part.map((i) => ({ name: `${i.code} — ${shortT(itext(i), 52)}`, value: i.value, status: k })))); add(spacer(40)); });
        const byStd = {}; xs.forEach((i) => { byStd[i.stdId] = (byStd[i.stdId] || 0) + 1; });
        const top = Object.keys(byStd).sort((a, b) => byStd[b] - byStd[a])[0], byDom = {}; xs.forEach((i) => { byDom[i.domainId] = (byDom[i.domainId] || 0) + 1; });
        const topD = Object.keys(byDom).sort((a, b) => byDom[b] - byDom[a])[0];
        add(bul([[`أدنى مؤشرات المجموعة ${xs.slice(0, 3).map((i) => `${i.code} (${pct(i.value)})`).join('، ')}؛ ومجموع فجوتها عن 90% ${r2(gapSum(xs))} نقطة، أي ${sh(gapSum(xs))}% من الفجوة الكلية.`, {}], { tag: 'calc' }]));
        add(bul([[`أكثر معيار احتواءً لمؤشرات هذه المجموعة «${(M.stdMap[top] || { name: top }).name}» (${byStd[top]} مؤشرًا)، وأكثر مجال «${(M.domMap[topD] || { name: topD }).name}» (${byDom[topD]}).`, {}], { tag: 'calc' }]));
        add(bul([[k === 'prep' ? 'فرضية: هذه المؤشرات قد تكون ممارسات لم تبدأ أو بلا شواهد موثقة؛ يُتحقق قبل التخطيط من الواقع الفعلي، ويُدرَج سبب كل مؤشر في خطته.' : k === 'launch' ? 'فرضية: ممارسات بدأت دون انتظام أو توثيق كافٍ؛ يُتوقع أن تكفي مبادرات تنظيمية وتوثيقية لنقلها إلى مستوى التقدم.' : 'فرضية: الفجوة الصغيرة نسبيًا قد تعود إلى استكمال الشواهد أو ثبات التطبيق أكثر من الحاجة إلى مبادرات جديدة.', {}], { tag: 'ana' }]));
      });
      const ex = I.filter((i) => stKey(i) === 'excellent').sort((a, b) => a.value - b.value);
      if (ex.length) {
        add(h2(`استدامة المؤشرات المتميزة: ${ex.length} مؤشرًا`));
        const narrow = ex.filter((i) => i.value < TARGET + 3), best = ex.slice().reverse().slice(0, 8);
        add(barChart(best.map((i) => ({ name: `${i.code} — ${shortT(itext(i), 52)}`, value: i.value, status: 'excellent' }))));
        add(note('أعلى 8 مؤشرات متميزة.', { before: 30 }));
        add(bul([narrow.length ? [`${narrow.length} مؤشرًا بالتميز بهامش ضيق (أقل من 3 نقاط فوق 90%): ${narrow.slice(0, 6).map((i) => `${i.code} (${pct(i.value)})`).join('، ')}؛ هذه الأولى بالمراقبة لئلا تتراجع.`, {}] : ['جميع المؤشرات المتميزة بهامش أمان لا يقل عن 3 نقاط فوق حد التميز.', {}], { tag: 'calc' }]));
        add(bul([['مقترح: توثيق ممارسات المؤشرات الأعلى ونقل أساليبها إلى مؤشرات المعيار نفسه الأضعف أداءً.', {}], { tag: 'sug' }]));
      }
      // مؤشرات مترابطة: ضعف عدة مؤشرات في المعيار نفسه
      const clusters = M.stds.map((s) => ({ s, xs: I.filter((i) => i.stdId === s.id && i.value < 75) })).filter((o) => o.xs.length >= 2).sort((a, b) => b.xs.length - a.xs.length);
      if (clusters.length) {
        add(h2('مؤشرات مترابطة تُعالج معًا'));
        add(table(['المعيار', 'المؤشرات دون 75%', 'عددها', 'التدخل المشترك المقترح'], clusters.slice(0, 8).map((o) => [{ t: `${o.s.name} (${o.s.id})`, size: 9 }, { t: o.xs.map((i) => `${i.code} (${pct(i.value)})`).join('، '), size: 9 }, { t: String(o.xs.length), align: AlignmentType.CENTER, bold: true }, { t: [[`مراجعة مشتركة للمعيار؛ قد تفسّر سياسة أو إجراء واحد أكثر من مؤشر`, {}], { tag: 'ana' }], size: 9 }]), fit([3, 4.6, 0.9, 3.4], PW), { zebra: true, fs: 9 }));
        add(source('ana', 'الربط مبني على الانتماء إلى المعيار نفسه فقط؛ لا تُفترض علاقات سببية أخرى بين المؤشرات.'));
      }
    }
    function followPlan() {
      const I = D.inds; if (!I.length) return;
      const byCode = {}; (PL.supported ? PL.items : []).forEach((i) => { if (i.view) byCode[i.code] = i; });
      const pri = D.asc.filter((i) => i.value < TARGET);
      openSec(false);
      H1('خطة المتابعة والتقييم المتكاملة', { pageBreak: true });
      add(h2('ملخص المتابعة التنفيذي'));
      const c = D.counts, wk = pri.filter((i) => i.value < 50).length, top = pri.slice(0, 3);
      const dm = {}; pri.forEach((i) => { dm[i.domainId] = (dm[i.domainId] || 0) + Math.max(0, TARGET - i.value); });
      const topDom = Object.keys(dm).sort((a, b) => dm[b] - dm[a])[0];
      add(table(null, [
        [{ t: 'مؤشرات تحتاج متابعة (دون 90%)', bold: true, fill: SOFT }, { t: String(pri.length), bold: true }, { t: 'متابعة أسبوعية مقترحة (دون 50%)', bold: true, fill: SOFT }, { t: String(wk), bold: true }],
        [{ t: 'متابعة نصف شهرية/شهرية (50–<90%)', bold: true, fill: SOFT }, { t: String(pri.length - wk), bold: true }, { t: 'مؤشرات الاستدامة (90%+)', bold: true, fill: SOFT }, { t: String(c.excellent), bold: true }],
        [{ t: 'أولوية المجالات', bold: true, fill: SOFT }, { span: 3, t: pri.length ? `الأكبر فجوة: «${(M.domMap[topDom] || { name: topDom }).name}»؛ وأولى المؤشرات: ${top.map((i) => `${i.code} (${pct(i.value)})`).join('، ')}.` : 'لا مؤشرات دون حد التميز؛ تقتصر المتابعة على الاستدامة وتحديث الشواهد.' }],
      ], fit([3, 1.3, 3, 1.3], PW), { fs: 9.5 }));
      add(source('calc', 'الأعداد محسوبة من نتائج التقرير؛ دوريات المتابعة مقترحة وتعتمدها لجنة التقويم وقيادة المدرسة.'));
      add(h2('آلية المراجعة ورصد التقدم'));
      add(table(['المستوى الحالي', 'دورية المراجعة المقترحة', 'ما يُرصد في كل مراجعة', 'عدد المؤشرات'], [
        ['prep', 'أسبوعية', 'تنفيذ الإجراء، وجود الشاهد، العائق الحالي'], ['launch', 'نصف شهرية', 'التقدم في المبادرة، اكتمال الشواهد، الالتزام بالمدة'], ['progress', 'شهرية', 'استكمال الشواهد وتثبيت الممارسة'], ['excellent', 'فصلية', 'استمرار الممارسة وتحديث الشواهد'],
      ].filter((r) => c[r[0]]).map((r) => [{ t: ST[r[0]].ar, bold: true, color: ST[r[0]].color }, r[1], r[2], { t: String(c[r[0]]), align: AlignmentType.CENTER, bold: true }]), fit([1.6, 1.8, 5, 1.2], PW), { zebra: true, fs: 9.5 }));
      add(source('sug', 'الدوريات والعناصر المرصودة مقترحة وتُعدَّل بحسب قدرة المدرسة.'));
      add(h2('إجراء تصحيحي عند عدم تحقق المستهدف'));
      const ex = pri.slice(0, 1)[0], exV = ex && byCode[ex.code] && byCode[ex.code].view;
      add(table(['الخطوة', 'الإجراء المقترح'], [
        ['1', 'مقارنة نتيجة المراجعة بالمستهدف المعتمد (أو الافتراضي المعلَّم)، وتسجيل الفجوة الجديدة بالنقاط.'],
        ['2', 'إن لم تتحسن النتيجة بعد دورتي مراجعة: تحليل العائق (شاهد ناقص، مسؤولية غير واضحة، مدة غير كافية) وتوثيقه.'],
        ['3', 'تعديل الإجراء أو المسؤول أو المدة، أو تقسيم المبادرة إلى خطوات أصغر، وإعادة جدولة المراجعة.'],
        ['4', ex ? `التصعيد إلى قيادة المدرسة إذا بقي المؤشر الأعلى أولوية${' ' + ex.code} دون ${exV && exV.target != null ? pct(exV.target) : 'مستهدفه'} بعد التعديل.` : 'التصعيد إلى قيادة المدرسة عند تعثر أي مؤشر عن مستهدفه بعد التعديل.'],
      ].map((r) => [{ t: r[0], align: AlignmentType.CENTER, bold: true }, r[1]]), fit([0.8, 8.8], PW), { zebra: true, fs: 9.5 }));
      add(source('sug', 'إجراءات مقترحة؛ لم تُنفَّذ بعد ولا تتضمن أسماء أو تواريخ فعلية.'));
      add(h2('إطار رصد التقدم (يُعبّأ من المدرسة)'));
      add(table(['فترة المراجعة', 'المؤشرات المراجَعة', 'النتيجة المحدّثة', 'الأدلة المكتملة', 'قرار / إجراء تصحيحي', 'ملاحظات'], [1, 2, 3].map((k) => [{ t: 'المراجعة ' + k, bold: true }, { t: '' }, { t: '' }, { t: '' }, { t: '' }, { t: '' }]), fit([1.6, 2, 1.6, 1.6, 2.2, 1.6], PW), { fs: 9.5 }));
      add(note('الخلايا فارغة عمدًا: لا توجد بيانات تنفيذ في المصدر، ولا تُختلق نسب إنجاز أو تواريخ.', { before: 40 }));
      if (pri.length) {
        openSec(true);
        add(h2('أولويات التحسين وربطها بالنتيجة والمستهدف والبرامج'));
        add(body([['الجدول مرتب بحسب الأولوية (الأدنى نتيجة أولًا). المستهدف المعتمد من المدرسة يُعرض كما هو؛ وعند غيابه يُعرض مستهدف افتراضي محسوب داخليًا (الحالي + 10 نقاط بحد أقصى 100%) ومعلَّم «افتراضي» وغير معتمد من الهيئة. المبادرات والمسؤوليات والفترات والأدلة من خطة كل مؤشر؛ ولا تُعرض نسب إنجاز أو تواريخ فعلية.', {}], { tag: 'src' }]));
        const lim = 30, rows = pri.slice(0, lim).map((i, n) => {
          const p = byCode[i.code], v = p && p.view;
          const tg = v && v.target != null ? { t: pct(v.target) + (v.targetDefault ? ' (افتراضي)' : ''), align: AlignmentType.CENTER, bold: true, size: 8.5 } : { t: TBD, color: MUTE, size: 8.5, align: AlignmentType.CENTER };
          return [{ t: String(n + 1), align: AlignmentType.CENTER }, { t: [[i.code + ' — ', { bold: true }], shortT(itext(i), 70)], size: 8.5 }, valCell(i.value, stKey(i)), tg,
            { t: v ? v.initiative : '—', size: 8.5 }, { t: v ? v.team.slice(0, 2).join(' · ') + (v.followTeam ? ' | متابعة: ' + v.followTeam : '') : '—', size: 8 }, { t: v ? v.period : '—', size: 8 }, { t: v ? v.kpi : '—', size: 8 },
            { t: v && v.evidence.length ? v.evidence.slice(0, 2).join('؛ ') : '—', size: 8 }, { t: v ? v.cadence : (i.value < 50 ? 'متابعة أسبوعية' : 'متابعة شهرية'), size: 8.5, bold: true }];
        });
        add(table(['#', 'المؤشر', 'الحالي', 'المستهدف', 'المبادرة / البرنامج', 'المسؤولية', 'الفترة', 'مؤشر قياس النجاح', 'الأدلة ووسائل التحقق', 'دورية المراجعة'], rows, fit([0.65, 3, 0.9, 1.6, 1.9, 1.9, 1.4, 2, 1.9, 1.1], LW), { zebra: true, fs: 8.5 }));
        if (pri.length > lim) add(note(`عُرض أعلى ${lim} مؤشرًا أولوية من أصل ${pri.length}؛ تفاصيل بقية الخطط في تقرير «خطط تحسين المؤشرات» المستقل.`, { before: 40 }));
        openSec(false);
      }
    }
    function analysisSuite() { analysisDeep(); studyDomains(); studyStandards(); studyIndicators(); followPlan(); }
    function planSections() {
      const V = PL.verify;
      H1('خطة التحسين الشاملة', { pageBreak: true });
      if (!PL.supported) { add(body(PL.notes[0] || 'خطط المؤشرات غير متاحة لنوع المدرسة الحالي.')); analysisSuite(); return; }
      add(body([['تشمل الخطة ', {}], [`${V.listed} مؤشرًا`, { bold: true }], [` هي كل المؤشرات المنطبقة على هذه المدرسة (${V.expected} مؤشرًا في قائمة نوع المدرسة ومرحلتها${PL.stage && PL.stage.label ? ' «' + PL.stage.label + '»' : ''})، لكل مؤشر خطة مستقلة مرتبطة بنصه الرسمي لا برقمه، وليست للمؤشرات الضعيفة وحدها. `, {}], [V.ok ? `الربط مكتمل: ${V.linked} من ${V.expected}.` : `تنبيه: ${V.linked} من ${V.expected} خطة مربوطة فقط؛ راجع جدول «مؤشرات بلا خطة» أدناه.`, { bold: true, color: V.ok ? ST.excellent.color : ST.prep.color }]]));
      add(table(['نوع الخطة', 'متى', 'عدد المؤشرات', 'نهج التنفيذ'], ['remedial', 'develop', 'sustain', 'unknown'].filter((m) => V.counts[m] || m !== 'unknown').map((m) => {
        const mi = IP.MODES[m]; return [{ t: mi.ar, bold: true, color: mi.color, fill: mi.tint }, { t: m === 'sustain' ? '90% فأكثر (التميز)' : m === 'develop' ? 'من 75 إلى أقل من 90 (التقدم)' : m === 'remedial' ? 'أقل من 75 (الانطلاق/التهيئة)' : 'لا نتيجة في تقرير الهيئة' }, { t: String(V.counts[m]), align: AlignmentType.CENTER, bold: true }, mi.focus];
      }), fit([1.5, 2, 1, 5.2], PW), { fs: 9 }));
      add(note('عتبات المستويات (90/75/50) هي عتبات مفتاح تقرير الهيئة المعتمدة في البرنامج دون تعديل. محتوى كل خطة (التوصية والمبادرة والبرامج والأدلة والفريق والفترة ومؤشر القياس) منقول من نموذج خطة التحسين، وهو مقترح يُراجع من فريق المدرسة قبل الاعتماد.' + newPlansNote(PL) + ' المستهدفات لا تُعدّ رسمية إلا ما اعتمدته المدرسة في البرنامج؛ وإلا «' + TBD + '».', { before: 80 }));
      if (PL.unmatched.length) {
        add(h3('مؤشرات بلا خطة مطابقة (لم تُستعمل خطة بديلة)'));
        add(table(['المؤشر', 'النص الرسمي', 'السبب'], PL.unmatched.map((u) => [{ t: u.code || '؟', bold: true }, u.text || NA, u.reason]), fit([1.2, 5.5, 3], PW), { zebra: true, fs: 9 }));
      }
      if (PL.excluded.length) add(note(`مؤشرات مستبعدة لعدم انطباقها على نوع المدرسة أو مرحلتها: ${PL.excluded.map((x) => x.code).join('، ')}.`));
      PL.notes.forEach((t) => add(note(t)));
      add(h2('المسؤوليات والفترات'));
      add(table(['الجهة المكلفة بالتنفيذ (في الخطط)', 'عدد خطط المؤشرات المشاركة فيها'], PL.agg.teams.map((t) => [t.name, { t: String(t.n), align: AlignmentType.CENTER, bold: true }]), fit([6, 3.6], PW), { zebra: true, fs: 9.5 }));
      add(spacer(60));
      add(table(['الفترة الزمنية في الخطط', 'عدد الخطط'], PL.agg.periods.map((t) => [t.name, { t: String(t.n), align: AlignmentType.CENTER, bold: true }]), fit([6, 3.6], PW), { zebra: true, fs: 9.5 }));
      add(note(`الفريق المكلف بالمتابعة في الخطط: ${PL.agg.followTeams.join('، ')}. ${V.withoutResult ? `${V.withoutResult} مؤشرات بلا نتيجة في تقرير الهيئة تُعرض خططها كما هي دون نوع محدد.` : ''}`));
      const topK = PL.priority.filter((i) => i.mode === 'remedial' || i.mode === 'develop').slice(0, 10);
      if (topK.length) {
        add(h2('مؤشرات النجاح للمؤشرات الأعلى أولوية'));
        add(table(['المؤشر', 'المبادرة', 'النتيجة الحالية', 'مؤشر النجاح (من خطة المؤشر)'], topK.map((i) => [{ t: [[i.code + ' — ', { bold: true }], i.text] }, i.view.initiative, valCell(i.value, i.status), i.view.kpi]), fit([3.4, 1.6, 1.1, 3.6], PW), { zebra: true, fs: 9 }));
        add(source('ana', 'الترتيب: الأدنى نتيجة أولًا ضمن الخطط العلاجية ثم التطويرية؛ مؤشرات النجاح من نموذج الخطة وتحتاج اعتماد المدرسة.'));
      }
      add(h2('المخاطر العامة المحتملة ومعالجتها'));
      add(note('مقترحات عامة غير مرتبطة بمؤشر محدد؛ تُراجع وتُعدّل من فريق المدرسة.'));
      add(table(['الخطر المحتمل', 'المعالجة المقترحة'], [
        ['ضعف الالتزام بمواعيد المتابعة', 'تثبيت موعد دوري للمتابعة وتوثيق محضر كل اجتماع'],
        ['تعدد المبادرات وتشتت الجهد', 'البدء بالخطط العلاجية ثم التطويرية، وجدولة خطط الاستدامة ضمن العمل المعتاد'],
        ['غياب خط الأساس أو أدوات القياس', 'اعتماد نتيجة التقرير خط أساس واستعمال مؤشر القياس المذكور في كل خطة'],
        ['نقص الأدلة التي تثبت التنفيذ', 'توثيق الأدلة المذكورة في كل خطة منذ بداية التنفيذ'],
      ], fit([4, 6], PW), { zebra: true }));

      // ── جدول شامل لكل المؤشرات (أفقي) ──
      openSec(true);
      H1('جدول المؤشرات والخطط الشامل');
      add(body([[`كل المؤشرات المنطبقة (${PL.items.length}) مرتبة بالمجال فالمعيار فالرقم، بنصها الرسمي الكامل، ومعها نتيجتها ونوع خطتها ومبادرتها.`, {}], { tag: 'src' }]));
      add(table(['#', 'المجال', 'المعيار', 'المؤشر (النص الرسمي)', 'النتيجة', 'المستوى', 'نوع الخطة', 'المبادرة', 'الفريق المتابع', 'الفترة'], PL.items.map((i, n) => [
        { t: String(n + 1), align: AlignmentType.CENTER }, { t: i.domainName, size: 8.5 }, { t: i.stdName, size: 8.5 }, { t: [[i.code + ' — ', { bold: true }], i.text], size: 9 },
        i.hasResult ? valCell(i.value, i.status) : { t: 'لا نتيجة', color: MUTE, align: AlignmentType.CENTER }, i.status ? statusCell(i.status) : { t: NA, color: MUTE, align: AlignmentType.CENTER },
        i.view ? { t: i.view.modeShort, bold: true, color: i.view.modeColor, align: AlignmentType.CENTER } : { t: 'بلا خطة', color: ST.prep.color, bold: true, align: AlignmentType.CENTER },
        i.view ? i.view.initiative : '—', { t: i.view ? i.view.followTeam : '—', size: 8.5 }, { t: i.view ? i.view.period : '—', size: 8.5 },
      ]), fit([0.45, 1.5, 1.5, 4.3, 1, 1.15, 1.05, 1.5, 1.4, 1.7], LW), { zebra: true, fs: 8.5 }));
      add(source('src', 'النتائج والمستويات منقولة من تقرير الهيئة؛ نوع الخطة يُشتق من المستوى بعتبات البرنامج؛ المبادرة والفريق والفترة من خطة المؤشر.'));

      // ── خطة مستقلة لكل مؤشر: مؤشر في كل صفحة ──
      analysisSuite();
      void CHK;
    }


    // ═══ ملف «خطط تحسين المؤشرات» المستقل: تصميم موحّد لـ Word وPDF (المحتوى والبيانات من PL نفسه دون أي تغيير في المعنى) ═══
    const TINT = 'E3ECF6', CARD = 'F3F6FA';
    const gapAfter = (n = 70) => spacer(n);
    /** صندوق ملوّن لتنبيه/ملاحظة مهمة (خلية واحدة). */
    const callout = (parts, fill, color) => table(null, [[{ t: parts, fill, color, bold: true, size: SZ.body }]], [PW]);
    /** كتلة بعنوان: صف عنوان كحلي + صف محتوى؛ عنوان الكتلة لا ينفصل عن بدايتها. */
    const block = (title, bodySpec) => table(null, [[{ t: title, fill: NAVY, color: 'FFFFFF', bold: true, size: 12.5, keep: true }], [bodySpec]], [PW]);
    const bodyText = (t, o = {}) => Object.assign({ t, size: SZ.body }, o);
    const bodyEls = (els) => ({ el: els });
    /** بطاقة قيمة: تسمية صغيرة ثم قيمة بارزة. */
    const statCard = (label, valueParts, o = {}) => ({ fill: o.fill || CARD, el: [
      para([[label, { size: 10.5, bold: true, color: MUTE }], ...(o.tag ? [{ tag: o.tag }] : [])], { align: AlignmentType.CENTER, after: 40, line: 260, keepNext: true }),
      para(valueParts, { align: AlignmentType.CENTER, after: 0, line: 320 })] });
    const stageLabelText = () => (M.stageLabel || (PL.stage && PL.stage.label) || '');

    // ═══ قالب «خطة التحسين والتطوير» المرجعي (ثانوي ـ أهلي) لملف الخطط المستقل — Word وPDF من المصدر نفسه ═══
    // الترويسة/التذييل صورتان من القالب (الاسم والمنطقة نص حيّ في الصورة)، والمخططات صور Canvas بنفس التصميم وألوان المستوى، وكلها من نتائج المدرسة الفعلية.
    const V0 = input.visuals || null;
    const TD = '0E3A47', RPW = 10102, CEN = AlignmentType.CENTER, JUS = AlignmentType.JUSTIFIED;
    const LV = { excellent: { ar: 'التميز', c: '079455', tint: 'E6F6EE', bar: '1FA463' }, progress: { ar: 'التقدم', c: '1570EF', tint: 'E8EFFA', bar: '3C6DBF' }, launch: { ar: 'الانطلاق', c: 'B45309', tint: 'FDF1E6', bar: 'F0964B' }, prep: { ar: 'التهيئة', c: 'D92D20', tint: 'FDECEB', bar: 'D92D20' } };
    const asset = (a, type) => ({ data: a.src, w: a.w, h: a.h, type: type || 'jpg' });
    const rt = (head, rows, w, o = {}) => table(head, rows, fit(w, RPW), Object.assign({ headFill: TD }, o));
    const openRef = () => { openSec(false); cur.ref = true; };
    const brk = () => { if (cur.kids.length) add(new Paragraph({ children: [], pageBreakBefore: true, spacing: { after: 0, line: 20, lineRule: 'exact' } })); };
    const sub = (t) => para([['■ ', { color: TD, size: 9, bold: true }], [t, { size: 10.5, bold: true, color: TD }]], { before: 160, after: 80, keepNext: true });
    const lvCell = (st) => (st ? { t: LV[st].ar, bold: true, color: LV[st].c, fill: LV[st].tint, align: CEN } : { t: NA, color: MUTE, align: CEN });
    const pvCell = (v, st) => ({ t: pct(v), bold: true, color: st ? LV[st].c : MUTE, align: CEN });
    /** جدول بصف عنوان كحلي ثم ترويسة أعمدة كحلية (كلوحة النتائج في المرجع). */
    const titled = (title, heads, rows, w, o = {}) => {
      const ws = fit(w, RPW), all = [];
      if (title) all.push([{ span: heads.length, t: title, fill: TD, color: 'FFFFFF', bold: true, size: 14 }]);
      all.push(heads.map((h) => (typeof h === 'object' ? Object.assign({ color: 'FFFFFF', bold: true, align: CEN }, h) : { t: h, fill: TD, color: 'FFFFFF', bold: true, align: CEN })));
      return table(null, all.concat(rows), ws, Object.assign({ fs: 11 }, o));
    };
    const labelBtn = (t) => table(null, [[{ t, fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 12 }, { t: '', size: 8 }]], [2300, RPW - 2300], { plain: true });
    const callRow = (color, parts) => table(null, [[{ t: '', fill: color, size: 6 }, { t: parts, fill: 'F4F6F6', size: 11, bold: true }]], [150, RPW - 150], { plain: true });
    const chartEls = (title, items, w, h) => {
      if (V0 && V0.chart) return [imgPara(V0.chart({ title, items, widthPx: w, heightPx: h }), w, title || 'مخطط', CEN)];
      return [].concat(title ? [para([[title, { bold: true, color: '5B3A8C', size: 10.5 }]], { after: 60, keepNext: true })] : [], [barChart(items.map((x) => ({ name: x.label, value: x.value, status: x.status })), w > 400 ? RPW : Math.round(RPW / 2) - 200)]);
    };
    const numWord = { 2: 'الاثنين', 3: 'الثلاثة', 4: 'الأربعة', 5: 'الخمسة', 6: 'الستة', 7: 'السبعة', 8: 'الثمانية' };

    /** صفحة خطة مؤشر واحد بتخطيط المرجع: التوصيات ← شريط المؤشر (الرمز | النص | الحالي | المستهدف) ← الفريق ← المبادرات|البرامج|الأدلة ← المتابعة والفترة والقياس والاحتياجات ← قياس النواتج. */
    const refPlan = (i) => {
      const v = i.view, CP = { compact: true }, st = i.status ? LV[i.status] : null, gp = (x = 40) => add(spacer(x));
      brk();
      if (!v) {
        add(rt(null, [[{ t: i.code || '؟', fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 12 }, { t: i.text || NA, bold: true }], [{ t: 'الحالة', bold: true, align: CEN }, { t: 'لا توجد خطة مرجعية مطابقة لهذا المؤشر. لم تُستعمل خطة بديلة.', color: ST.prep.color, bold: true }]], [1.4, 8.6], CP));
        return;
      }
      const recEls = [para([['التوصيات', { bold: true, size: 10, color: TD }]], { after: 20, line: 252, keepNext: true }), para([[v.recommendation, { size: 10, bold: true }]], { after: 0, line: 264 })];
      add(rt(null, [[{ el: recEls }]], [1], CP)); gp();
      const tst = v.target != null ? LV[stOf(v.target)] : null, tint = st ? st.tint : 'F3F6FA';
      const card = (label, big, bigColor, small, smallColor) => ({ fill: tint, el: [para([[label, { size: 9, bold: true, color: MUTE }]], { align: CEN, after: 10, line: 240, keepNext: true }),
        para([[big, { size: 15, bold: true, color: bigColor }]], { align: CEN, after: 0, line: 280, keepNext: !!small })].concat(small ? [para([[small, { size: 9.5, bold: true, color: smallColor }]], { align: CEN, after: 0, line: 240 })] : []) });
      const cur_ = card('الحالي', i.hasResult ? pct(i.value) : '—', st ? st.c : MUTE, i.hasResult ? st.ar : 'لا نتيجة في التقرير', st ? st.c : MUTE);
      const tgt_ = card('المستهدف', v.target != null ? v.targetText : '—', tst ? tst.c : MUTE, v.gapToTarget != null ? 'فجوة ' + v.gapToTarget + (v.targetDefault ? ' (افتراضي)' : '') : v.gapToRef != null ? `فجوة ${v.gapToRef} عن ${TARGET}%` : '', MUTE);
      add(rt(null, [[{ t: i.code, fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 12 },
        { el: [para([[i.text || NA, { size: 10.5, bold: true }]], { after: 10, line: 264 }), para([[i.stdName || '', { size: 9, color: MUTE }]], { after: 0, line: 240 })] }, cur_, tgt_]], [1.3, 5.3, 1.7, 1.7], CP)); gp();
      const team = v.team && v.team.length ? v.team : ['—'];
      add(rt(null, [[{ t: 'الفريق المكلف', fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 10 }].concat(team.map((t) => ({ t, align: CEN, size: 10 })))], [1.6].concat(team.map(() => 8.4 / team.length)), CP)); gp();
      const evEls = [...v.evidence.map((e) => para(e, { size: 9.5, bullet: true, after: 20, line: 252 })),
        ...(i.ev ? [para([['المرفوع في البرنامج: ', { bold: true }], evText(i), { tag: 'calc' }], { size: 9, after: 0, line: 252 })] : []),
        ...(guide[i.code] && guide[i.code].evidences.length ? [para([['شواهد مرجعية من دليل البرنامج:', { bold: true }], { tag: 'sug' }], { size: 9, after: 20, before: 40, line: 252 }), ...guide[i.code].evidences.slice(0, 4).map((e) => para(e, { size: 9, bullet: true, after: 10, line: 244 })),
          ...(guide[i.code].documents.length ? [para([['وثائق: ', { bold: true }], guide[i.code].documents.join('، ')], { size: 9, after: 10, line: 244 })] : []), ...(guide[i.code].records.length ? [para([['سجلات: ', { bold: true }], guide[i.code].records.join('، ')], { size: 9, after: 0, line: 244 })] : [])] : [])];
      add(rt(['المبادرات', 'البرامج وأساليب التنفيذ', 'الأدلة والشواهد'], [[{ t: v.initiative, bold: true, align: CEN, size: 10.5, color: TD }, { el: v.programs.map((p) => para(p, { size: 9.5, bullet: true, after: 20, line: 252 })) }, { el: evEls }]], [1.9, 4.6, 3.5], Object.assign({ fs: 9.5 }, CP))); gp();
      add(rt(['الفريق المكلف بالمتابعة', 'الفترة الزمنية', 'مؤشر القياس', 'الاحتياجات'], [[{ t: `${v.followTeam} — ${v.cadence}`, align: CEN, size: 9.5 }, { t: v.period, align: CEN, size: 9.5 }, { t: v.kpi, size: 9.5 }, { t: v.needs || '—', align: CEN, size: 9.5 }]], [2.2, 2.3, 3.5, 2], Object.assign({ fs: 9.5 }, CP))); gp();
      const mh = (t) => ({ t, bold: true, align: CEN, fill: 'E8EFED', color: TD, size: 9.5 });
      add(rt(null, [[{ span: 4, t: 'قياس نواتج المبادرات والبرامج', fill: TD, color: 'FFFFFF', bold: true, size: 10.5 }], [mh('المبادرات والبرامج'), mh('التنفيذ'), mh('درجة الإنجاز'), mh('تحقق الأهداف')]]
        .concat(v.programs.map((p) => [{ t: p, size: 9.5 }, { t: CHK(['نعم', 'لا']), align: CEN, size: 9.5 }, { t: CHK(['مرتفع', 'متوسط', 'منخفض']), align: CEN, size: 9.5 }, { t: CHK(['متحققة', 'غير متحققة']), align: CEN, size: 9.5 }])), [4.2, 1.6, 2.5, 1.9], Object.assign({ keepAll: true }, CP)));
      const rc = images.recs && images.recs[i.code];
      if (rc) add(spacer(40), note([['نص الهيئة (مقترحات التحسين) كما ورد في التقرير:', { bold: true }], { tag: 'src' }], { after: 40, keepNext: true }), imgPara(rc, 420, 'نص الهيئة للمؤشر ' + i.code));
    };

    /** الجدول الشامل الأفقي «2. جدول المؤشرات والخطط الشامل» — يُحفظ بتصميمه ومحتواه كما هو في البرنامج. */
    function comprehensiveTable() {
      const TINT = 'E3ECF6';
      openSec(true);
      H1('جدول المؤشرات والخطط الشامل');
      // ── جدول شامل (أفقي): مجمّع بالمجال والمعيار بدل تكرارهما في كل صف ──
      add(body([[`كل المؤشرات المنطبقة (${PL.items.length}) مرتبة بالمجال فالمعيار فالرقم، بنصها الرسمي الكامل، ومعها نتيجتها ونوع خطتها ومبادرتها.`, {}], { tag: 'src' }]));
      const rowsAll = []; let cd = null, cs = null;
      PL.items.forEach((i, n) => {
        if (i.domainId !== cd) { cd = i.domainId; cs = null; rowsAll.push([{ span: 8, t: `المجال ${i.domainId}: ${i.domainName || ''}`, bold: true, fill: 'C9DAEC', color: NAVY, size: 12 }]); }
        if (i.stdId !== cs) { cs = i.stdId; rowsAll.push([{ span: 8, t: `المعيار ${i.stdId}: ${i.stdName || ''}`, bold: true, fill: TINT, color: '12406E' }]); }
        rowsAll.push([
          { t: String(n + 1), align: AlignmentType.CENTER }, { t: [[i.code + ' — ', { bold: true }], i.text] },
          i.hasResult ? valCell(i.value, i.status) : { t: 'لا نتيجة', color: MUTE, align: AlignmentType.CENTER }, i.status ? statusCell(i.status) : { t: NA, color: MUTE, align: AlignmentType.CENTER },
          i.view ? { t: i.view.modeShort, bold: true, color: i.view.modeColor, align: AlignmentType.CENTER } : { t: 'بلا خطة', color: ST.prep.color, bold: true, align: AlignmentType.CENTER },
          i.view ? i.view.initiative : '—', i.view ? i.view.followTeam : '—', i.view ? i.view.period : '—',
        ]);
      });
      add(table(['#', 'المؤشر (النص الرسمي)', 'النتيجة', 'المستوى', 'نوع الخطة', 'المبادرة', 'الفريق المتابع', 'الفترة'], rowsAll, fit([0.7, 5.3, 1.1, 1.5, 1.3, 1.9, 1.9, 2.1], LW), { fs: 10.5 }));
      add(source('src', 'النتائج والمستويات منقولة من تقرير الهيئة؛ نوع الخطة يُشتق من المستوى بعتبات البرنامج؛ المبادرة والفريق والفترة من خطة المؤشر.'));
    }

    function plansReference() {
      const V = PL.verify, overall = M.overall;
      if (!PL.supported) { openRef(); add(body(PL.notes[0] || 'خطط المؤشرات غير متاحة لنوع المدرسة الحالي.')); return; }
      const inPlan = new Set(PL.items.filter((i) => !i.stageHeld).map((i) => i.code)), held0 = { has: (c) => !inPlan.has(c) };   // العدّ والقراءة لمؤشرات الخطة المنطبقة فقط (لا مؤشرات مرحلة أخرى ولا محجوبة)
      const domList = M.doms.slice(), stdsOf = (d) => M.stds.filter((s) => s.domainId === d.id), cnt = (s) => allInds.filter((i) => i.stdId === s.id).length;
      const dIt = (d) => stdsOf(d).map((s) => ({ label: s.name, value: s.value, status: s.status }));
      openRef();
      // 1) العنوان  2) البسملة
      add(spacer(3600), para([['خطة', { size: 44, bold: true, color: '016767' }]], { align: CEN, after: 0, line: 560 }), para([['التحسين والتطوير', { size: 44, bold: true, color: '016767' }]], { align: CEN, after: 0, line: 560 }));
      brk(); add(spacer(3000), imgPara(asset(RA.basmala, 'png'), 520, 'بسم الله الرحمن الرحيم'));
      // 3) بيانات المدرسة
      brk(); add(spacer(900));
      const ov = overall.value != null ? LV[overall.status || stOf(overall.value)] : null;
      add(rt(null, [['المدرسة', schoolName], ['الرقم الوزاري', clean(school && school.ministry_num)], ['العام الدراسي', ''], ['الأداء العام', overall.value != null ? pct(overall.value) : '']].map(([k, val], n) => [{ t: k, fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 12 }, { t: val, size: 12, fill: n === 3 && ov ? ov.tint : undefined, bold: n === 3, color: n === 3 && ov ? ov.c : undefined }]), [2, 8]));
      add(sub('التعريف بالمدرسة'));
      const Lc = (t) => ({ t, bold: true, align: CEN, size: 11 }), auth = { gov: 'حكومية', private: 'أهلية / عالمية' }[M.schoolType] || '';
      add(rt(null, [[Lc('الرقم الوزاري'), clean(school && school.ministry_num), Lc('المرحلة الدراسية'), clean(school && school.stage) || stageLabelText()], [Lc('إدارة التعليم'), clean(school && school.admin_name), Lc('سلطة المدرسة'), auth]], [1.5, 3.5, 1.5, 3.5]));
      add(spacer(200));
      add(rt(null, [[{ t: 'مدير المدرسة', fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 12 }, { t: '' }]], [2, 8]));
      // 4) المقدمة والهدف العام
      brk(); add(spacer(100), labelBtn('المقدمة'), spacer(100));
      ['تؤمن المدرسة بأن تطوير الأداء وتحقيق التميز يتطلبان رؤية واضحة، وتخطيطًا واعيًا، ومراجعة مستمرة للممارسات والنتائج؛ ومن هذا المنطلق، جاءت خطة التحسين المدرسي بوصفها مسارًا تطويريًا يستهدف تعزيز جودة العمل المدرسي، والارتقاء بمستوى الخدمات التعليمية، وتحقيق تطلعات المدرسة في ضوء معايير الجودة والاعتماد المدرسي المعتمدة من هيئة تقويم التعليم والتدريب.',
        'وانطلاقًا من نتائج التقويم المدرسي ' + KW + ' وما أظهرته من مؤشرات تعكس واقع الأداء، جرى توجيه جهود التحسين نحو تحديد الأولويات التطويرية، وتعزيز الممارسات الفاعلة، ومعالجة الجوانب التي تستدعي مزيدًا من العناية؛ من خلال مبادرات وإجراءات منظمة تستهدف تحسين نواتج التعلم، وتنمية قدرات الطلاب، وتهيئة بيئة تعليمية آمنة ومحفزة، ورفع كفاءة الأداءين التعليمي والإداري، وتفعيل دور الأسرة والمجتمع في دعم العملية التعليمية.',
        'وتستند الخطة في تنفيذها إلى منهجية عمل مؤسسية تتكامل فيها مسؤوليات فرق العمل، وتتضح من خلالها الأدوار ومؤشرات الإنجاز، مع اعتماد المتابعة المنتظمة، وتحليل الشواهد، وقياس أثر الإجراءات التطويرية؛ لضمان توجيه الموارد والإمكانات نحو المجالات الأكثر احتياجًا، وتعزيز القرارات القائمة على النتائج والأدلة الموضوعية.',
        'وفي هذا الإطار، لا تقتصر غاية الخطة على تنفيذ إجراءات تحسين محددة، بل تمتد إلى ترسيخ ثقافة التطوير المستدام، وتعزيز المسؤولية المشتركة، وتحويل نتائج التقويم إلى منجزات ملموسة تنعكس على جودة التعليم والتعلم؛ بما يدعم تحقيق أهداف المدرسة، ويرسخ مسيرتها نحو التميز المؤسسي، وذلك وفق الدليل الإجرائي للتقويم المدرسي الذاتي.'].forEach((t) => add(para(t, { size: 11.5, align: JUS, after: 140, line: 330 })));
      add(sub('الهدف العام'), para('تعزيز استدامة التميز والارتقاء بمستوى أداء المدرسة وفق معايير هيئة تقويم التعليم والتدريب، من خلال تنفيذ إجراءات تطويرية منهجية قائمة على نتائج التقويم المدرسي ' + KW + ' وتحليل البيانات والأدلة؛ بما يسهم في تحسين جودة الممارسات التعليمية والإدارية، ورفع مستوى نواتج التعلم، وتعزيز الانضباط، وتطوير البيئة المدرسية الداعمة للتعلم، وتفعيل الشراكة مع الأسرة والمجتمع، بما يحقق أثرًا مستدامًا في جودة الأداء المدرسي.', { size: 11.5, align: JUS, after: 0, line: 330 }));
      // 5) الأهداف الفرعية (إنفوجرافيك)  6) الرؤية والرسالة
      brk(); add(spacer(200), imgPara(asset(RA.infographic), 660, 'الأهداف الفرعية والتطويرية'));
      brk(); add(spacer(300), labelBtn('الرؤية'), spacer(120), table(null, [[{ t: 'تحقيق تعليم شامل للجميع يعزز القيم ويضعنا في صدارة المنافسة العالمية، ويُمكن الأفراد والمجتمعات من اكتساب مهارات ذات جودة عالية.', fill: '006666', color: 'FFFFFF', bold: true, size: 14, align: CEN }]], [RPW], { plain: true }),
        spacer(500), labelBtn('الرسالة'), spacer(120), table(null, [[{ t: 'تقديم تعليم ذي جودة عالية بكوادر مؤهلة، معزز للقيم، متاح للجميع، ضمن بيئة آمنة ومحفزة لإعداد أفراد فاعلين في المجتمع ومساهمين في صناعة وطن رائد عالميا.', fill: '006666', color: 'FFFFFF', bold: true, size: 14, align: CEN }]], [RPW], { plain: true }));
      // 7) لوحة نتائج التقويم الذاتي
      brk(); add(spacer(100));
      add(titled('لوحة نتائج التقويم ' + KW, ['الأداء العام', 'مؤشرات مقاسة', 'ضمن خطة التحسين', 'للاستدامة'], [[{ t: overall.value != null ? pct(overall.value) : NA, bold: true, align: CEN, fill: ov ? ov.tint : undefined, color: ov ? ov.c : MUTE }, { t: `${D.inds.filter((i) => !held0.has(i.code)).length} من ${allInds.length}`, bold: true, align: CEN }, { t: String(PL.items.length), bold: true, align: CEN }, { t: `${V.counts.sustain} مؤشرًا`, bold: true, align: CEN }]], [1, 1, 1, 1]));
      if (newPlansNote(PL)) add(note(newPlansNote(PL).trim(), { before: 60, after: 0 }));
      add(sub('توزُّع المؤشرات على المستويات'));
      const lv4 = ['excellent', 'progress', 'launch', 'prep'];
      add(titled(null, lv4.map((k) => ({ t: { excellent: 'تميز', progress: 'تقدم', launch: 'انطلاق', prep: 'تهيئة' }[k], fill: LV[k].bar, color: 'FFFFFF', bold: true, align: CEN })), [lv4.map((k) => ({ t: String(D.inds.filter((i) => !held0.has(i.code) && (i.status || stOf(i.value)) === k).length), bold: true, align: CEN, fill: LV[k].tint, color: LV[k].c }))], [1, 1, 1, 1]));
      add(sub(`أداء المجالات${numWord[domList.length] ? ' ' + numWord[domList.length] : ''}`));
      add(rt(['المجال', 'النسبة', 'المستوى', 'ملاحظات'], domList.map((d) => [{ t: d.name }, pvCell(d.value, d.status), lvCell(d.status), { t: '' }]), [4, 1.5, 1.7, 2.8], { zebra: true, zebraFill: 'F7FBF9' }));
      add(spacer(160), ...chartEls('', domList.map((d) => ({ label: d.name, value: d.value, status: d.status })), 640, 270));
      // 8) المعايير + مخطط المجال الأول  9) بقية مخططات المجالات
      brk(); add(para([['المعايير', { size: 10.5, bold: true, color: TD }]], { after: 80, before: 60, keepNext: true }));
      add(rt(['المعيار', 'النسبة', 'المستوى', 'عدد المؤشرات'], M.stds.map((s) => [{ t: s.name }, pvCell(s.value, s.status), lvCell(s.status), { t: String(cnt(s)), bold: true, align: CEN, color: '1570EF' }]), [4.4, 1.7, 1.7, 2.2], { zebra: true, zebraFill: 'F7FBF9' }));
      if (domList.length) add(spacer(200), ...chartEls(domList[0].name, dIt(domList[0]), 600, 270));
      const rest = domList.slice(1);
      if (rest.length) brk();
      for (let k = 0; k < rest.length;) {
        const a = rest[k], b = rest[k + 1], na = dIt(a).length, nb = b ? dIt(b).length : 99;
        if (b && na <= 2 && nb <= 2) {
          add(table(null, [[{ el: chartEls(a.name, dIt(a), 310, 280) }, { el: chartEls(b.name, dIt(b), 310, 280) }]], [Math.round(RPW / 2), RPW - Math.round(RPW / 2)], { plain: true, compact: true }), spacer(200)); k += 2;
        } else { add(...chartEls(a.name, dIt(a), 600, 270), spacer(200)); k += 1; }
      }
      // 10) قراءة تحليلية للنتائج + رسم توضيحي
      brk(); add(spacer(100), table(null, [[{ t: 'قراءة تحليلية للنتائج', fill: TD, color: 'FFFFFF', bold: true, size: 14 }]], [RPW]), spacer(160));
      // مؤشرات حُجبت نتيجتها لأن تقرير الهيئة لمرحلة أخرى (stageHeld) لا تدخل في القراءة التحليلية ولا في العدّ
      const held = held0, keepI = (i) => inPlan.has(i.code);
      const strong = D.desc.filter(keepI).filter((i) => i.value >= TARGET).slice(0, 3), lowD = D.domAsc[0], lowI = D.asc.filter(keepI)[0];
      add(callRow('1FA463', strong.length ? `أبرز جوانب القوة: ${strong.map((i) => `${i.code} (${pct(i.value)})`).join('، ')} — تُستثمر كنماذج داخلية ويُخطَّط لاستدامتها.` : 'لا توجد مؤشرات بمستوى التميز في هذا التقرير؛ تتركز الخطة على معالجة الفجوات.'), spacer(120));
      if (lowD) add(callRow('3C6DBF', `المجال الأقل: «${lowD.name}» (${pct(lowD.value)}) وفيه ${D.gaps.filter((i) => i.domainId === lowD.id && !held.has(i.code)).length} مؤشرًا تحت ${TARGET}%.`), spacer(120));
      if (lowI) add(callRow('D92D20', `أدنى مؤشر: ${lowI.code} «${lowI.text || NA}» بنسبة ${pct(lowI.value)} (${ST[lowI.status].ar}).`), spacer(200));
      add(imgPara(asset(RA.clipart), 380, 'رسم توضيحي'));
      // 11) الجدول الشامل (أفقي) — يحتفظ بتصميمه الحالي
      secNo = 1; comprehensiveTable();
      // 12) برامج الخطة وفق المجالات
      openRef(); add(spacer(100));
      add(titled('برامج خطة التحسين وفق مجالات التقويم', ['المجال', 'النسبة', 'المستوى', 'عدد البرامج'], domList.map((d) => [{ t: d.name }, pvCell(d.value, d.status), lvCell(d.status), { t: String(PL.items.filter((i) => i.domainId === d.id).reduce((a, i) => a + (i.view ? i.view.programs.length : 0), 0)), bold: true, align: CEN }]), [4, 1.5, 1.7, 1.8], { zebra: true, zebraFill: 'F7FBF9' }));
      add(spacer(300), imgPara(asset(RA.clipart), 380, 'رسم توضيحي'));
      // 13) المجالات وخطط المؤشرات (صفحة لكل مؤشر)
      let curDom = null;
      PL.items.forEach((i) => {
        if (i.domainId !== curDom) {
          curDom = i.domainId; const d = M.domMap[i.domainId], dst = d && d.status ? LV[d.status] : null;
          brk(); add(spacer(2800), table(null, [[{ t: '' }, { t: `المجال: ${i.domainName || (d && d.name) || ''}`, fill: TD, color: 'FFFFFF', bold: true, align: CEN, size: 13 }, { t: '' }]], [2800, RPW - 5600, 2800], { plain: true }), spacer(200),
            para([[`نسبة المجال: `, { size: 20 }], [d && d.value != null ? pct(d.value) : NA, { size: 20, bold: true, color: dst ? dst.c : MUTE }], [`   ·   المستوى: `, { size: 20 }], [dst ? dst.ar : NA, { size: 20, bold: true, color: dst ? dst.c : MUTE }]], { align: CEN, after: 0, line: 400 }));
        }
        refPlan(i);
      });
      // 14) المتابعة والاعتماد
      brk(); add(spacer(100), table(null, [[{ t: 'المتابعة والاعتماد', fill: TD, color: 'FFFFFF', bold: true, size: 14 }]], [RPW]), spacer(160),
        para('تُراجع هذه الخطة دوريًا في ضوء نتائج المتابعة، وتُحدَّث المستهدفات والإجراءات بما يضمن تحقيق أهدافها، وتُعتمد نسختها النهائية من مدير المدرسة بعد إقرارها من فريق التقويم الذاتي.', { size: 11.5, align: JUS, after: 200, line: 330 }),
        rt(['أُعدّت بواسطة', 'روجعت بواسطة', 'اعتُمدت بواسطة'], [[{ t: 'فريق التقويم الذاتي', align: CEN, bold: true }, { t: 'قائد التميز المدرسي', align: CEN, bold: true }, { t: 'مدير المدرسة', align: CEN, bold: true }], [{ t: 'التوقيع: ....................', align: CEN }, { t: 'التوقيع: ....................', align: CEN }, { t: 'التوقيع: ....................', align: CEN }]], [1, 1, 1]));
    }
    if (hasGaps) {
      // ═══ 8. أولويات التحسين (أفقي) ═══
      openSec(true);
      H1('أولويات التحسين');
      add(h3('منهجية الترتيب'));
      add(bul([['يُرتَّب كل مؤشر دون حد التميز (90%) تصاعديًا بحسب نتيجته؛ الأدنى نتيجة أولًا، وعند التساوي بحسب رقم المؤشر.', {}], { tag: 'calc' }]));
      add(bul([['مستوى الأولوية يُشتق من فئة الأداء في مفتاح التقرير: «التهيئة» ← عاجلة، «الانطلاق» ← عالية، «التقدم» ← متوسطة.', {}], { tag: 'calc' }]));
      add(bul([['«الأثر المتوقع» لا يمكن تقديره موضوعيًا من التقرير، فلا تُعطى له درجة؛ يقدّره فريق المدرسة.', {}], { tag: 'na' }]));
      add(spacer(60));
      const w = fit([0.5, 1.7, 1.9, 3.2, 1, 1, 2.6, 1.4, 1.2, 3], LW);
      add(table(['#', 'المجال', 'المعيار', 'المؤشر', 'النتيجة الحالية', 'الفجوة عن 90%', 'سبب إعطاء الأولوية', 'الأثر المتوقع', 'الأولوية', 'التدخل المقترح'], D.gaps.map((i, n) => [
        { t: String(n + 1), align: AlignmentType.CENTER }, domName(i), stdName(i), { t: [[i.code + ' — ', { bold: true }], itext(i)] }, valCell(i.value, i.status), { t: gapOf(i.value) + ' نقطة', align: AlignmentType.CENTER },
        `مستوى «${ST[i.status].ar}»` + (crowd[i.stdId] >= 2 ? `، وفي معيار يضم ${crowd[i.stdId]} مؤشرات دون التميز` : ''),
        { t: 'يحتاج إلى مراجعة فريق المدرسة', color: MUTE }, { t: LEVEL[i.status] || 'متوسطة', bold: true, color: ST[i.status].color, align: AlignmentType.CENTER },
        (PL.byCode[i.code] && PL.byCode[i.code].view) ? `${PL.byCode[i.code].view.initiative} — خطة ${PL.byCode[i.code].view.modeLabel}` : 'لا توجد خطة مرجعية مطابقة لهذا المؤشر',
      ]), w, { zebra: true, fs: 9 }));
      add(source('calc', 'النتيجة منقولة من التقرير؛ الفجوة والأولوية محسوبتان بالقواعد أعلاه؛ التدخل هو مبادرة خطة المؤشر (تفاصيل كل خطة في تقرير «خطط تحسين المؤشرات» المستقل).'));

      // ═══ 9–11 (عمودي) ═══
      openSec(false);
      H1('مصفوفة الأولويات');
      add(body('تربط المصفوفة بين الحاجة إلى التحسين (محسوبة من النتيجة) وأثر التحسين (لا يمكن تحديده موضوعيًا من التقرير). لذلك جاءت أعمدة الأثر فارغة قابلة للتحرير، وتُوضع المؤشرات مبدئيًا في عمود «الأثر لم يُقدَّر بعد» إلى أن تصنّفها المدرسة.'));
      {
        const bands = ['prep', 'launch', 'progress'].filter((k) => D.gaps.some((i) => i.status === k));
        add(table(['الحاجة إلى التحسين', 'أثر مرتفع', 'أثر متوسط', 'أثر منخفض', 'الأثر لم يُقدَّر بعد'], bands.map((k) => [
          { t: `${LEVEL[k]} — ${ST[k].ar} (${D.gaps.filter((i) => i.status === k).length})`, bold: true, color: ST[k].color, fill: ST[k].tint },
          { t: '(تضعه المدرسة)', color: MUTE }, { t: '(تضعه المدرسة)', color: MUTE }, { t: '(تضعه المدرسة)', color: MUTE },
          { t: D.gaps.filter((i) => i.status === k).map((i) => i.code).join('، ') },
        ]), fit([2.6, 1.4, 1.4, 1.4, 3.2], PW), { fs: 10 }));
        add(source('ana', 'محور الحاجة محسوب من فئة الأداء؛ محور الأثر يُحدده فريق المدرسة. لا تصنيف رقمي مختلق.'));
      }

      // ═══ 10. خطة التحسين الشاملة وخطط المؤشرات (لكل المؤشرات) ═══
      planSections();

      // ═══ 11. بطاقات المبادرات ═══
      H1('بطاقات المبادرات', { pageBreak: true });
      add(note('كل بطاقة مبادرة مقترحة تجمع المؤشرات ذات الأولوية داخل المعيار نفسه. هي مقترحات قابلة للتعديل وليست قرارات معتمدة.'));
      tracks.forEach((t, n) => {
        const sd = M.stdMap[t.stdId], first = t.list[0];
        add(h3(`المبادرة ${n + 1}: تحسين «${sd ? sd.name : t.stdId}»`));
        const ev = [];
        t.list.forEach((i) => { const g = guide[i.code]; if (g) g.evidences.slice(0, 3).forEach((e) => { if (!ev.includes(e)) ev.push(e); }); });
        const w2 = fit([2.2, 7.4], PW);
        KEEP = true;
        add(table(null, [
          [L(['المشكلة', { tag: 'src' }]), `${t.list.length === 1 ? 'مؤشر واحد ذو' : t.list.length + ' مؤشرات ذات'} أولوية دون التميز: ${t.list.map((i) => `${i.code} (${pct(i.value)})`).join('، ')}${sd && sd.value != null ? `؛ نتيجة المعيار ${pct(sd.value)}${sd.computed ? ' (محسوبة)' : ''}` : ''}.`],
          [L(['الهدف', { tag: 'sug' }]), `الارتقاء بالمؤشرات المذكورة إلى مستوى التميز (${TARGET}% فأكثر) مرجعًا، والمستهدف المعتمد: ${TBD}.`],
          [L('المؤشر المستهدف'), t.list.map((i) => `${i.code}: ${itext(i)}`).join(' | ')],
          [L(['الإجراءات (المبادرات)', { tag: 'sug' }]), t.list.map((i) => (PL.byCode[i.code] && PL.byCode[i.code].view ? `${i.code}: ${PL.byCode[i.code].view.initiative}` : i.code)).join(' | ') + ' — تفاصيل البرامج في خطة كل مؤشر.'],
          [L('المسؤوليات'), [...new Set(t.list.flatMap((i) => (PL.byCode[i.code] && PL.byCode[i.code].view ? PL.byCode[i.code].view.team.concat([PL.byCode[i.code].view.followTeam]) : [])))].join('، ') || TBD], [L('الموارد'), TBD],
          [L(['مؤشرات القياس', { tag: 'sug' }]), `نتائج المؤشرات ${t.list.map((i) => i.code).join('، ')} في الدورة التالية مقابل خط الأساس: ${t.list.map((i) => pct(i.value)).join('، ')}.`],
          [L('الأدلة المطلوبة'), ev.length ? { el: [para([['شواهد مرجعية مقترحة:', { bold: true }], { tag: 'sug' }], { size: 9.5, after: 20 }), ...ev.map((e) => para(e, { size: 9.5, bullet: true, after: 20, line: 264 }))] } : 'خطة التنفيذ، محاضر المتابعة، نماذج رصد الأداء، عينات أعمال (مقترح)'],
          [L('المدة الزمنية'), [...new Set(t.list.map((i) => (PL.byCode[i.code] && PL.byCode[i.code].view ? PL.byCode[i.code].view.period : '')).filter(Boolean))].join('، ') || TBD],
          [L(['آلية المتابعة', { tag: 'sug' }]), 'اجتماع دوري يحدد الفريق موعده، يوثَّق بمحضر، وتُقارن فيه النتائج بخط الأساس.'],
        ], w2, { fs: 9.5 }));
        KEEP = false;
        add(spacer(140));
      });

      // ═══ 12–13 (أفقي) ═══
      openSec(true);
      H1('الجدول الزمني');
      add(body([['إطار جدول زمني جاهز للتعبئة: لا توجد في المصدر تواريخ بدء أو انتهاء، لذلك لم تُخترع. يُعبّأ بالتظليل داخل الخلايا الشهرية (الشهر 1 = شهر بدء التنفيذ الذي تحدده المدرسة).', {}], { tag: 'na' }]));
      {
        const months = Array.from({ length: 12 }, (_, k) => String(k + 1));
        const w = fit([3.2, 1.6, 1.3, 1.3, ...months.map(() => 0.55)], LW);
        add(table(['المبادرة', 'المسؤول', 'البداية', 'النهاية', ...months], tracks.map((t, n) => [
          { t: `${n + 1}. ${(M.stdMap[t.stdId] || { name: t.stdId }).name}`, bold: true }, { t: TBD, color: MUTE, size: 8.5 }, { t: TBD, color: MUTE, size: 8.5 }, { t: TBD, color: MUTE, size: 8.5 }, ...months.map(() => ({ t: '' })),
        ]), w, { fs: 9 }));
        add(note('الأعمدة 1–12: أشهر التنفيذ النسبية. حالة التنفيذ: لم تبدأ (خطة مقترحة).', { before: 80 }));
      }
      H1('جدول متابعة البرامج');
      add(body([['الحقول المتعلقة بالتنفيذ (النسبة، المسؤول، التاريخ، الحالة) تُترك للتعبئة ولا تحمل قيمًا افتراضية؛ الخطة هنا مقترحة ولم يبدأ تنفيذها.', {}], { tag: 'na' }]));
      {
        const w = fit([2.1, 2.2, 1, 1, 1, 0.9, 1.5, 1.1, 1.5, 1.4, 2], LW);
        add(table(['المعيار', 'المبادرة', 'المؤشر', 'المستهدف', 'الوضع الحالي', 'الإنجاز', 'المسؤول عن المتابعة', 'تاريخ المتابعة', 'حالة التنفيذ', 'الإجراء التصحيحي', 'الدليل (من الخطة)'], PL.items.filter((i) => i.view).map((i) => {
          return [{ t: i.stdName || i.stdId, size: 8.5 }, { t: i.view.initiative, size: 9 }, { t: i.code, bold: true, align: AlignmentType.CENTER }, i.view.target != null ? pct(i.view.target) : { t: TBD, color: MUTE, size: 8.5 }, i.hasResult ? valCell(i.value, i.status) : { t: 'لا نتيجة', color: MUTE, align: AlignmentType.CENTER, size: 8.5 }, { t: '—', align: AlignmentType.CENTER, color: MUTE }, { t: i.view.followTeam, size: 8.5 }, { t: TBD, color: MUTE, size: 8.5 }, { t: 'لم يبدأ (خطة مقترحة)', size: 8.5 }, { t: TBD, color: MUTE, size: 8.5 }, { t: i.view.evidence[0], size: 8 }];
        }), w, { zebra: true, fs: 9 }));
        add(source('src', 'الوضع الحالي منقول من التقرير؛ المستهدف من نظام المستهدفات في البرنامج إن حددته المدرسة.'));
      }

      // ═══ 14–16 (عمودي) ═══
      openSec(false);
      H1('لوحة متابعة التحسين');
      add(body([['لم تُدخل المدرسة بعد بيانات تنفيذ، ولذلك لا تُعرض أرقام إنجاز. اللوحة التالية إطار متابعة؛ الأعداد الظاهرة فيها محسوبة من الخطة المقترحة وبيانات الشواهد الحالية.', {}], { tag: 'calc' }]));
      {
        const withEvP = PL.items.filter((i) => i.ev && i.matched);
        add(table(['المؤشر', 'القيمة'], [
          ['عدد المبادرات المقترحة', { t: String(tracks.length), align: AlignmentType.CENTER, bold: true }],
          ['عدد المؤشرات في خطة التحسين (خطة لكل مؤشر منطبق)', { t: String(PL.items.length), align: AlignmentType.CENTER, bold: true }],
          ['خطط علاجية / تطوير / استدامة', { t: `${PL.verify.counts.remedial} / ${PL.verify.counts.develop} / ${PL.verify.counts.sustain}`, align: AlignmentType.CENTER, bold: true }],
          ['مؤشرات الخطة ذات شواهد مكتملة في البرنامج', { t: withEvP.length ? String(withEvP.filter((i) => i.ev.complete).length) : NA, align: AlignmentType.CENTER, bold: true }],
          ['مؤشرات الخطة ذات شواهد غير مكتملة في البرنامج', { t: withEvP.length ? String(withEvP.filter((i) => !i.ev.complete).length) : NA, align: AlignmentType.CENTER, bold: true }],
          ['مبادرات قيد التنفيذ / مكتملة / متعثرة', { t: 'لا توجد بيانات تنفيذ', align: AlignmentType.CENTER, color: MUTE }],
          ['متوسط نسبة الإنجاز', { t: 'لا توجد بيانات تنفيذ', align: AlignmentType.CENTER, color: MUTE }],
        ], fit([6, 3.6], PW), { zebra: true }));
        add(spacer(100));
        add(h3('إطار التعبئة الدورية'));
        add(table(['فترة المتابعة', 'مبادرات منفذة', 'متوسط الإنجاز', 'أدلة مكتملة', 'أدلة ناقصة', 'ملاحظات'], [1, 2, 3].map(() => [{ t: '' }, { t: '' }, { t: '' }, { t: '' }, { t: '' }, { t: '' }]), fit([2, 1.5, 1.5, 1.5, 1.5, 2], PW)));
      }

      H1('التوصيات التنفيذية');
      add(note('التوصيات مقترحة، وكل منها مربوط بنتيجة أو فجوة محددة في التقرير.'));
      {
        const rows = [];
        const prep = D.gaps.filter((i) => i.status === 'prep'), launch = D.gaps.filter((i) => i.status === 'launch'), prog = D.gaps.filter((i) => i.status === 'progress');
        if (prep.length) rows.push([{ t: 'عاجلة', bold: true, color: ST.prep.color }, `معالجة المؤشرات في مستوى التهيئة: ${prep.map((i) => `${i.code} (${pct(i.value)})`).join('، ')} بخطة علاجية قصيرة المدى.`, prep.map((i) => i.code).join('، ')]);
        if (launch.length) rows.push([{ t: 'قصيرة المدى', bold: true, color: ST.launch.color }, `مراجعة ممارسات المؤشرات في مستوى الانطلاق: ${launch.map((i) => `${i.code} (${pct(i.value)})`).join('، ')} وبناء برنامج تحسين لها.`, launch.map((i) => i.code).join('، ')]);
        if (prog.length) rows.push([{ t: 'متوسطة المدى', bold: true, color: ST.progress.color }, `الارتقاء بمؤشرات مستوى التقدم (${prog.length} مؤشرًا) إلى التميز${tracks.length ? `، بدءًا بمسار «${(M.stdMap[tracks[0].stdId] || { name: tracks[0].stdId }).name}»` : ''}.`, prog.slice(0, 8).map((i) => i.code).join('، ') + (prog.length > 8 ? ' …' : '')]);
        rows.push([{ t: 'مستمرة', bold: true, color: ST.excellent.color }, D.counts.excellent ? `توثيق ممارسات المؤشرات المتميزة (${D.counts.excellent}) واستدامتها، وتحديث الشواهد، وقياس الأثر دوريًا مقابل خط الأساس.` : 'قياس الأثر دوريًا وتحديث الشواهد، وجعل بلوغ التميز هدفًا للمؤشرات الأقرب.', D.counts.excellent ? 'المؤشرات المتميزة' : 'المؤشرات الأقرب للتميز']);
        add(table(['الأفق', 'التوصية', 'الفجوة / النتيجة التي تدعمها'], rows, fit([1.4, 6, 2.4], PW), { zebra: true }));
      }
    } else {
      openSec(false);
      H1('أولويات التحسين وخطة التحسين');
      add(body('لا توجد مؤشرات دون حد التميز (90%) في نتائج هذا التقرير، ولذلك لم تُنشأ أقسام الأولويات والمصفوفة وخطة التحسين والجدول الزمني ومتابعة البرامج (لا قوالب فارغة). يُوصى باستدامة الأداء وتوثيق الممارسات وتحديث الشواهد وإعادة التقييم في الدورة اللاحقة.'));
      planSections();   // لكل مؤشر خطة (استدامة) حتى لو كانت كل النتائج في مستوى التميز
    }

    // ═══ الخاتمة + الملحق (عمودي) ═══
    if (!cur || cur.landscape) openSec(false);
    H1('الخاتمة', { pageBreak: true });
    add(body([[`تُظهر نتائج التقويم ${KW} لـ«${sNameOrNA}» ${M.overall.value != null ? `نتيجة عامة ${pct(M.overall.value)}` : 'نتائج بحسب ما أمكن استخراجه'}${D.domAsc.length ? `، وأعلى المجالات «${D.domAsc[D.domAsc.length - 1].name}»${D.domAsc[0].value < TARGET ? ` وأدناها «${D.domAsc[0].name}»` : ''}` : ''}.`, {}], { tag: 'src' }]));
    add(body(hasGaps ? `تتركز فرص التحسين في ${D.gaps.length} مؤشرًا دون حد التميز، أولها ${P.slice(0, 3).map((i) => i.code).join('، ')}. وتقترح الوثيقة ${tracks.length} مسارات تحسين تُراجع وتُستكمل مسؤولياتها ومددها ومستهدفاتها من فريق المدرسة.` : 'لا توجد فجوات دون حد التميز في هذا التقرير، والخطوة التالية استدامة الأداء وقياسه.'));
    add(body('الخطوات التالية المقترحة: مراجعة هذه الوثيقة مع فريق المدرسة، واعتماد المبادرات وتحديد المسؤوليات والمستهدفات والمدد، ثم تعبئة جداول المتابعة دوريًا، وإعادة التقييم في الدورة اللاحقة.'));
    add(note('لا تدّعي هذه الوثيقة حدوث تحسن فعلي؛ فالتحسن يثبته التنفيذ والقياس في الدورات اللاحقة.'));

    add(h1('ملحق: منهجية الوثيقة وحدود البيانات', { pageBreak: true }));
    add(table(['الوسم', 'المعنى'], [
      [{ t: '[من التقرير]', bold: true, color: TAG.src.color }, 'نتائج وأسماء ومعرّفات منقولة من تقرير الهيئة المحلَّل كما وردت.'],
      [{ t: '[محسوب]', bold: true, color: TAG.calc.color }, 'عدّ أو نسبة أو فرق حُسب مباشرة من البيانات بقاعدة معلنة (البسط والمقام ظاهران).'],
      [{ t: '[تحليل]', bold: true, color: TAG.ana.color }, 'قراءة أو فرضية مبنية على النتائج، وتحتاج تحققًا من فريق المدرسة.'],
      [{ t: '[مقترح]', bold: true, color: TAG.sug.color }, 'توصية أو مبادرة أو أسلوب قياس قابل للتعديل، وليس قرارًا معتمدًا.'],
      [{ t: '[غير متاح]', bold: true, color: TAG.na.color }, 'معلومة غير موجودة في المصدر أو لم تُقرأ؛ لم تُخمَّن، وتُعبّأ من المدرسة.'],
    ], fit([2, 8], PW), { zebra: true }));
    add(spacer(100));
    add(h3('القواعد المعتمدة'));
    [`حدود مستويات الأداء من مفتاح التقرير: التميز 90 فأكثر، التقدم من 75 إلى أقل من 90، الانطلاق من 50 إلى أقل من 75، التهيئة أقل من 50.`,
      `حد التميز (${TARGET}%) مرجع مقارنة وليس مستهدفًا معتمدًا؛ مستهدفات المدرسة المدخلة في البرنامج تُعرض كما هي.`,
      'قيمة المجال/المعيار «المحسوبة» (حين لم تُقرأ قيمتها الرسمية) متوسط مباشر للمؤشرات وتُوسم «غير رسمية».',
      'شواهد البرنامج المعروضة هي المرفوعة فعليًا؛ والشواهد «المرجعية المقترحة» من الدليل المرجعي للمؤشرات المطابقة بالرمز فقط.',
      'لا تُعرض حالة تنفيذ أو نسبة إنجاز أو تواريخ أو مسؤولون ما لم تُدخلهم المدرسة.'].forEach((t) => add(bul(t)));
    add(note(`أُنشئت الوثيقة في ${dateAr(now.toISOString())} من نتيجة التحليل المحفوظة في البرنامج.`, { before: 160 }));

    // ═══ الغلاف ═══
    const cover = [];
    {
      const logoCell = (l, w) => new TableCell({ width: { size: w, type: WidthType.DXA }, borders: { top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } }, verticalAlign: VerticalAlign.CENTER, children: [(l && imgPara(l, 110, 'شعار المدرسة')) || new Paragraph({ children: [] })] });
      if (images.logoRight || images.logoLeft) {
        const nb = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
        cover.push(new Table({ rows: [new TableRow({ children: [logoCell(images.logoRight, PW / 2), logoCell(images.logoLeft, PW / 2)] })], width: { size: PW, type: WidthType.DXA }, columnWidths: [PW / 2, PW / 2], layout: TableLayoutType.FIXED, visuallyRightToLeft: true, borders: { top: nb, bottom: nb, left: nb, right: nb, insideHorizontal: nb, insideVertical: nb } }));
      }
      cover.push(spacer(1400));
      cover.push(table(null, [[{ el: [
        para([['التقرير التحليلي للتقويم ' + KW, { size: 30, bold: true, color: 'FFFFFF' }]], { align: AlignmentType.CENTER, after: 120, before: 360, line: 420 }),
        para([['التحليل وخطة التحسين', { size: 22, color: 'FFD54A', bold: true }]], { align: AlignmentType.CENTER, after: 360, line: 380 }),
      ], fill: NAVY }]], [PW]));
      cover.push(spacer(500));
      cover.push(para([[sNameOrNA, { size: 26, bold: true, color: NAVY }]], { align: AlignmentType.CENTER, after: 160 }));
      const sub = [];
      if (M.schoolType) sub.push(`نوع المدرسة: ${TYPE_LABEL[M.schoolType] || ''}`);
      if (rep.pdfCreationDate) sub.push(`تاريخ تقرير الهيئة: ${dateAr(rep.pdfCreationDate)}`);
      sub.push('العام الدراسي وفترة التقويم: ' + (images.cycle ? 'كما في دورة التقويم المعروضة في قسم البيانات الأساسية' : NA));
      sub.forEach((t) => cover.push(para([[t, { size: 12, color: MUTE }]], { align: AlignmentType.CENTER, after: 60 })));
      cover.push(spacer(500));
      cover.push(para([[`أُنشئ بتاريخ ${dateAr(now.toISOString())}`, { size: 10, color: MUTE }]], { align: AlignmentType.CENTER }));
    }

    // ── التجميع ───────────────────────────────────────────────
    const hdr = () => new Header({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, spacing: { after: 60 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: TEAL, space: 4 } }, children: [run(BIG ? [`${sNameOrNA} — ${docTitle}`, M.schoolType ? TYPE_LABEL[M.schoolType] : '', stageLabelText()].filter(Boolean).join(' | ') : `${sNameOrNA} — ${docTitle}`, { size: BIG ? 10 : 9, color: BIG ? RS.SECOND || MUTE : MUTE })] })] });
    const ftr = () => new Footer({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, children: [
      new TextRun({ children: ['صفحة ', PageNumber.CURRENT, ' من ', PageNumber.TOTAL_PAGES], font: fontObj, rightToLeft: true, size: BIG ? 21 : 18, sizeComplexScript: BIG ? 21 : 18, color: MUTE, language: { value: 'ar-SA', bidirectional: 'ar-SA' } })] })] });
    const margin = { top: 1134, bottom: 1134, left: 1134, right: 1134, header: 567, footer: 567 };
    const docTitle = input.plansOnly ? 'خطط تحسين المؤشرات' : 'التقرير التحليلي للتقويم ' + KW;
    if (input.plansOnly) {
      // ملف «خطط تحسين المؤشرات» المستقل: قالب «خطة التحسين والتطوير» المرجعي مربوطًا ببيانات الخطط والنتائج (PL والنموذج M)
      sections.length = 0; secNo = 0; cover.length = 0;
      plansReference();
      stats.plansOnly = true;
    }
    const hdrImg = input.plansOnly && input.visuals && input.visuals.header ? input.visuals.header(schoolName, input.region || '') : null;
    const chrome = !!hdrImg;
    const refMargin = chrome ? { top: 1730, bottom: 720, left: 902, right: 902, header: 0, footer: 0 } : { top: 1134, bottom: 1134, left: 902, right: 902, header: 567, footer: 567 };
    const chromeImg = (im, paras) => new Paragraph({ children: [img(im, 794)], indent: { left: -902, right: -902 }, spacing: { before: 0, after: 0, line: 240, lineRule: 'auto' } });
    const refHdr = () => new Header({ children: [chromeImg(hdrImg)] });
    const refFtr = () => new Footer({ children: [chromeImg({ data: RA.footer.src, w: RA.footer.w, h: RA.footer.h, type: 'jpg' })] });
    const docSections = cover.length ? [{ properties: { page: { margin, size: { width: 11906, height: 16838 } } }, children: cover }] : [];
    sections.forEach((sc) => docSections.push(sc.ref ? {
      properties: { page: { margin: refMargin, size: { width: 11906, height: 16838 } } },
      headers: { default: chrome ? refHdr() : hdr() }, footers: { default: chrome ? refFtr() : ftr() }, children: sc.kids,
    } : {
      properties: { page: { margin, size: sc.landscape ? { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE } : { width: 11906, height: 16838 } } },
      headers: { default: hdr() }, footers: { default: ftr() }, children: sc.kids,
    }));
    const hs = (id, size, color, before, after, bottom) => ({ id, name: id.replace('Heading', 'Heading '), basedOn: 'Normal', next: 'Normal', quickFormat: true,
      run: { font: fontObj, size: size * 2, sizeComplexScript: size * 2, bold: true, boldComplexScript: true, color, rightToLeft: true },
      paragraph: { spacing: { before, after }, keepNext: true, border: bottom ? { bottom: { style: BorderStyle.SINGLE, size: 8, color: TEAL, space: 4 } } : undefined } });
    const document = new Document({
      creator: sNameOrNA, title: docTitle, subject: docTitle, description: 'مبني على نتيجة تحليل تقرير الهيئة المحفوظة في البرنامج',
      styles: {
        default: { document: { run: { font: fontObj, size: SZ.body * 2, sizeComplexScript: SZ.body * 2, rightToLeft: true, language: { value: 'ar-SA', bidirectional: 'ar-SA' } }, paragraph: { spacing: { line: 300, lineRule: 'auto' } } } },
        paragraphStyles: [hs('Heading1', SZ.h1, NAVY, 120, 160, true), hs('Heading2', SZ.h2, '12406E', 240, 100, false), hs('Heading3', SZ.h3, INK, 200, 80, false)],
        toc: BIG ? { l1: 13, l2: 12, l3: 11 } : undefined, hf: BIG ? { head: 10, foot: 10.5 } : undefined,
      },
      numbering: { config: [{ reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.START, style: { paragraph: { indent: { start: 360, hanging: 260 } } } }] }] },
      sections: docSections,
    });
    return { document, summary: stats };
  }

  function makePlans(docx, input) { return make(docx, Object.assign({}, input, { plansOnly: true })); }

  return { make, makePlans, selectPriority, tracksOf, TBD, NA };
});

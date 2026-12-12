/* ════════════════════════════════════════════════════════════
   AnalysisExport — «عرض قيادي» (PowerPoint)
   ────────────────────────────────────────────────────────────
   يبني عرضًا تنفيذيًا (عناصر PowerPoint قابلة للتعديل: نصوص، جداول،
   مخططات أصلية — لا صور للشرائح) من نموذج «التحليل والتقييم» الحالي.

   قواعد البيانات (مفروضة في الكود):
     • لا قيم ثابتة: كل رقم/اسم يأتي من المُدخل (تقرير المدرسة المرفوع).
     • مصدر كل معلومة يُذكر داخل نص الشريحة نفسه («محسوب»، «تحليل النظام»، «مقترح»…)؛
       لا توجد شارات أو وسوم أعلى الشرائح.
     • لا متوسطات تُعرض كنتيجة رسمية: قيمة المجال/المعيار «المحسوبة»
       (حين لم تُقرأ قيمتها الرسمية) تُوسم «محسوب — غير رسمي».
     • «حد التميز 90%» مرجع مقارنة مأخوذ من مفتاح مستويات التقرير،
       وليس مستهدفًا معتمدًا للمدرسة.
     • المبادرات والأدلة المقترحة وسمها «مقترح» ولا تُعرض كإجراءات منفَّذة.
     • المسؤول/المدة/الحالة/الإنجاز غير موجودة في المصدر → «يحدده فريق المدرسة».
   الوحدة بلا اعتماد على DOM: تستقبل مُنشئ PptxGenJS وتُرجع العرض.
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./improvement-plans.js'), require('./report-style.js'));
  else root.AnalysisExport = factory(root.ImprovementPlans, root.ReportStyle);
})(typeof self !== 'undefined' ? self : this, function (IP, RSx) {
  'use strict';

  const RS = RSx || { INK: '1B2B3F', SECOND: '3A495E', MUTE: '4A596C', legible: (h) => h };
  const FONT = 'Arial';            // مثبَّت مع Windows/macOS ويدعم العربية
  const W = 13.333, H = 7.5, MX = 0.5;
  const C = { navy: '0B2A4A', navy2: '12406E', teal: '0D9488', ink: RS.INK, mute: RS.MUTE, line: 'DCE3EC', soft: 'F3F6FA', white: 'FFFFFF' };
  const ST = {
    excellent: { ar: 'التميز', color: '079455', tint: 'E6F6EE' },
    progress: { ar: 'التقدم', color: '1570EF', tint: 'E8F0FE' },
    launch: { ar: 'الانطلاق', color: 'DC6803', tint: 'FDF0E1' },
    prep: { ar: 'التهيئة', color: 'D92D20', tint: 'FDECEB' },
  };
  const ORDER = ['excellent', 'progress', 'launch', 'prep'];
  const TARGET = 90; // حد «التميز» في مفتاح مستويات التقرير (مرجع مقارنة)
  const TAGS = {
    reported: { ar: 'منقول من التقرير', color: '05603A', fill: 'E6F6EE' },
    computed: { ar: 'محسوب', color: '0A4B8F', fill: 'E8F0FE' },
    inferred: { ar: 'تحليل النظام', color: '5B2A86', fill: 'F1E9FA' },
    suggested: { ar: 'مقترح', color: '8A5100', fill: 'FFF1D6' },
  };
  const PRIORITY = { prep: 'عاجلة', launch: 'قصيرة المدى', progress: 'متوسطة المدى', excellent: 'مستمرة (استدامة)' };

  // خلفيات مصممة (JPEG مضمَّنة في analysis-export-bg.js). إن لم تتوفر يُستعمل لون ثابت دون أن يفشل الإنشاء.
  const BG = (function () {
    try { if (typeof module === 'object' && module.exports) return require('./analysis-export-bg.js'); } catch (e) { /* يُستعمل البديل */ }
    return (typeof self !== 'undefined' ? self : this).AnalysisExportBg || {};
  })();
  // نمط كل نوع شريحة: الخلفية + لون التمييز (يتناسق مع خلفيته) + هل هي داكنة
  const THEME = {
    cover: { bg: 'cover', accent: '0D9488', fallback: '0B2A4A', dark: true },
    exec: { bg: 'exec', accent: '12406E', fallback: 'F5F9FE' },
    overview: { bg: 'overview', accent: '0D9488', fallback: 'F4F8FB' },
    domain: { bg: 'domain', accent: '1570EF', fallback: 'F6F9FD' },
    strength: { bg: 'strength', accent: '079455', fallback: 'F3FAF6' },
    gap: { bg: 'gap', accent: 'DC6803', fallback: 'FFF9F1' },
    plan: { bg: 'plan', accent: '5B2A86', fallback: 'F7F6FD' },
    evidence: { bg: 'evidence', accent: '0D9488', fallback: 'F2FAFA' },
    board: { bg: 'board', accent: '12406E', fallback: 'F5F7FA' },
    appendix: { bg: 'appendix', accent: '5D6B7E', fallback: 'FAFBFC' },
    close: { bg: 'close', accent: '0D9488', fallback: '0B2A4A', dark: true },
  };

  const r2 = (v) => Math.round(v * 100) / 100;
  const pct = (v) => (v == null ? '—' : r2(v) + '%');
  const stOf = (v) => (v == null ? null : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');
  const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; };
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim();

  // ── تحليل مشتق من النموذج (لا قيم خارجه) ─────────────────────
  function derive(M) {
    const inds = M.inds.filter((i) => i.value != null && i.code);
    const asc = inds.slice().sort((a, b) => a.value - b.value || a.code.localeCompare(b.code, undefined, { numeric: true }));
    const desc = asc.slice().reverse();
    const gaps = asc.filter((i) => i.value < TARGET);
    const counts = { excellent: 0, progress: 0, launch: 0, prep: 0 };
    inds.forEach((i) => { counts[i.status || stOf(i.value)]++; });
    const doms = M.doms.filter((d) => d.value != null);
    const domAsc = doms.slice().sort((a, b) => a.value - b.value);
    const stdsAsc = M.stds.filter((s) => s.value != null).sort((a, b) => a.value - b.value);
    const nearExc = inds.filter((i) => i.value >= 85 && i.value < TARGET).sort((a, b) => b.value - a.value);
    return { inds, asc, desc, gaps, counts, doms, domAsc, stdsAsc, nearExc, total: inds.length };
  }
  const label = (i) => (i.text ? i.text : 'نص المؤشر غير متاح في البرنامج');
  const gapOf = (v) => r2(Math.max(0, TARGET - v));

  // التشخيص المشترك بين «العرض القيادي» و«التقرير التحليلي للتقويم الذاتي»: حقائق (من التقرير) / فرضيات تحتاج تحققًا / أسئلة للتحقق.
  function diagnosis(M, D) {
    const facts = [];
    if (D.domAsc.length) facts.push(`أعلى المجالات «${D.domAsc[D.domAsc.length - 1].name}» (${pct(D.domAsc[D.domAsc.length - 1].value)})، وأدناها «${D.domAsc[0].name}» (${pct(D.domAsc[0].value)}).`);
    facts.push(`${D.counts.excellent} من ${D.total} مؤشرًا بمستوى التميز؛ ${D.counts.launch + D.counts.prep} مؤشرًا في الانطلاق أو التهيئة.`);
    if (D.stdsAsc.length) facts.push(`أدنى المعايير: «${D.stdsAsc[0].name}» (${pct(D.stdsAsc[0].value)}${D.stdsAsc[0].computed ? '، محسوب' : ''}).`);
    const lowDom = D.domAsc[0];
    const hyp = [];
    if (lowDom && lowDom.value < TARGET) {
      const inDom = D.inds.filter((i) => i.domainId === lowDom.id), gp = inDom.filter((i) => i.value < TARGET);
      hyp.push(gp.length * 2 <= inDom.length ? `قد تتركز فجوة «${lowDom.name}» في ${gp.length} مؤشرات من ${inDom.length} (${gp.slice(0, 3).map((i) => i.code).join('، ')}) لا في المجال كله — يلزم التحقق.` : `${gp.length} من ${inDom.length} مؤشرات في «${lowDom.name}» دون حد التميز؛ قد يشير ذلك إلى مسألة شاملة في المجال تحتاج إلى تحقق.`);
    }
    const clusters = {};
    D.gaps.forEach((i) => { clusters[i.stdId] = (clusters[i.stdId] || 0) + 1; });
    const multi = Object.keys(clusters).filter((k) => clusters[k] >= 2).sort((a, b) => clusters[b] - clusters[a])[0];
    if (multi) { const sd = M.stdMap[multi]; hyp.push(`مؤشرات معيار «${sd ? sd.name : multi}» (${clusters[multi]} مؤشرات دون التميز) متقاربة، وقد تصلح لمسار تحسين واحد.`); }
    hyp.push('أسباب الانخفاض غير مذكورة في التقرير؛ أي تفسير للأسباب فرضية حتى تُراجع بيانات الأداء الفعلية.');
    const evM = D.gaps.filter((i) => i.ev && i.ev.complete && i.value < 75);
    const qs = ['هل تتسق نتائج المؤشرات الأدنى مع بيانات المدرسة الداخلية؟', 'أيّ المؤشرات المنخفضة أعلى أثرًا على المتعلمين؟ (يحدده فريق المدرسة)', evM.length ? `${evM.length} مؤشرًا منخفضًا لديه شواهد مكتملة في البرنامج: ما سبب عدم انعكاسها على الأداء؟ (اكتمال الشواهد ≠ جودة الأداء)` : 'هل تغطي الشواهد الحالية المؤشرات الأدنى نتيجة؟'];
    return { facts, hyp, qs };
  }

  // ── أدوات الرسم ───────────────────────────────────────────────
  function make(PptxGenJS, input) {
    const { model: M, resp: R, schoolName, school, images } = input;
    const KW = (M && M.reportType === 'external') ? 'الخارجي' : 'الذاتي';   // نوع التقرير المحلَّل
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    pptx.rtlMode = true;
    pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };
    pptx.title = `عرض قيادي للتقويم المدرسي ${KW} — ${schoolName}`;
    pptx.subject = 'عرض قيادي مبني على تقرير التقويم المدرسي ' + KW + ' المرفوع';
    pptx.author = clean(schoolName);
    pptx.company = clean(schoolName);
    const D = derive(M);
    const PL = IP.build(M, { targets: input.targets });   // المصدر المشترك لخطط المؤشرات (الواجهة + التقرير + العرض)
    const pv = (i) => (PL.byCode[i.code] && PL.byCode[i.code].view) || null;
    const footer = `${clean(schoolName)} — عرض قيادي للتقويم المدرسي ${KW}`;
    const masters = {};
    // ماستر لكل نمط: الخلفية تُخزَّن مرة واحدة في الملف مهما تكرر استعمالها
    function newSlide(themeKey) {
      const th = THEME[themeKey] || THEME.appendix, name = 'LEAD_' + th.bg;
      if (!masters[name]) { pptx.defineSlideMaster({ title: name, background: BG[th.bg] ? { path: 'lead-' + th.bg + '.jpg', data: BG[th.bg] } : { color: th.fallback } }); masters[name] = true; }
      return pptx.addSlide({ masterName: name });
    }
    let n = 0;

    const T = (s, text, o) => { const opt = Object.assign({ fontFace: FONT, fontSize: 14, color: C.ink, align: 'right', valign: 'top', rtlMode: true, lang: 'ar-SA', margin: 0 }, o); if (typeof opt.color === 'string') opt.color = RS.legible(opt.color); return s.addText(text, opt); };
    const SHADOW = { type: 'outer', color: '0B2A4A', opacity: 0.14, blur: 7, offset: 2, angle: 90 };
    const box = (s, o) => s.addShape(pptx.ShapeType.roundRect, Object.assign({ rectRadius: 0.08, line: { color: C.line, width: 0.75 }, fill: { color: C.white }, shadow: Object.assign({}, SHADOW) }, o)); // نسخة جديدة لكل شكل: PptxGenJS يحوّل وحدات الظل داخل الكائن نفسه، فمشاركته تضرب القيم في كل استعمال (blurRad=Infinity)
    const rect = (s, o) => s.addShape(pptx.ShapeType.rect, Object.assign({ line: { type: 'none' } }, o));
    // موضع بطاقة i من n ابتداءً من اليمين (RTL)
    const rx = (i, cnt, gap, left, width) => { left = left == null ? MX : left; width = width == null ? W - 2 * MX : width; const cw = (width - gap * (cnt - 1)) / cnt; return { x: left + width - (i + 1) * cw - i * gap, w: cw }; };

    // الوسوم العلوية («منقول من التقرير» وغيرها) أُزيلت نهائيًا من كل الشرائح؛ المصدر يُذكر داخل النص.
    function slide(title, message, _unused, notes, themeKey) {
      const th = THEME[themeKey] || THEME.appendix, dk = !!th.dark;
      const s = newSlide(themeKey); n++;
      // العنوان على شريط داكن مدمج في الخلفية (كل الأنماط) + خط ذهبي قصير فوق العنوان
      rect(s, { x: W - MX - 0.9, y: 0.4, w: 0.9, h: 0.06, fill: { color: 'FFD54A' } });
      T(s, title, { x: MX, y: 0.52, w: W - 2 * MX, h: 0.64, fontSize: 27, bold: true, color: C.white, valign: 'middle' });
      if (message) T(s, message, { x: MX, y: 1.2, w: W - 2 * MX, h: 0.5, fontSize: 14, color: 'D6E4F3', valign: 'top' });
      rect(s, { x: MX, y: 7.02, w: W - 2 * MX, h: 0.01, fill: { color: dk ? '3D6A93' : C.line } });
      T(s, footer, { x: W / 2 - 3.2, y: 7.08, w: 6.4, h: 0.3, fontSize: 10, color: dk ? 'C9D6E5' : C.mute, align: 'center', valign: 'middle' });
      s.addText(String(n), { x: MX, y: 7.08, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 11, color: dk ? 'C9D6E5' : C.mute, align: 'left', valign: 'middle', margin: 0 });
      if (notes) s.addNotes(notes);
      return s;
    }
    const chipText = (s, st, x, y, w, h, size) => s.addText(ST[st].ar, { x, y, w, h, fontFace: FONT, fontSize: size || 11, bold: true, color: C.white, align: 'center', valign: 'middle', rtlMode: true, lang: 'ar-SA', margin: 0, fill: { color: ST[st].color }, shape: pptx.ShapeType.roundRect, rectRadius: 0.1 });
    function bullets(s, items, o) {
      const runs = items.map((t, i) => ({ text: t, options: { bullet: { indent: 14 }, breakLine: i < items.length - 1, paraSpaceAfter: (o && o.paraSpaceAfter) || 6 } }));
      T(s, runs, Object.assign({ fontSize: 13 }, o));
    }
    function card(s, x, y, w, h, title, color) {
      box(s, { x, y, w, h });
      rect(s, { x: x + w - 0.07, y: y + 0.12, w: 0.07, h: h - 0.24, fill: { color: color || C.teal } });
      T(s, title, { x: x + 0.2, y: y + 0.12, w: w - 0.5, h: 0.4, fontSize: 15, bold: true, color: color || C.navy });
    }
    function table(s, head, body, o) {
      const hr = head.map((h) => ({ text: h, options: { bold: true, color: C.white, fill: { color: C.navy }, align: 'center', valign: 'middle', fontSize: o.fs || 11, rtlMode: true } }));
      const br = body.map((r) => r.map((c) => {
        const cell = typeof c === 'object' && c !== null && c.text !== undefined ? c : { text: String(c) };
        cell.options = Object.assign({ fontSize: o.fs || 11, color: C.ink, align: 'right', valign: 'middle', rtlMode: true, border: { type: 'solid', color: C.line, pt: 0.75 }, margin: [0.03, 0.08, 0.03, 0.08] }, cell.options || {});
        return cell;
      }));
      const colW = o.colW.slice().reverse();
      s.addTable([hr.slice().reverse()].concat(br.map((r) => r.slice().reverse())), { x: o.x, y: o.y, w: o.w, colW, fontFace: FONT, rowH: o.rowH, autoPage: false });
    }
    const stCell = (st) => ({ text: st ? ST[st].ar : '—', options: { bold: true, color: C.white, fill: { color: st ? ST[st].color : '8A97A8' }, align: 'center' } });

    // ── شريحة خطة مؤشر (من الخطة المشتركة): نص رسمي كامل + نتيجة + مبادرة + برامج + أدلة + فريق + قياس ──
    function planSlide(i, title, notes, extraTag) {
      const v = i.view, st = i.status;
      const s = slide(title, label(i), ['reported', 'suggested'], notes, 'plan'); void extraTag;
      const sc = st ? ST[st] : null, mc = v ? v.modeColor : RS.MUTE;
      box(s, { x: W - MX - 2.9, y: 1.85, w: 2.9, h: 1.4, fill: { color: sc ? sc.tint : C.soft }, line: { color: sc ? sc.color : C.line, width: 1.25 } });
      T(s, 'النتيجة الحالية', { x: W - MX - 2.9, y: 1.9, w: 2.9, h: 0.26, fontSize: 11, color: C.mute, align: 'center' });
      T(s, i.hasResult ? pct(i.value) : 'لا نتيجة', { x: W - MX - 2.9, y: 2.15, w: 2.9, h: 0.6, fontSize: i.hasResult ? 30 : 20, bold: true, color: sc ? sc.color : C.mute, align: 'center', valign: 'middle' });
      if (st) chipText(s, st, W - MX - 1.95, 2.8, 1.0, 0.34, 12); else T(s, 'غير مشمول في التقرير', { x: W - MX - 2.9, y: 2.82, w: 2.9, h: 0.3, fontSize: 11, color: C.mute, align: 'center' });
      const aw = W - 2 * MX - 2.9 - 0.25;
      card(s, MX, 1.85, aw, 1.4, `المبادرة: ${v ? v.initiative : '—'} · خطة ${v ? v.modeLabel : '—'}`, mc);
      T(s, v ? v.recommendation : 'لا توجد خطة مرجعية مطابقة لهذا المؤشر', { x: MX + 0.2, y: 2.3, w: aw - 0.45, h: 0.92, fontSize: 11 });
      if (!v) return s;
      const half = (W - 2 * MX - 0.25) / 2;
      card(s, MX + half + 0.25, 3.4, half, 3.5, 'البرامج وأساليب التنفيذ', ST.progress.color);
      T(s, v.programs.map((p, k) => ({ text: `${k + 1}. ${p}`, options: { breakLine: k < v.programs.length - 1, paraSpaceAfter: 6 } })), { x: MX + half + 0.45, y: 3.9, w: half - 0.7, h: 2.95, fontSize: 12 });
      card(s, MX, 3.4, half, 1.95, 'الأدلة والشواهد', ST.excellent.color);
      T(s, v.evidence.map((p, k) => ({ text: p, options: { bullet: { indent: 12 }, breakLine: k < v.evidence.length - 1, paraSpaceAfter: 2 } })), { x: MX + 0.2, y: 3.85, w: half - 0.45, h: 1.45, fontSize: 9.5 });
      card(s, MX, 5.45, half, 1.45, 'المسؤولية والفترة والقياس', ST.launch.color);
      T(s, [
        { text: 'الفريق المكلف: ', options: { bold: true } }, { text: v.team.join(' · '), options: { breakLine: true } },
        { text: 'المتابعة: ', options: { bold: true } }, { text: `${v.followTeam} — ${v.cadence} — ${v.period}`, options: { breakLine: true } },
        { text: 'المستهدف: ', options: { bold: true } }, { text: v.target != null ? v.targetText + (v.targetDefault ? ' (افتراضي)' : '') : 'غير متاح', options: { breakLine: true } },
        { text: 'مؤشر القياس: ', options: { bold: true } }, { text: cut(v.kpi, 110), options: {} },
      ], { x: MX + 0.2, y: 5.85, w: half - 0.45, h: 1.02, fontSize: 9, paraSpaceAfter: 1 });
      return s;
    }

    // ── 1) الغلاف ────────────────────────────────────────────
    (function cover() {
      const s = newSlide('cover'); n++;
      T(s, 'عرض قيادي', { x: 0.9, y: 0.95, w: W - 1.8, h: 0.7, fontSize: 24, color: 'FFD54A', bold: true });
      T(s, 'للتقويم المدرسي ' + KW, { x: 0.9, y: 1.55, w: W - 1.8, h: 0.9, fontSize: 38, color: C.white, bold: true });
      rect(s, { x: W - 0.9 - 1.3, y: 2.5, w: 1.3, h: 0.05, fill: { color: 'FFD54A' } });
      T(s, clean(schoolName), { x: 0.9, y: 2.65, w: W - 1.8, h: 0.8, fontSize: 28, color: 'FFD54A', bold: true });
      const metaBits = [];
      if (R.report && R.report.pdfCreationDate) { try { metaBits.push('تاريخ التقرير: ' + new Date(R.report.pdfCreationDate).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' })); } catch (e) { /* optional */ } }
      if (school && school.stage) metaBits.push('المرحلة: ' + clean(school.stage));
      if (metaBits.length) T(s, metaBits.join('   |   '), { x: 0.9, y: 3.45, w: W - 1.8, h: 0.4, fontSize: 14, color: 'C9D6E5' });
      // بيانات الهوية كما وردت في التقرير (صور مقصوصة من الصفحة الأولى — دون إعادة كتابتها)
      let y = 4.15;
      if (images && images.schoolCard) {
        const w = Math.min(7.4, W - 2.2), h = w * images.schoolCard.h / images.schoolCard.w;
        const hh = Math.min(h, 2.2), ww = hh * images.schoolCard.w / images.schoolCard.h;
        rect(s, { x: W - 0.9 - ww - 0.1, y: y - 0.05, w: ww + 0.2, h: hh + 0.1, fill: { color: C.white } });
        s.addImage({ data: images.schoolCard.data, x: W - 0.9 - ww, y, w: ww, h: hh, altText: 'بيانات المدرسة كما وردت في التقرير' });
        if (images.cycle) {
          const ch = 0.42, cw = ch * images.cycle.w / images.cycle.h;
          rect(s, { x: W - 0.9 - ww - 0.1 - 0.3 - cw - 0.2, y: y - 0.05, w: cw + 0.2, h: ch + 0.1, fill: { color: C.white } });
          s.addImage({ data: images.cycle.data, x: W - 0.9 - ww - 0.1 - 0.3 - cw - 0.1, y, w: cw, h: ch, altText: 'دورة التقويم كما وردت في التقرير' });
        }
        y += hh + 0.3;
      } else if (images && images.cycle) {
        const ch = 0.42, cw = ch * images.cycle.w / images.cycle.h;
        rect(s, { x: W - 0.9 - cw - 0.2, y: y - 0.05, w: cw + 0.2, h: ch + 0.1, fill: { color: C.white } });
        s.addImage({ data: images.cycle.data, x: W - 0.9 - cw - 0.1, y, w: cw, h: ch });
        y += 0.8;
      }
      T(s, 'أُعدّ هذا العرض آليًا من تقرير الهيئة المرفوع في البرنامج (ملف: ' + clean(R.report && R.report.originalName) + '). النتائج منقولة من التقرير؛ والتحليلات والمقترحات مُوسومة بمصدرها.', { x: 0.9, y: 6.55, w: W - 1.8, h: 0.6, fontSize: 11, color: '9FB4CC' });
      s.addNotes('الغلاف: بيانات الهوية معروضة كما وردت في التقرير الأصلي (صورة مقصوصة) ولم تُعاد كتابتها لتجنب أخطاء القراءة.');
    })();

    // ── 2) الملخص التنفيذي ───────────────────────────────────
    (function exec() {
      const ov = M.overall;
      const lead = D.domAsc.length ? `${D.domAsc[D.domAsc.length - 1].name} أعلى المجالات (${pct(D.domAsc[D.domAsc.length - 1].value)})${D.domAsc.length > 1 ? `، و${D.domAsc[0].name} أدناها (${pct(D.domAsc[0].value)})` : ''}.` : '';
      const s = slide('الملخص التنفيذي', lead || 'خلاصة نتائج التقرير', ['reported', 'inferred'],
        'النتيجة العامة والمجالات منقولة من التقرير. الاستنتاجات المكتوبة تحت «ما تعنيه النتائج» هي تحليل النظام.', 'exec');
      // نتيجة عامة
      box(s, { x: W - MX - 3.3, y: 1.85, w: 3.3, h: 2.35, fill: { color: C.navy }, line: { color: C.navy } });
      T(s, 'النتيجة العامة (التقدم العام)', { x: W - MX - 3.2, y: 1.97, w: 3.1, h: 0.35, fontSize: 13, color: '9CC9F0', align: 'center' });
      T(s, pct(ov.value), { x: W - MX - 3.2, y: 2.38, w: 3.1, h: 0.9, fontSize: 48, bold: true, color: C.white, align: 'center', valign: 'middle' });
      if (ov.status) chipText(s, ov.status, W - MX - 2.15, 3.4, 1.0, 0.38, 14);
      T(s, ov.corrected ? 'قيمة مؤكَّدة يدويًا' : 'منقولة من التقرير', { x: W - MX - 3.2, y: 3.85, w: 3.1, h: 0.3, fontSize: 10, color: '9FB4CC', align: 'center' });
      // KPI
      const kp = [['المجالات', M.doms.length], ['المعايير', M.stds.length], ['المؤشرات المقروءة', D.total], ['بمستوى التميز', D.counts.excellent]];
      kp.forEach((k, i) => {
        const p = rx(i, 4, 0.2, MX, W - 2 * MX - 3.3 - 0.3);
        box(s, { x: p.x, y: 1.85, w: p.w, h: 1.05 });
        T(s, String(k[1]), { x: p.x, y: 1.9, w: p.w, h: 0.55, fontSize: 28, bold: true, color: C.navy, align: 'center', valign: 'middle' });
        T(s, k[0], { x: p.x, y: 2.5, w: p.w, h: 0.3, fontSize: 12, color: C.mute, align: 'center' });
      });
      // قوة / فجوة
      const best = D.doms.slice().sort((a, b) => b.value - a.value).slice(0, 2);
      const sx = rx(0, 2, 0.2, MX, W - 2 * MX - 3.3 - 0.3);
      const sy = rx(1, 2, 0.2, MX, W - 2 * MX - 3.3 - 0.3);
      card(s, sx.x, 3.05, sx.w, 1.15, 'أهم جوانب القوة', ST.excellent.color);
      T(s, best.map((d) => `${d.name}: ${pct(d.value)} — ${d.status ? ST[d.status].ar : ''}`).join('\n') || '—', { x: sx.x + 0.2, y: 3.5, w: sx.w - 0.45, h: 0.7, fontSize: 12 });
      card(s, sy.x, 3.05, sy.w, 1.15, 'أبرز الفجوات', ST.launch.color);
      const lowD = D.domAsc.filter((d) => d.value < TARGET).slice(0, 2);
      T(s, (lowD.length ? lowD.map((d) => `${d.name}: ${pct(d.value)} — ${d.status ? ST[d.status].ar : ''}`) : ['لا يوجد مجال دون حد التميز (90%)']).join('\n'), { x: sy.x + 0.2, y: 3.5, w: sy.w - 0.45, h: 0.7, fontSize: 12 });
      // ما تعنيه النتائج
      box(s, { x: MX, y: 4.4, w: W - 2 * MX, h: 2.5, fill: { color: C.soft } });
      T(s, 'ما تعنيه النتائج لقيادة المدرسة — تحليل النظام', { x: MX + 0.2, y: 4.5, w: W - 2 * MX - 0.4, h: 0.4, fontSize: 15, bold: true, color: C.navy });
      const pts = [];
      pts.push(`${D.counts.excellent} من ${D.total} مؤشرًا (${D.total ? Math.round(D.counts.excellent / D.total * 100) : 0}%) بمستوى التميز، و${D.gaps.length} مؤشرًا دون حد التميز.`);
      if (D.gaps.length) pts.push(`أدنى المؤشرات: ${D.gaps.slice(0, 3).map((i) => `${i.code} (${pct(i.value)})`).join('، ')} — وهي الأولى بالمراجعة.`);
      if (D.domAsc.length > 1 && D.domAsc[0].value < TARGET) pts.push(`يستحق مجال «${D.domAsc[0].name}» أولوية التركيز لأنه الأقل نتيجة بين المجالات.`);
      pts.push('نتائج هذا التقرير ليست تصنيفًا معتمدًا للمدرسة؛ هي أساس لبناء خطط التطوير والتحسين.');
      bullets(s, pts, { x: MX + 0.2, y: 4.98, w: W - 2 * MX - 0.4, h: 1.9, fontSize: 14.5, paraSpaceAfter: 9 });
    })();

    // ── 3) لوحة النتائج العامة ───────────────────────────────
    (function overall() {
      const s = slide('لوحة النتائج العامة', `توزيع ${D.total} مؤشرًا حسب مستويات الأداء الواردة في التقرير`, ['reported', 'computed'],
        'عدد المؤشرات في كل مستوى محسوب من قيم المؤشرات المقروءة؛ حدود المستويات من مفتاح التقرير.', 'overview');
      const labels = [], values = [], colors = [];
      ORDER.forEach((k) => { if (D.counts[k]) { labels.push(`${ST[k].ar} (${D.counts[k]})`); values.push(D.counts[k]); colors.push(ST[k].color); } });
      if (values.length) {
        s.addChart(pptx.charts.DOUGHNUT, [{ name: 'عدد المؤشرات', labels, values }], { x: MX, y: 1.8, w: 5.6, h: 4.9, holeSize: 58, chartColors: colors, showLegend: true, legendPos: 'b', legendFontFace: FONT, legendFontSize: 12, showValue: true, showPercent: false, dataLabelColor: C.white, dataLabelFontSize: 14, dataLabelFontBold: true, dataBorder: { pt: 2, color: 'FFFFFF' } });
      }
      // بطاقات
      const cx = W - MX - 6.3;
      ORDER.forEach((k, i) => {
        const col = i % 2, row = Math.floor(i / 2);
        const x = cx + (1 - col) * 3.15, y = 1.85 + row * 1.65;
        box(s, { x, y, w: 3.0, h: 1.5, fill: { color: ST[k].tint }, line: { color: ST[k].color, width: 1 } });
        T(s, String(D.counts[k]), { x, y: y + 0.1, w: 3.0, h: 0.7, fontSize: 36, bold: true, color: ST[k].color, align: 'center', valign: 'middle' });
        T(s, `${ST[k].ar} — ${D.total ? Math.round(D.counts[k] / D.total * 100) : 0}% من المؤشرات`, { x, y: y + 0.85, w: 3.0, h: 0.3, fontSize: 12, bold: true, color: C.ink, align: 'center' });
        T(s, k === 'excellent' ? '90 فأكثر' : k === 'progress' ? 'من 75 إلى أقل من 90' : k === 'launch' ? 'من 50 إلى أقل من 75' : 'أقل من 50', { x, y: y + 1.15, w: 3.0, h: 0.28, fontSize: 11, color: C.mute, align: 'center' });
      });
      T(s, `المجالات: ${M.doms.length} · المعايير: ${M.stds.length} · المؤشرات المقروءة: ${D.total}${M.absent.length ? ` · مؤشرات في البرنامج غير مشمولة في التقرير: ${M.absent.length}` : ''}`, { x: cx, y: 5.25, w: 6.3, h: 0.4, fontSize: 12, color: C.mute });
      T(s, 'قراءة الرسم: كلما اتسعت شريحة «التميز» زادت الممارسات المستقرة؛ وتحدد شرائح «الانطلاق» و«التهيئة» نطاق التدخل.', { x: cx, y: 5.7, w: 6.3, h: 0.7, fontSize: 12, color: C.mute });
    })();

    // ── 4) مقارنة المجالات ───────────────────────────────────
    (function domains() {
      const ds = M.doms.filter((d) => d.value != null);
      const s = slide('مقارنة نتائج المجالات', ds.length ? `الفارق بين أعلى مجال وأدناه ${r2(Math.max(...ds.map((d) => d.value)) - Math.min(...ds.map((d) => d.value)))} نقطة` : 'لا توجد نتائج مجالات مقروءة', ['reported', 'computed'],
        'نتائج المجالات منقولة من التقرير (إلا ما وُسم محسوبًا). الفارق محسوب.', 'overview');
      if (!ds.length) return;
      s.addChart(pptx.charts.BAR, [{ name: 'نتيجة المجال %', labels: ds.map((d) => d.name), values: ds.map((d) => r2(d.value)) }], { x: MX, y: 1.8, w: ds.length >= 3 ? 7.0 : W - 2 * MX, h: 4.75, barDir: 'col', chartColors: ds.map((d) => ST[d.status || stOf(d.value)].color), catAxisOrientation: 'maxMin', valAxisMaxVal: 100, valAxisMinVal: 0, valAxisMajorUnit: 25, valAxisLabelFormatCode: '0"%"', showValue: true, dataLabelFormatCode: '0.##"%"', dataLabelFontSize: 13, dataLabelFontBold: true, catAxisLabelFontSize: 12, catAxisLabelFontFace: FONT, valAxisLabelFontSize: 11, showLegend: false, valGridLine: { color: 'E4EAF2', size: 0.75 }, barGapWidthPct: 60 });
      if (ds.length >= 3) {
        s.addChart(pptx.charts.RADAR, [{ name: 'نتيجة المجال %', labels: ds.map((d) => d.name), values: ds.map((d) => r2(d.value)) }], { x: W - MX - 5.1, y: 1.8, w: 5.1, h: 4.9, radarStyle: 'standard', chartColors: [C.navy2], lineSize: 2, lineDataSymbol: 'circle', lineDataSymbolSize: 7, valAxisMaxVal: 100, valAxisMinVal: 0, valAxisMajorUnit: 25, catAxisLabelFontSize: 11, catAxisLabelFontFace: FONT, valAxisLabelFontSize: 9, showLegend: false });
      }
      T(s, 'ألوان الأعمدة = مستوى الأداء بحسب مفتاح التقرير: التميز (أخضر) · التقدم (أزرق) · الانطلاق (برتقالي) · التهيئة (أحمر). اسم المستوى مذكور في شرائح المجالات.', { x: MX, y: 6.62, w: W - 2 * MX, h: 0.35, fontSize: 11, color: C.mute });
    })();

    // ── 4-ب) توزيع المؤشرات حسب المجال والمستوى (عدٌّ محسوب) ─────────
    (function domainLevels() {
      const ds = M.doms.filter((d) => D.inds.some((i) => i.domainId === d.id));
      if (!ds.length) return;
      const s = slide('تحليل المؤشرات حسب المجال والمستوى', 'عدٌّ محسوب من نتائج المؤشرات المقروءة', ['computed'],
        'العدّ محسوب من المؤشرات المقروءة. المتوسط البسيط محسوب وغير رسمي، ونتائج المجالات الرسمية قد تُحسب بأوزان لا يوضحها التقرير.', 'overview');
      const rows = ds.map((d) => { const di = D.inds.filter((i) => i.domainId === d.id); const c = { excellent: 0, progress: 0, launch: 0, prep: 0 }; di.forEach((i) => { c[i.status || stOf(i.value)]++; }); const avg = di.reduce((a, i) => a + i.value, 0) / di.length; return [{ text: d.name, options: { bold: true } }, { text: String(di.length), options: { align: 'center' } }, { text: String(c.excellent), options: { align: 'center', bold: true, color: ST.excellent.color } }, { text: String(c.progress), options: { align: 'center', bold: true, color: ST.progress.color } }, { text: String(c.launch), options: { align: 'center', bold: true, color: ST.launch.color } }, { text: String(c.prep), options: { align: 'center', bold: true, color: ST.prep.color } }, { text: pct(avg), options: { align: 'center' } }]; });
      const tot = [{ text: 'الإجمالي', options: { bold: true } }, { text: String(D.total), options: { align: 'center', bold: true } }].concat(ORDER.map((k) => ({ text: String(D.counts[k]), options: { align: 'center', bold: true, color: ST[k].color } })), [{ text: '—', options: { align: 'center' } }]);
      table(s, ['المجال', 'المؤشرات', 'التميز', 'التقدم', 'الانطلاق', 'التهيئة', 'المتوسط البسيط (محسوب)'], rows.concat([tot]), { x: MX, y: 1.85, w: W - 2 * MX, colW: [4.0, 1.3, 1.2, 1.2, 1.3, 1.2, 2.13], rowH: 0.55, fs: 12.5 });
      T(s, 'المتوسط البسيط للمؤشرات قد يختلف عن النتيجة الرسمية للمجال لأن التقرير لا يوضح أوزان المؤشرات؛ المرجع الرسمي هو نتيجة المجال في الشرائح الأخرى.', { x: MX, y: 6.4, w: W - 2 * MX, h: 0.5, fontSize: 11.5, color: C.mute });
    })();

    // ── 5) شريحة لكل مجال ────────────────────────────────────
    M.doms.slice(0, 8).forEach((d) => {
      const stds = M.stds.filter((x) => x.domainId === d.id);
      const di = D.inds.filter((i) => i.domainId === d.id);
      const dgap = di.filter((i) => i.value < TARGET).sort((a, b) => a.value - b.value);
      const dtop = di.slice().sort((a, b) => b.value - a.value);
      const st = d.status;
      const kinds = ['reported', 'inferred'].concat(d.computed || stds.some((x) => x.computed) ? ['computed'] : []);
      const s = slide(`مجال ${d.name}`, st ? `${pct(d.value)} — مستوى «${ST[st].ar}»${d.computed ? ' (قيمة محسوبة غير رسمية)' : ''}` : 'نتيجة المجال غير متاحة', kinds,
        'نتيجة المجال والمعايير منقولة من التقرير؛ القيم الموسومة «محسوبة» استُنتجت لعدم تيسر قراءة قيمتها الرسمية. التفسير تحليل النظام.', 'domain');
      // بطاقة النتيجة
      box(s, { x: W - MX - 2.9, y: 1.85, w: 2.9, h: 2.3, fill: { color: st ? ST[st].tint : C.soft }, line: { color: st ? ST[st].color : C.line, width: 1.25 } });
      T(s, pct(d.value), { x: W - MX - 2.9, y: 1.95, w: 2.9, h: 0.85, fontSize: 40, bold: true, color: st ? ST[st].color : C.mute, align: 'center', valign: 'middle' });
      if (st) chipText(s, st, W - MX - 1.95, 2.9, 1.0, 0.4, 14);
      T(s, `${stds.length} معايير · ${di.length} مؤشرًا`, { x: W - MX - 2.9, y: 3.5, w: 2.9, h: 0.3, fontSize: 11, color: C.mute, align: 'center' });
      // المعايير: أشرطة (يمين: الاسم · وسط: الشريط · يسار: القيمة)
      const aw = W - 2 * MX - 2.9 - 0.3;           // عرض منطقة المعايير
      T(s, 'نتائج المعايير', { x: MX, y: 1.85, w: aw, h: 0.35, fontSize: 14, bold: true, color: C.navy });
      const nameW = 4.0, valW = 1.1, barW = aw - nameW - valW - 0.3;
      const shown = stds.slice(0, 6), step = shown.length <= 3 ? 0.58 : shown.length === 4 ? 0.46 : 0.31, big = step > 0.4;
      shown.forEach((sd, i) => {
        const y = 2.3 + i * step, sc = sd.status || stOf(sd.value);
        T(s, cut(sd.name, 46) + (sd.computed ? ' (محسوب)' : ''), { x: MX + aw - nameW, y, w: nameW, h: 0.3, fontSize: big ? 14 : 12, valign: 'middle' });
        const bx = MX + valW + 0.1, bh = big ? 0.22 : 0.16;
        rect(s, { x: bx, y: y + (0.3 - bh) / 2, w: barW, h: bh, fill: { color: 'E1E8F1' } });
        if (sd.value != null) rect(s, { x: bx + barW * (1 - Math.min(100, sd.value) / 100), y: y + (0.3 - bh) / 2, w: barW * Math.min(100, sd.value) / 100, h: bh, fill: { color: sc ? ST[sc].color : '8A97A8' } });
        T(s, pct(sd.value), { x: MX, y, w: valW, h: 0.3, fontSize: big ? 14 : 12, bold: true, color: sc ? ST[sc].color : C.mute, align: 'left', valign: 'middle' });
      });
      // أعلى مؤشرات + تحتاج تحسينًا
      const colW = (W - 2 * MX - 0.25) / 2;
      const y0 = 4.3;
      card(s, MX + colW + 0.25, y0, colW, 1.95, 'أعلى المؤشرات (للمحافظة عليها)', ST.excellent.color);
      T(s, dtop.slice(0, 3).map((i) => `${i.code}  ${pct(i.value)} — ${cut(label(i), 58)}`).join('\n') || '—', { x: MX + colW + 0.45, y: y0 + 0.55, w: colW - 0.7, h: 1.35, fontSize: 11.5, paraSpaceAfter: 4 });
      card(s, MX, y0, colW, 1.95, 'مؤشرات تحتاج إلى تحسين', ST.launch.color);
      T(s, dgap.length ? dgap.slice(0, 3).map((i) => `${i.code}  ${pct(i.value)} (${ST[i.status].ar}) — ${cut(label(i), 52)}`).join('\n') : 'لا توجد مؤشرات دون حد التميز (90%) في هذا المجال.', { x: MX + 0.2, y: y0 + 0.55, w: colW - 0.7, h: 1.35, fontSize: 11.5, paraSpaceAfter: 4 });
      // تفسير تنفيذي
      const interp = !st ? '' : st === 'excellent' ? `أداء متميز: ${di.filter((i) => i.value >= TARGET).length} من ${di.length} مؤشرًا بمستوى التميز. الأولوية للمحافظة على الممارسات وتوثيقها لاستدامتها.` : st === 'progress' ? `أداء متقدم يفصله ${gapOf(d.value)} نقطة عن حد التميز؛ ${dgap.length} من ${di.length} مؤشرًا دونه، ويمكن اعتبارها مدخل التحسين.` : st === 'launch' ? `أداء في مرحلة الانطلاق؛ يحتاج المجال إلى خطة تحسين مركزة تبدأ بالمؤشرات الأدنى (${dgap.slice(0, 2).map((i) => i.code).join('، ')}).` : 'أداء في مستوى التهيئة؛ يتطلب تدخلًا عاجلًا ومراجعة شاملة لممارسات المجال.';
      T(s, [{ text: 'التفسير التنفيذي (تحليل النظام): ', options: { bold: true, color: TAGS.inferred.color } }, { text: interp, options: {} }], { x: MX, y: 6.32, w: W - 2 * MX, h: 0.65, fontSize: 12.5 });
    });

    // ── 5-ب) نتائج المعايير ──────────────────────────────────
    (function standardsChart() {
      const ss = M.stds.filter((x) => x.value != null).slice(0, 14);
      if (ss.length < 2) return;
      const s = slide('نتائج المعايير', `${ss.length} معيارًا مرتبة بحسب ورودها في التقرير؛ اللون يدل على المستوى`, ['reported', 'computed'],
        'نتائج المعايير منقولة من التقرير، وما وُسم محسوبًا فقيمته محسوبة وغير رسمية.', 'overview');
      s.addChart(pptx.charts.BAR, [{ name: 'نتيجة المعيار %', labels: ss.map((x) => cut(x.name, 34) + (x.computed ? ' (محسوب)' : '')), values: ss.map((x) => r2(x.value)) }], { x: MX, y: 1.8, w: W - 2 * MX, h: 5.0, barDir: 'bar', chartColors: ss.map((x) => ST[x.status || stOf(x.value)].color), catAxisOrientation: 'maxMin', valAxisMaxVal: 100, valAxisMinVal: 0, valAxisMajorUnit: 25, valAxisLabelFormatCode: '0"%"', showValue: true, dataLabelFormatCode: '0.##"%"', dataLabelFontSize: 11, catAxisLabelFontSize: 11, catAxisLabelFontFace: FONT, valAxisLabelFontSize: 10, showLegend: false, valGridLine: { color: 'E4EAF2', size: 0.75 }, barGapWidthPct: 40 });
    })();

    // ── 6) نقاط القوة ────────────────────────────────────────
    (function strengths() {
      const s = slide('نقاط القوة والممارسات التي ينبغي المحافظة عليها', D.counts.excellent ? `${D.counts.excellent} مؤشرًا بمستوى التميز يدعمها التقرير` : 'لا توجد مؤشرات بمستوى التميز في هذا التقرير', ['reported', 'inferred'],
        'القيم منقولة من التقرير. لا يذكر التقرير تفاصيل الممارسات الناجحة، لذلك لا يُنسب إلى المدرسة أي ممارسة بعينها.', 'strength');
      const top = D.desc.slice(0, 8);
      if (top.length) {
        table(s, ['المؤشر', 'النتيجة', 'المستوى', 'المجال'], top.map((i) => [{ text: `${i.code} — ${cut(label(i), 70)}` }, { text: pct(i.value), options: { bold: true, align: 'center', color: ST[i.status].color } }, stCell(i.status), { text: cut(i.domainName || '—', 28) }]),
          { x: MX, y: 1.85, w: 8.0, colW: [4.4, 0.9, 1.0, 1.7], rowH: 0.5, fs: 11 });
      }
      const best = D.doms.slice().sort((a, b) => b.value - a.value).slice(0, 2);
      card(s, MX + 8.25, 1.85, W - 2 * MX - 8.25, 4.9, 'لماذا تستحق المحافظة؟', ST.excellent.color);
      bullets(s, [
        best.length ? `أعلى المجالات: ${best.map((d) => `${d.name} (${pct(d.value)})`).join('، ')}.` : 'لا توجد نتائج مجالات مقروءة.',
        'المحافظة على المستوى أقل كلفة من استعادته؛ توثيق الممارسات الحالية يحميها من الاعتماد على أفراد بعينهم.',
        D.nearExc.length ? `مؤشرات قريبة من التميز (85% – أقل من 90%): ${D.nearExc.slice(0, 4).map((i) => `${i.code} (${pct(i.value)})`).join('، ')} — فرصة سريعة للارتقاء.` : 'لا توجد مؤشرات في نطاق 85% – أقل من 90%.',
        'يتطلب إثبات الاستدامة شواهد حديثة؛ يُنصح بمراجعتها قبل الدورة اللاحقة (مقترح).',
      ], { x: MX + 8.45, y: 2.45, w: W - 2 * MX - 8.65, h: 4.2, fontSize: 12 });
    })();

    // ── 7) الفجوات والأولويات ────────────────────────────────
    (function gapsSlide() {
      const g = D.gaps.slice(0, 7);
      const s = slide('فجوات التحسين وترتيب الأولويات', D.gaps.length ? `${D.gaps.length} مؤشرًا دون حد التميز (${TARGET}%) — يعرض الجدول الأدنى نتيجة` : 'جميع المؤشرات المقروءة عند حد التميز أو فوقه', ['reported', 'computed', 'suggested'],
        'الفجوة = 90 − النتيجة. حد 90% مرجع مقارنة من مفتاح التقرير وليس مستهدفًا معتمدًا للمدرسة. الأولوية توصية تحليلية وليست تصنيفًا من الهيئة.', 'gap');
      if (g.length) {
        table(s, ['المؤشر', 'النتيجة', 'المستوى', 'مرجع المقارنة', 'الفجوة', 'الأولوية المقترحة', 'سبب الاقتراح'],
          g.map((i) => [{ text: `${i.code} — ${cut(label(i), 80)}` }, { text: pct(i.value), options: { bold: true, align: 'center', color: ST[i.status].color } }, stCell(i.status), { text: TARGET + '%', options: { align: 'center' } }, { text: String(gapOf(i.value)), options: { align: 'center', bold: true } }, { text: PRIORITY[i.status], options: { align: 'center', bold: true } }, { text: i.status === 'prep' ? 'أقل من 50% (التهيئة)' : i.status === 'launch' ? 'أقل من 75% (الانطلاق)' : 'بين 75% و90% (التقدم)' }]),
          { x: MX, y: 1.85, w: W - 2 * MX, colW: [3.9, 0.85, 0.95, 1.1, 0.75, 1.5, 3.28], rowH: 0.54, fs: 11 });
      }
      T(s, 'تنبيه: ترتيب الأولوية مبني على النسبة وحدها (توصية تحليلية). أثر كل مؤشر وأهميته لا يظهران في التقرير، ويحتاجان إلى مراجعة فريق المدرسة قبل اعتماد الترتيب.', { x: MX, y: 6.55, w: W - 2 * MX, h: 0.45, fontSize: 11.5, color: TAGS.suggested.color });
    })();

    // ── 7-ب) مؤشرات الأولوية (المسافة إلى حد التميز) ─────────────
    if (D.gaps.length) (function priorityChart() {
      const g = D.gaps.slice(0, 8);
      const s = slide('مؤشرات الأولوية', `المسافة إلى حد التميز (${TARGET}) — محسوبة من نتائج المؤشرات`, ['computed', 'suggested'],
        'الترتيب تنازلي بحسب المسافة إلى 90. المستوى المقترح للأولوية يعتمد المسافة وحدها؛ الأثر والإلحاح يقدّرهما فريق المدرسة.', 'gap');
      s.addChart(pptx.charts.BAR, [{ name: 'المسافة إلى التميز', labels: g.slice().sort((a, b) => b.value - a.value).map((i) => i.code), values: g.slice().sort((a, b) => b.value - a.value).map((i) => gapOf(i.value)) }], { x: MX, y: 1.8, w: 6.3, h: 4.9, barDir: 'bar', chartColors: [ST.launch.color], catAxisOrientation: 'minMax', valAxisMinVal: 0, showValue: true, dataLabelFormatCode: '0.##', dataLabelFontSize: 12, catAxisLabelFontSize: 12, valAxisLabelFontSize: 10, showLegend: false, valGridLine: { color: 'E4EAF2', size: 0.75 }, barGapWidthPct: 45 });
      const lvl = (i) => (gapOf(i.value) >= 8 ? 'عالية' : 'منخفضة');
      table(s, ['الأولوية', 'المؤشر', 'المسافة', 'المستوى المقترح'], g.map((i, k) => [{ text: String(k + 1), options: { align: 'center' } }, { text: i.code, options: { align: 'center', bold: true } }, { text: String(gapOf(i.value)), options: { align: 'center' } }, { text: lvl(i), options: { align: 'center', bold: true, color: lvl(i) === 'عالية' ? ST.prep.color : C.mute } }]),
        { x: MX + 6.6, y: 1.85, w: W - 2 * MX - 6.6, colW: [0.9, 1.6, 1.2, 2.53], rowH: 0.45, fs: 12 });
      T(s, 'المنهجية المقترحة: ترتيب بحسب الفجوة · عالية: مسافة 8 نقاط فأكثر · منخفضة: أقل من 8 · الأثر والإلحاح يقدّرهما فريق المدرسة.', { x: MX + 6.6, y: 6.0, w: W - 2 * MX - 6.6, h: 0.7, fontSize: 11.5, color: C.mute });
    })();

    // ── 7-ج) مصفوفة الأولويات ────────────────────────────────
    (function matrix() {
      const s = slide('مصفوفة الأولويات', 'الأثر غير محدد في التقرير؛ يحتاج إلى تقدير فريق المدرسة', ['computed', 'suggested'],
        'تصنف المصفوفة الحاجة بحسب الفجوة المحسوبة؛ محور الأثر يقدّره فريق المدرسة ولا يُفترض هنا.', 'gap');
      const hw = (W - 2 * MX - 0.25) / 2;
      const cells = [
        [0, 0, 'أثر مرتفع / حاجة مرتفعة', D.gaps.length ? D.gaps.slice(0, 8).map((i) => i.code).join(' • ') : 'لا توجد مؤشرات دون حد التميز', 'تحديد الأثر: يحتاج إلى تقدير فريق المدرسة', ST.prep.color],
        [1, 0, 'أثر مرتفع / حاجة أقل', `${D.counts.excellent} مؤشرًا في مستوى التميز`, 'استدامة التميز ومراقبة القريبة من الحد', ST.excellent.color],
        [0, 1, 'أثر أقل / حاجة مرتفعة', 'يحدده الفريق إن وجد', 'يحتاج إلى تقدير فريق المدرسة', ST.launch.color],
        [1, 1, 'أثر أقل / حاجة أقل', 'لا يمكن تحديده من التقرير', 'يحتاج إلى تقدير فريق المدرسة', C.mute],
      ];
      cells.forEach((c) => { const x = MX + (1 - c[0]) * (hw + 0.25), y = 1.85 + c[1] * 2.5; card(s, x, y, hw, 2.35, c[2], c[5]); T(s, c[3], { x: x + 0.2, y: y + 0.6, w: hw - 0.45, h: 0.9, fontSize: 14, bold: true }); T(s, c[4], { x: x + 0.2, y: y + 1.55, w: hw - 0.45, h: 0.7, fontSize: 12, color: C.mute }); });
    })();

    // ── 8) التشخيص والاستنتاجات ──────────────────────────────
    (function diagnosisSlide() {
      const s = slide('التشخيص والاستنتاجات القيادية', 'ما يدعمه التقرير، وما يحتاج إلى تحقق قبل القرار', ['reported', 'computed', 'inferred'],
        'العمود الأول حقائق من التقرير؛ الثاني فرضيات تحتاج تحققًا؛ الثالث أسئلة مفتوحة.', 'plan');
      const { facts, hyp, qs } = diagnosis(M, D);
      [['حقائق يدعمها التقرير', facts, ST.excellent.color], ['فرضيات تحتاج إلى تحقق', hyp, ST.launch.color], ['أسئلة للتحقق قبل القرار', qs, ST.progress.color]].forEach((c, i) => {
        const p = rx(i, 3, 0.25);
        card(s, p.x, 1.85, p.w, 3.55, c[0], c[2]);
        bullets(s, c[1], { x: p.x + 0.2, y: 2.45, w: p.w - 0.45, h: 2.9, fontSize: 12 });
      });
      box(s, { x: MX, y: 5.6, w: W - 2 * MX, h: 1.25, fill: { color: C.navy }, line: { color: C.navy } });
      const focus = D.domAsc.length && D.domAsc[0].value < TARGET ? `أولوية التركيز: «${D.domAsc[0].name}» (${pct(D.domAsc[0].value)}). ` : '';
      const keep = D.domAsc.length ? `المحافظة على «${D.domAsc[D.domAsc.length - 1].name}» (${pct(D.domAsc[D.domAsc.length - 1].value)}). ` : '';
      T(s, [{ text: 'الاستنتاج القيادي (تحليل النظام): ', options: { bold: true, color: 'FFD54A' } }, { text: focus + keep + 'تُعتمد هذه القراءة بعد التحقق من الفرضيات والأسئلة أعلاه مع فريق المدرسة.', options: { color: C.white } }], { x: MX + 0.3, y: 5.7, w: W - 2 * MX - 0.6, h: 1.05, fontSize: 14, valign: 'middle' });
    })();

    // ── 8-ب) سلسلة التحسين ───────────────────────────────────
    (function chain() {
      const s = slide('سلسلة التحسين', 'من البيانات إلى التحسين — مسار العمل المقترح', ['suggested'],
        'مسار عمل مقترح؛ الأعداد محسوبة من التقرير، وبقية الحلقات يحددها فريق المدرسة.', 'plan');
      const steps = [['البيانات', `${D.total} مؤشرًا`], ['التحليل', 'أنماط وفجوات'], ['التشخيص', `${D.gaps.length} مؤشرًا دون التميز`], ['الأولوية', 'المسافة إلى التميز'], ['المبادرة', D.gaps.length ? `${Math.min(5, D.gaps.length)} مبادرات مقترحة` : 'لا حاجة'], ['التنفيذ', 'برامج وأنشطة'], ['مؤشر القياس', 'خط أساس ومرجع'], ['الأدلة', 'ملف أدلة'], ['المتابعة', 'نسب إنجاز'], ['التحسين', 'الدورة القادمة']];
      steps.forEach((st, i) => { const col = i % 5, row = Math.floor(i / 5), p = rx(col, 5, 0.2), y = 2.0 + row * 2.2; box(s, { x: p.x, y, w: p.w, h: 1.7 }); s.addText(String(i + 1), { x: p.x + p.w / 2 - 0.25, y: y + 0.12, w: 0.5, h: 0.5, fontFace: FONT, fontSize: 16, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0, fill: { color: C.teal }, shape: pptx.ShapeType.ellipse }); T(s, st[0], { x: p.x, y: y + 0.72, w: p.w, h: 0.4, fontSize: 15, bold: true, color: C.navy, align: 'center' }); T(s, st[1], { x: p.x + 0.1, y: y + 1.12, w: p.w - 0.2, h: 0.5, fontSize: 11.5, color: C.mute, align: 'center' }); });
    })();

    // ── مسارات/مبادرات (تُبنى فقط إن وُجدت فجوات) ───────────
    const hasGaps = D.gaps.length > 0;
    const trackMap = {};
    D.gaps.forEach((i) => { (trackMap[i.stdId] = trackMap[i.stdId] || []).push(i); });
    const trackIds = Object.keys(trackMap).sort((a, b) => { const sa = M.stdMap[a], sb = M.stdMap[b]; return ((sa && sa.value != null ? sa.value : 101) - (sb && sb.value != null ? sb.value : 101)); });
    const init = D.gaps.slice(0, 5);

    if (hasGaps) {
      // ── 9) استراتيجية التحسين ──────────────────────────────
      (function tracks() {
        const ids = trackIds.slice(0, 4);
        const s = slide('استراتيجية التحسين المقترحة', `مسارات مبنية على المعايير التي تضم مؤشرات دون حد التميز${trackIds.length > 4 ? ` (أهم 4 من ${trackIds.length})` : ''}`, ['suggested', 'computed'],
          'المسارات من تحليل النظام بتجميع المؤشرات حسب المعيار؛ المبادرات والبرامج ومؤشرات القياس من خطة كل مؤشر (نموذج خطة التحسين) وتحتاج اعتماد فريق المدرسة.', 'plan');
        ids.forEach((id, i) => {
          const sd = M.stdMap[id], gl = trackMap[id].slice().sort((a, b) => a.value - b.value), v0 = pv(gl[0]);
          const p = rx(i % 2, 2, 0.25), y = 1.85 + Math.floor(i / 2) * 2.55;
          card(s, p.x, y, p.w, 2.4, `مسار ${i + 1}: ${cut(sd ? sd.name : id, 38)}`, ST[(sd && sd.status) || gl[0].status].color);
          T(s, [
            { text: 'الفجوة: ', options: { bold: true } }, { text: `${gl.length} مؤشرات دون التميز — ${gl.slice(0, 3).map((x) => `${x.code} (${pct(x.value)})`).join('، ')}${sd && sd.value != null ? `؛ نتيجة المعيار ${pct(sd.value)}${sd.computed ? ' (محسوبة)' : ''}` : ''}`, options: { breakLine: true } },
            { text: 'المبادرات: ', options: { bold: true } }, { text: gl.slice(0, 3).map((x) => (pv(x) ? pv(x).initiative : x.code)).join('، ') + ' — خطة لكل مؤشر في الملحق (ج).', options: { breakLine: true } },
            { text: 'قياس النجاح: ', options: { bold: true } }, { text: v0 ? cut(v0.kpi, 120) : 'غير متاح', options: { breakLine: true } },
            { text: 'الفريق والمدة: ', options: { bold: true } }, { text: v0 ? `${v0.followTeam} — ${v0.period}` : 'غير متاح', options: {} },
          ], { x: p.x + 0.2, y: y + 0.58, w: p.w - 0.45, h: 1.78, fontSize: 12, paraSpaceAfter: 4 });
        });
      })();

      // ── 10) المبادرات ──────────────────────────────────────
      (function initiatives() {
        const s = slide('المبادرات والبرامج الرئيسة', 'أولى المبادرات بحسب الأدنى نتيجة — من خطط المؤشرات المعتمدة نصًا، وليست إجراءات نُفّذت أو متطلبات من الهيئة', ['suggested', 'reported'],
          'كل مبادرة هي مبادرة خطة المؤشر المرتبطة بنصه الرسمي (نموذج خطة التحسين). تُراجع وتُعدّل من فريق المدرسة قبل الاعتماد.', 'plan');
        table(s, ['المبادرة', 'المؤشر المرتبط', 'النتيجة', 'أول برنامج في الخطة', 'مؤشر القياس', 'الدليل الأول'],
          init.map((i) => { const v = pv(i); return [{ text: v ? v.initiative : '—', options: { bold: true } }, { text: cut(label(i), 60) }, { text: pct(i.value), options: { bold: true, align: 'center', color: ST[i.status].color } }, { text: v ? cut(v.programs[0], 80) : '—' }, { text: v ? cut(v.kpi, 80) : '—' }, { text: v ? cut(v.evidence[0], 55) : '—' }]; }),
          { x: MX, y: 1.85, w: W - 2 * MX, colW: [1.5, 2.6, 0.9, 3.1, 2.6, 1.63], rowH: 0.78, fs: 10.5 });
        if (D.gaps.length > init.length) T(s, `عُرضت أدنى ${init.length} مؤشرات؛ خطط بقية المؤشرات دون التميز (${D.gaps.length - init.length}) وبقية المؤشرات في الملحق (ج).`, { x: MX, y: 6.6, w: W - 2 * MX, h: 0.35, fontSize: 11, color: C.mute });
      })();
    }

    if (hasGaps) {
      // ── 10-ب) شريحة لكل مبادرة (الأدنى نتيجة) من خطط المؤشرات ─────
      init.forEach((i, k) => {
        const it = PL.byCode[i.code]; if (!it) return;
        planSlide(it, `المبادرة ${k + 1}: خطة المؤشر ${i.code}`, 'النتيجة من التقرير؛ المبادرة والبرامج والأدلة والفريق ومؤشر القياس من خطة المؤشر المرتبطة بنصه الرسمي (نموذج خطة التحسين) وتُراجع من فريق المدرسة.');
      });

      // ── 10-ج) لوحة مؤشرات القياس (خط الأساس مقابل مرجع التميز) ─
      (function kpi() {
        const g = init;
        const s = slide('لوحة مؤشرات القياس (KPI)', `خط الأساس مقابل مرجع المقارنة (حد التميز ${TARGET}%)`, ['reported', 'suggested'],
          'خط الأساس من التقرير. الرقم 90 مرجع مقارنة من مفتاح التقرير وليس مستهدفًا معتمدًا.', 'board');
        s.addChart(pptx.charts.BAR, [{ name: 'خط الأساس', labels: g.map((i) => i.code), values: g.map((i) => r2(i.value)) }, { name: 'مرجع التميز', labels: g.map((i) => i.code), values: g.map(() => TARGET) }], { x: MX, y: 1.8, w: 7.2, h: 4.9, barDir: 'col', chartColors: [ST.launch.color, ST.excellent.color], valAxisMaxVal: 100, valAxisMinVal: 0, valAxisMajorUnit: 25, showValue: true, dataLabelFormatCode: '0.##', dataLabelFontSize: 11, showLegend: true, legendPos: 'b', legendFontFace: FONT, legendFontSize: 11, catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, valGridLine: { color: 'E4EAF2', size: 0.75 } });
        table(s, ['المؤشر', 'الأساس', 'المرجع'], g.map((i) => [{ text: i.code, options: { align: 'center', bold: true } }, { text: pct(i.value), options: { align: 'center', bold: true, color: ST[i.status || stOf(i.value)].color } }, { text: TARGET + '% فأكثر', options: { align: 'center' } }]), { x: MX + 7.5, y: 1.85, w: W - 2 * MX - 7.5, colW: [1.5, 1.5, 2.33], rowH: 0.5, fs: 12 });
      })();

      // ── 10-د) خارطة طريق التنفيذ (من فترات الخطط) ─────────────
      (function timeline() {
        const s = slide('خارطة طريق التنفيذ', 'الفترات الزمنية كما وردت في خطط المؤشرات؛ لا تتضمن الخطط تواريخ بدء وانتهاء فتحدّدها المدرسة', ['suggested', 'computed'],
          'الفترات من خطة كل مؤشر. التواريخ التفصيلية غير متوفرة في المصدر فتُترك للتحديد ولا تُختلق.', 'board');
        const per = PL.agg.periods.slice(0, 4);
        per.forEach((pr, k) => { const p = rx(k, Math.max(per.length, 1), 0.2); box(s, { x: p.x, y: 1.9, w: p.w, h: 1.5, fill: { color: C.soft } }); rect(s, { x: p.x, y: 1.9, w: p.w, h: 0.07, fill: { color: C.teal } }); T(s, String(pr.n), { x: p.x, y: 2.0, w: p.w, h: 0.6, fontSize: 30, bold: true, color: C.navy, align: 'center', valign: 'middle' }); T(s, 'خطة مؤشر', { x: p.x, y: 2.55, w: p.w, h: 0.28, fontSize: 11, color: C.mute, align: 'center' }); T(s, pr.name, { x: p.x + 0.1, y: 2.85, w: p.w - 0.2, h: 0.5, fontSize: 11.5, bold: true, color: C.navy, align: 'center', valign: 'middle' }); });
        table(s, ['المبادرة', 'المؤشر', 'الفترة (من الخطة)', 'الفريق المتابع', 'البداية والنهاية'], init.map((i) => { const v = pv(i); return [{ text: v ? v.initiative : '—', options: { bold: true } }, { text: i.code, options: { align: 'center', bold: true } }, { text: v ? v.period : '—' }, { text: v ? v.followTeam : '—' }, { text: 'تحددها المدرسة', options: { align: 'center', color: C.mute } }]; }), { x: MX, y: 3.7, w: W - 2 * MX, colW: [2.4, 1.1, 4.0, 2.7, 2.13], rowH: 0.55, fs: 11 });
      })();
    }

    // ── 10-هـ) المسؤوليات ومؤشرات النجاح (من الخطط) ─────────────
    (function responsibilities() {
      const s = slide('المسؤوليات ومؤشرات النجاح', 'الجهات المكلفة بتنفيذ خطط المؤشرات، ومؤشرات النجاح لأعلى المؤشرات أولوية', ['computed', 'suggested'],
        'عدد الخطط لكل جهة محسوب من خطط المؤشرات؛ مؤشرات النجاح من خطة كل مؤشر وتحتاج اعتماد المدرسة.', 'board');
      const tm = PL.agg.teams.slice(0, 8), mx = Math.max.apply(null, tm.map((t) => t.n).concat([1]));
      card(s, MX + 6.35, 1.85, W - 2 * MX - 6.35, 5.0, 'الجهات المكلفة (عدد الخطط)', C.teal);
      tm.forEach((t, k) => { const y = 2.5 + k * 0.5, bw = 2.2 * t.n / mx; T(s, t.name, { x: MX + 6.35 + 2.35, y, w: W - 2 * MX - 6.35 - 2.55, h: 0.4, fontSize: 11.5, valign: 'middle' }); rect(s, { x: MX + 6.35 + 0.35 + (2.2 - bw), y: y + 0.07, w: Math.max(bw, 0.08), h: 0.26, fill: { color: C.teal } }); T(s, String(t.n), { x: MX + 6.35 + 0.05, y, w: 0.3, h: 0.4, fontSize: 11, bold: true, color: C.navy, align: 'left', valign: 'middle' }); });
      const lead = PL.priority.slice(0, 4);
      card(s, MX, 1.85, 6.1, 5.0, 'مؤشرات النجاح (أولى الخطط)', ST.progress.color);
      lead.forEach((i, k) => { const y = 2.45 + k * 1.08; T(s, `${i.code} — ${i.view.initiative}`, { x: MX + 0.2, y, w: 5.6, h: 0.3, fontSize: 12, bold: true, color: C.navy }); T(s, cut(i.view.kpi, 150), { x: MX + 0.2, y: y + 0.32, w: 5.6, h: 0.68, fontSize: 10.5, color: C.ink }); });
    })();

    // ── 11) خطة الأدلة والشواهد ──────────────────────────────
    (function evidence() {
      const s = slide('خطة الأدلة والشواهد', 'فرّق بين ما هو موجود فعلًا في البرنامج وما يُقترح جمعه مستقبلًا', ['computed', 'suggested'],
        'أعداد الشواهد من بيانات البرنامج الحالية. غياب شواهد في البرنامج لا يعني غيابها لدى المدرسة، ووجودها لا يثبت جودة الأداء.', 'evidence');
      const withEv = D.gaps.filter((i) => i.ev && i.matched).slice(0, 6);
      const hw = (W - 2 * MX - 0.25) / 2;
      card(s, MX + hw + 0.25, 1.85, hw, 4.9, 'الموجود فعلًا في البرنامج', ST.progress.color);
      if (withEv.length) {
        table(s, ['المؤشر', 'النتيجة', 'الشواهد في البرنامج'], withEv.map((i) => [{ text: i.code, options: { bold: true, align: 'center' } }, { text: pct(i.value), options: { align: 'center', color: ST[i.status].color, bold: true } }, { text: `${i.ev.count} ملفًا — ${i.ev.complete ? 'مكتملة' : 'غير مكتملة'}`, options: { align: 'center' } }]),
          { x: MX + hw + 0.45, y: 2.55, w: hw - 0.5, colW: [1.2, 1.1, hw - 0.5 - 2.3], rowH: 0.46, fs: 12 });
      } else T(s, D.gaps.length ? 'لا تتوفر بيانات شواهد مرتبطة بمؤشرات الفجوات (تعذّر المطابقة مع بنية البرنامج أو تحميل الشواهد).' : 'لا توجد مؤشرات دون التميز لعرض شواهدها.', { x: MX + hw + 0.45, y: 2.6, w: hw - 0.5, h: 1.5, fontSize: 12, color: C.mute });
      T(s, 'اكتمال الشواهد لا يعني جودة الأداء، وقلتها لا تعني بالضرورة ضعفه.', { x: MX + hw + 0.45, y: 6.15, w: hw - 0.5, h: 0.5, fontSize: 11, color: TAGS.inferred.color, bold: true });
      card(s, MX, 1.85, hw, 4.9, 'مقترح للجمع مستقبلًا (غير مرفق بعد)', ST.launch.color);
      bullets(s, ['خطط التحسين المعتمدة وجداولها الزمنية لكل مبادرة.', 'محاضر اجتماعات المتابعة وقرارات الفريق.', 'نماذج رصد الأداء قبل التدخل وبعده (خط الأساس والقياس).', 'عينات أعمال المتعلمين أو ملاحظات صفية موثّقة ذات صلة بالمؤشر.', 'تقارير تحليل النتائج وما اتُّخذ بشأنها من قرارات.', 'سجل للتحديثات يربط كل شاهد بالمؤشر الذي يدعمه.'], { x: MX + 0.2, y: 2.55, w: hw - 0.45, h: 4.1, fontSize: 14, paraSpaceAfter: 12 });
    })();

    // ── 12) لوحة متابعة خطة التحسين ─────────────────────────
    if (hasGaps) {
      (function board() {
        const s = slide('لوحة متابعة خطة التحسين', 'خط الأساس من التقرير؛ المسؤول والفترة من خطة المؤشر؛ الحالة والإنجاز يحددها فريق المدرسة', ['reported', 'suggested'],
          'الحالة والإنجاز لا تتوفر في المصدر فتُترك للتحديد؛ المسؤول عن المتابعة والفترة من خطة المؤشر.', 'board');
        const trackOf = (i) => { const sd = M.stdMap[i.stdId]; return cut(sd ? sd.name : i.stdId, 26); };
        table(s, ['المسار', 'المبادرة', 'المؤشر', 'خط الأساس', 'مرجع المقارنة', 'المسؤول عن المتابعة', 'الفترة', 'الحالة', 'الإنجاز'],
          D.gaps.slice(0, 8).map((i) => { const v = pv(i); return [{ text: trackOf(i) }, { text: v ? v.initiative : `مؤشر ${i.code}` }, { text: i.code, options: { align: 'center', bold: true } }, { text: pct(i.value), options: { align: 'center', bold: true, color: ST[i.status].color } }, { text: TARGET + '%', options: { align: 'center' } }, { text: v ? v.followTeam : 'يحدده الفريق', options: { align: 'center', color: v ? C.ink : C.mute } }, { text: v ? cut(v.period, 24) : 'تُحدد', options: { align: 'center', color: v ? C.ink : C.mute } }, { text: 'لم تُحدد', options: { align: 'center', color: C.mute } }, { text: '—', options: { align: 'center', color: C.mute } }]; }),
          { x: MX, y: 1.85, w: W - 2 * MX, colW: [2.0, 1.9, 0.9, 1.0, 1.1, 1.6, 1.6, 1.0, 1.23], rowH: 0.48, fs: 10.5 });
        T(s, 'مرجع المقارنة (90%) هو حد التميز في مفتاح التقرير، وليس مستهدفًا معتمدًا؛ يُحدَّد المستهدف النهائي من فريق المدرسة.', { x: MX, y: 6.4, w: W - 2 * MX, h: 0.5, fontSize: 12, color: C.mute });
      })();
    }

    // ── 12-ب) قائمة المراقبة ─────────────────────────────────
    (function watch() {
      const WL = 92; // عتبة مقترحة
      const w = D.inds.filter((i) => i.value >= TARGET && i.value < WL).sort((a, b) => a.value - b.value);
      const s = slide('قائمة المراقبة', `مؤشرات في مستوى التميز دون ${WL}% (عتبة مقترحة من النظام)`, ['computed', 'suggested'],
        'العتبة 92% مقترحة من النظام لرصد المؤشرات القريبة من حد التميز، وليست من التقرير.', 'evidence');
      if (!w.length) { T(s, `لا توجد مؤشرات في مستوى التميز دون ${WL}%.`, { x: MX, y: 2.2, w: W - 2 * MX, h: 0.6, fontSize: 18, color: C.mute }); return; }
      table(s, ['المؤشر', 'النص', 'النتيجة'], w.slice(0, 9).map((i) => [{ text: i.code, options: { bold: true, align: 'center' } }, { text: cut(label(i), 110) }, { text: pct(i.value), options: { align: 'center', bold: true, color: ST.excellent.color } }]), { x: MX, y: 1.85, w: W - 2 * MX, colW: [1.4, 9.0, 1.43], rowH: 0.52, fs: 12 });
      if (w.length > 9) T(s, `عُرض أدنى 9 من ${w.length} مؤشرًا.`, { x: MX, y: 6.6, w: W - 2 * MX, h: 0.3, fontSize: 11, color: C.mute });
    })();

    // ── 13) التوصيات والخاتمة ────────────────────────────────
    (function recs() {
      const s = slide('التوصيات التنفيذية والخاتمة', 'مرتبة بحسب الأولوية — توصيات تحليلية وليست متطلبات من الهيئة', ['inferred', 'suggested'],
        'التوصيات عامة ومبنية على أنماط النتائج. التحسن المستقبلي هدف يحتاج تنفيذًا وقياسًا ولا يُفترض تحققه.', 'close');
      const items = [];
      if (D.gaps.length) items.push(['ابدأ بالأدنى نتيجة', `ابدأ بمعالجة ${D.gaps.slice(0, 3).map((i) => i.code).join('، ')}${D.gaps.length > 3 ? ' ثم بقية المؤشرات دون التميز' : ''}، بعد مراجعة أثر كل منها مع فريق المدرسة.`]);
      if (trackIds.length) { const sd = M.stdMap[trackIds[0]]; items.push(['اعتمد مسارات تحسين', `اجمع المؤشرات المتقاربة في مسارات، وأولها «${sd ? sd.name : trackIds[0]}».`]); }
      items.push(['حافظ على القوة', D.counts.excellent ? `وثّق ممارسات المؤشرات المتميزة (${D.counts.excellent}) لاستدامتها.` : 'لا توجد مؤشرات متميزة بعد؛ اجعل بلوغ التميز هدفًا للمؤشرات الأقرب.']);
      items.push(['قِس الأثر', 'حدّد خط الأساس والمسؤول والمدة لكل مبادرة، وتابع التقدم دوريًا.']);
      items.push(['حدّث الأدلة وأعد التقييم', 'استكمل الشواهد المرتبطة بالمؤشرات المستهدفة، وأعد التقييم في الدورة اللاحقة لقياس التغير فعليًا.']);
      items.slice(0, 5).forEach((it, i) => {
        const y = 1.85 + i * 0.9;
        box(s, { x: MX, y, w: W - 2 * MX, h: 0.78, fill: { color: i % 2 ? '17497A' : '1D5388' }, line: { color: '5E86AE', width: 0.75 }, shadow: undefined });
        s.addText(String(i + 1), { x: W - MX - 0.7, y: y + 0.12, w: 0.54, h: 0.54, fontFace: FONT, fontSize: 18, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0, fill: { color: C.teal }, shape: pptx.ShapeType.ellipse });
        T(s, it[0], { x: W - MX - 3.2, y: y + 0.08, w: 2.4, h: 0.62, fontSize: 15, bold: true, color: 'FFD54A', valign: 'middle' });
        T(s, it[1], { x: MX + 0.2, y: y + 0.08, w: W - 2 * MX - 3.9, h: 0.62, fontSize: 12.5, color: C.white, valign: 'middle' });
      });
      T(s, 'هذا العرض مبني على تقرير الهيئة المرفوع وحده. التحسن المنشود هدف يحتاج تنفيذًا وقياسًا.', { x: MX, y: 6.5, w: W - 2 * MX, h: 0.4, fontSize: 12, color: 'C9D6E5', align: 'center' });
    })();

    // ── سلامة البيانات وحدود التحليل ─────────────────────────
    (function limits() {
      const s = slide('سلامة البيانات وحدود التحليل', 'ما يستند إليه العرض وما لا يستطيع قوله', ['inferred'],
        'يوضح حدود القراءة الآلية للتقرير.', 'appendix');
      const items = [
        ['لم يُختلق', 'أي درجة أو تاريخ أو دليل؛ وما غاب عن التقرير يُكتب صراحة أنه غير متوفر.'],
        ['الأوزان', 'لا يوضح التقرير أوزان المؤشرات؛ لذلك لا يُعرض المتوسط البسيط كنتيجة رسمية.'],
        ['مراجعة القراءة', `قيم تحتاج مراجعة: ${M.reviewItems.length} · مؤشرات لم تُطابق بنية البرنامج: ${M.unmatched.length}${M.absent.length ? ` · مؤشرات غير مشمولة في التقرير: ${M.absent.length}` : ''}.`],
        ['ليس تصنيفًا', 'نتائج هذا العرض أساس لبناء خطط التحسين وليست تصنيفًا معتمدًا للمدرسة.'],
      ];
      items.forEach((it, k) => { const p = rx(k % 2, 2, 0.25), y = 1.9 + Math.floor(k / 2) * 2.4; card(s, p.x, y, p.w, 2.2, it[0], k === 2 ? ST.launch.color : C.teal); T(s, it[1], { x: p.x + 0.2, y: y + 0.65, w: p.w - 0.45, h: 1.45, fontSize: 14 }); });
    })();

    // ── ملحق أ: المنهجية ومصادر البيانات ─────────────────────
    (function methodology() {
      const s = slide('ملحق (أ): منهجية العرض ومصادر البيانات', 'كيف نقرأ أنواع المعلومات الواردة في هذا العرض (مصدر كل معلومة مذكور داخل نص الشريحة)', ['reported', 'computed', 'inferred', 'suggested'],
        'يوضح الوسوم المستخدمة وحالة جودة قراءة البيانات.', 'appendix');
      const defs = [['reported', 'نتائج وأرقام وأسماء نُقلت من تقرير الهيئة كما وردت.'], ['computed', 'أعداد ونسب وفوارق حسبها النظام من قيم التقرير (مثل عدد المؤشرات في كل مستوى، والفجوة عن 90%).'], ['inferred', 'تفسيرات وقراءات مستنتجة من النتائج؛ ليست نصًا صادرًا عن الهيئة.'], ['suggested', 'أولويات ومبادرات وأدلة مقترحة تحتاج مراجعة فريق المدرسة؛ ليست إجراءات منفَّذة ولا متطلبات.']];
      defs.forEach((d, i) => {
        const y = 1.85 + i * 0.75, t = TAGS[d[0]];
        T(s, t.ar, { x: W - MX - 1.9, y, w: 1.9, h: 0.5, fontSize: 13, bold: true, color: t.color, align: 'center', valign: 'middle', fill: { color: t.fill }, shape: pptx.ShapeType.roundRect, rectRadius: 0.1 });
        T(s, d[1], { x: MX + 4.7, y, w: W - 2 * MX - 2.1 - 4.7 + 0.0, h: 0.55, fontSize: 12.5, valign: 'middle' });
      });
      const notes = [
        `مستويات الأداء من مفتاح التقرير: التميز 90% فأكثر · التقدم من 75 إلى أقل من 90 · الانطلاق من 50 إلى أقل من 75 · التهيئة أقل من 50.`,
        'لا تتوفر في التقرير أوزان المؤشرات؛ لذلك لا تُعرض متوسطات حسابية كنتائج رسمية. أي قيمة محسوبة موسومة صراحة.',
        `قراءة التقرير آلية؛ قيم تحتاج مراجعة: ${M.reviewItems.length}${M.reviewItems.length ? ' (راجعها في صفحة التحليل قبل الاعتماد)' : ''}. مؤشرات لم تُطابق بنية البرنامج: ${M.unmatched.length}.`,
      ];
      if (M.absent.length) notes.push(`مؤشرات في البرنامج غير مشمولة في التقرير (${M.absent.length}): ${M.absent.slice(0, 8).map((x) => x.code).join('، ')}${M.absent.length > 8 ? '…' : ''}.`);
      bullets(s, notes, { x: MX, y: 5.0, w: W - 2 * MX, h: 1.95, fontSize: 12 });
    })();

    // ── ملحق (ب): جدول المؤشرات ──────────────────────────────
    (function appendix() {
      const all = M.inds.filter((i) => i.code).slice().sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      const per = 9, pages = Math.max(1, Math.ceil(all.length / per));
      for (let p = 0; p < pages; p++) {
        const part = all.slice(p * per, (p + 1) * per);
        const s = slide(`ملحق (ب): نتائج المؤشرات (${p + 1}/${pages})`, p === 0 ? 'كل مؤشرات التقرير مرتبة بالرقم — نتائج منقولة من التقرير' : '', ['reported'], undefined, 'appendix');
        table(s, ['المؤشر', 'نص المؤشر', 'المجال', 'النتيجة', 'المستوى'],
          part.map((i) => [{ text: i.code, options: { bold: true, align: 'center' } }, { text: label(i) + (i.review && !i.corrected ? '  (قيمة تحتاج مراجعة)' : '') }, { text: cut(i.domainName || '—', 26), options: { fontSize: 10 } }, { text: pct(i.value), options: { bold: true, align: 'center', color: i.status ? ST[i.status].color : C.mute } }, stCell(i.status)]),
          { x: MX, y: p === 0 ? 1.8 : 1.35, w: W - 2 * MX, colW: [1.1, 6.6, 2.0, 1.2, 1.43], rowH: 0.5, fs: 10.5 });
      }
    })();

    // ── ملحق (ج): خطة كل مؤشر منطبق — شريحة لكل مؤشر (مرتبة بالمجال فالمعيار فالرقم) ──────────
    (function planAppendix() {
      if (!PL.supported) { const s = slide('ملحق (ج): خطط المؤشرات', 'غير متاحة لنوع المدرسة الحالي', ['inferred'], undefined, 'appendix'); T(s, PL.notes[0] || '', { x: MX, y: 2.0, w: W - 2 * MX, h: 1.5, fontSize: 16 }); return; }
      const V = PL.verify;
      const s = slide('ملحق (ج): خطط تحسين جميع المؤشرات', `خطة مستقلة لكل مؤشر منطبق (${V.listed} مؤشرًا) مرتبطة بنصه الرسمي — شريحة لكل مؤشر`, ['computed', 'suggested'],
        'الخطط من نموذج خطة التحسين مربوطة بالنص الرسمي للمؤشر لا برقمه؛ نوع الخطة يتبع مستوى الأداء بعتبات التقرير.', 'appendix');
      ['remedial', 'develop', 'sustain', 'unknown'].filter((m) => V.counts[m] || m !== 'unknown').forEach((m, k) => {
        const p = rx(k, 4, 0.2), mi = IP.MODES[m];
        box(s, { x: p.x, y: 1.95, w: p.w, h: 1.6, fill: { color: mi.tint }, line: { color: mi.color, width: 1.25 } });
        T(s, String(V.counts[m]), { x: p.x, y: 2.05, w: p.w, h: 0.7, fontSize: 36, bold: true, color: mi.color, align: 'center', valign: 'middle' });
        T(s, mi.ar, { x: p.x + 0.1, y: 2.8, w: p.w - 0.2, h: 0.65, fontSize: 13, bold: true, color: C.navy, align: 'center', valign: 'middle' });
      });
      bullets(s, [`الخطط العلاجية: لمؤشرات دون 75% — تبدأ بالتشخيص وتُتابع بكثافة.`, `خطط التطوير: لمؤشرات من 75 إلى أقل من 90 — تعالج ما حال دون التميز.`, `خطط الاستدامة: لمؤشرات 90% فأكثر — تحافظ على المستوى وتوثّق الممارسات.`, V.withoutResult ? `${V.withoutResult} مؤشرات بلا نتيجة في تقرير الهيئة: تُعرض خططها دون نوع محدد.` : `كل مؤشر منطبق لديه نتيجة في التقرير.`], { x: MX, y: 3.85, w: W - 2 * MX, h: 2.6, fontSize: 14 });
      PL.items.forEach((it, k) => planSlide(it, `${k + 1}/${PL.items.length} — خطة المؤشر ${it.code}`, `الملحق (ج): خطة المؤشر ${it.code} — ${it.domainName}${it.stdName ? ' › ' + it.stdName : ''}.`));
    })();

    return pptx;
  }

  return { make, _derive: derive, _diagnosis: diagnosis, TARGET };
});

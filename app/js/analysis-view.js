/* ════════════════════════════════════════════════════════════
   «📈 التحليل وخطة التحسين» (كان «التحليل والتقييم») — واجهة القسم
   ────────────────────────────────────────────────────────────
   قسم مستقل عن «لوحة المتابعة الشاملة». يرفع تقرير التقويم المدرسي
   الصادر عن الهيئة، يحلله محليًا (report-analyzer.js فوق pdf.js الموجود
   عبر PDFEngine)، يحفظه عبر /api/evaluation، ثم يربط نتائجه بمؤشرات
   البرنامج بالرقم (المجال → المعيار → المؤشر → الشواهد).
   لا قيم ثابتة: كل رقم يأتي من التقرير المرفوع.
   ════════════════════════════════════════════════════════════ */
const AnalysisView = (function () {
  'use strict';

  const API = '';
  const MAX_BYTES = 60 * 1024 * 1024;
  const ST = {
    excellent: { ar: 'التميز', color: '#079455' },
    progress:  { ar: 'التقدم', color: '#1570EF' },
    launch:    { ar: 'الانطلاق', color: '#DC6803' },
    prep:      { ar: 'التهيئة', color: '#D92D20' },
  };
  const ORDER = ['excellent', 'progress', 'launch', 'prep'];
  const PRIORITY = { prep: 'عاجلة', launch: 'عالية', progress: 'متوسطة', excellent: 'استدامة' };
  const PRIO_RANK = { prep: 0, launch: 1, progress: 2, excellent: 3 };
  const TYPE_LABEL = { gov: 'حكومية', private: 'أهلية / عالمية', ec: 'الطفولة المبكرة - رياض الأطفال', se: 'تربية خاصة' };
  const REVIEW_ISSUES = ['VALUE_UNREADABLE', 'VALUE_LOW_CONFIDENCE', 'BAND_MISMATCH', 'STANDARD_INCONSISTENT'];
  const CODE_BAD = ['CODE_UNREADABLE', 'CODE_DUPLICATE', 'CODE_OUT_OF_ORDER'];

  let S = { phase: 'init', resp: null, model: null, progress: null, school: null, error: null,
            f: { q: '', domain: '', status: '', evidence: '', sort: 'value', dir: 'asc' }, open: {}, busy: false,
            plans: null, targets: null, pf: { q: '', domain: '', std: '', mode: '' } };

  const $ = (id) => document.getElementById(id);
  const root = () => $('analysis-view');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => (v == null ? '—' : (Math.round(v * 100) / 100) + '%');
  const sKey = (v) => (v == null ? 'none' : v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep');
  const chip = (st) => st ? `<span class="an-chip an-s-${st}"><i></i>${ST[st].ar}</span>` : `<span class="an-chip an-s-none"><i></i>غير متاح</span>`;
  const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t); };

  // ── API ──────────────────────────────────────────────────
  async function jget(url) { const r = await fetch(API + url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
  async function loadAll() {
    const [resp, school, progress, targets] = await Promise.all([
      jget('/api/evaluation'),
      jget('/api/school').catch(() => null),
      jget('/api/progress').catch(() => null),
      jget('/api/targets').catch(() => null),
    ]);
    S.resp = resp; S.school = school; S.progress = progress; S.targets = targets;
    S.model = resp.exists ? buildModel(resp, progress) : null;
    // مصدر واحد لخطط المؤشرات: الواجهة والتقرير والعرض القيادي تبني من ImprovementPlans.build(النموذج نفسه)
    S.plans = S.model && typeof ImprovementPlans !== 'undefined' ? ImprovementPlans.build(S.model, { targets: S.targets }) : null;
  }

  // ── Model ────────────────────────────────────────────────
  function structure(opt) {
    let domains = typeof activeDomains === 'function' ? activeDomains() : [];
    // نصوص المؤشرات الرسمية حسب المرحلة (تحليل فقط؛ لا يمس هيكل الشواهد). بدون opt: الهيكل الكامل دون ترشيح مرحلة (يُستعمل عند قراءة التقرير).
    if (opt && opt.schoolType && typeof ImprovementPlans !== 'undefined' && ImprovementPlans.applyStage) domains = ImprovementPlans.applyStage(domains, opt.schoolType, opt.family);
    const map = {};
    domains.forEach((d) => d.standards.forEach((s) => s.indicators.forEach((i) => { map[i.code] = { d, s, i }; })));
    return { domains, map };
  }
  const meanOf = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

  /** مرحلة التقرير المرفوع: من رموزه (3-1-1-3..6 ⇒ ابتدائي/متوسط) أو من ختم المرحلة وقت التحليل. تعارضها مع المرحلة الحالية يوقف نسب نتائج 3-1-1 إلى المؤشرات. */
  function detectReportStage(resp, a, stage) {
    const codes = new Set((a.indicators || []).map((r) => r.code).filter(Boolean));
    const pmOnly = ['3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6'].some((c) => codes.has(c));
    const stamped = resp.schoolStageAtAnalysis || null;
    let family = null, source = 'none';
    // التقرير الخارجي: رقم المؤشر لا يدل على المرحلة (3-1-1-3 فيه «العلوم» لكل المراحل)؛ المرحلة تُقرأ من بطاقة المدرسة داخل التقرير نفسه
    const extStage = a.reportType === 'external' && a.external && a.external.school ? String(a.external.school.stage || '') : '';
    if (a.reportType === 'external') {
      if (/ثانوي/.test(extStage)) { family = 'sec'; source = 'report'; }
      else if (/ابتدائ|متوسط/.test(extStage)) { family = 'pm'; source = 'report'; }
      else if (stamped && typeof ImprovementPlans !== 'undefined') { family = ImprovementPlans.stageInfo(stamped).family; source = 'stamp'; }
    }
    else if (pmOnly) { family = 'pm'; source = 'codes'; }
    else if (stamped && typeof ImprovementPlans !== 'undefined') { family = ImprovementPlans.stageInfo(stamped).family; source = 'stamp'; }
    const mismatch = !!(family && stage && stage.known && stage.inScope && family !== stage.family);
    const nm = (f) => (f === 'sec' ? 'الثانوية' : 'الابتدائية/المتوسطة');
    return { family, source, mismatch, stampedStage: stamped,
      message: mismatch ? `التقرير المرفوع يخص المرحلة ${nm(family)} بينما مرحلة المدرسة الحالية «${stage.label}». مؤشرات المجال 3-1-1 تختلف نصًّا وخطةً بين المرحلتين، لذلك لم تُنسب نتائجه إلى الخطط. ارفع تقرير الهيئة الخاص بالمرحلة الحالية ثم أعد التحليل.` : '' };
  }

  function buildModel(resp, progress) {
    const a = resp.analysis, corr = resp.corrections || {};
    const stage = typeof ImprovementPlans !== 'undefined' ? ImprovementPlans.stageInfo(resp.currentSchoolStage != null ? resp.currentSchoolStage : (S.school && S.school.stage), resp.currentSchoolType) : { family: 'pm', known: false, inScope: true, label: '' };
    const { domains, map } = structure({ schoolType: resp.currentSchoolType, family: stage.family });
    // الطفولة المبكرة/التربية الخاصة: قوائمهما مستقلة (3-1-1-3/4 موجودان في الطفولة المبكرة) فلا تُقارَن مرحلة التقرير بالابتدائي/المتوسط/الثانوي
    const reportStage = resp.currentSchoolType === 'ec' || resp.currentSchoolType === 'se' ? { family: null, source: 'none', mismatch: false, stampedStage: null, message: '' } : detectReportStage(resp, a, stage);
    const cI = corr.indicators || {}, cS = corr.standards || {}, cD = corr.domains || {};
    const schoolType = resp.currentSchoolType;
    const pInd = (progress && progress.indicators) || null;
    // التقرير الخارجي: الرقم والنص كما في التقرير هما المرجع (نسخة 2025 أعادت ترقيم/صياغة مؤشرات)، ويُربط بمؤشر البرنامج بالنص لا بالرقم
    const isExt = a.reportType === 'external';
    const ext = isExt && typeof ReportTextAnalyzer !== 'undefined' && ReportTextAnalyzer.matchProgram
      ? ReportTextAnalyzer.matchProgram(a.indicators, Object.keys(map).map((c) => ({ code: c, txt: map[c].i.txt, priv: !!map[c].i.priv }))) : null;
    const nameOfDom = {}, nameOfStd = {};
    domains.forEach((d) => { nameOfDom[d.id] = d.shortTitle || d.title; d.standards.forEach((s) => { nameOfStd[s.id] = s.name; }); });

    const inds = a.indicators.map((r, idx) => {
      const corrected = r.code && cI[r.code] != null;
      const value = corrected ? cI[r.code] : r.value;
      const status = value == null ? null : corrected ? sKey(value) : (r.colorStatus || sKey(value));
      const link = isExt && r.code && ext ? ext.byReport[r.code] || null : null;
      const progCode = isExt ? (link ? link.progCode : null) : r.code;   // مؤشر البرنامج المقابل (الذاتي: الرقم نفسه)
      const loc = progCode ? map[progCode] : null;
      const badCode = (r.issues || []).some((x) => CODE_BAD.includes(x)) || (!isExt && (r.issues || []).includes('CODE_NOT_IN_STRUCTURE'));
      const review = !corrected && (r.issues || []).some((x) => REVIEW_ISSUES.includes(x));
      const p = pInd && progCode ? pInd[progCode] : null;
      return {
        idx, code: r.code, value, status, corrected, review, page: r.page + 1, recCrop: r.recCrop, cellCrop: r.cellCrop,
        matched: isExt ? (!!r.code && !badCode) : (!!loc && !badCode), badCode, text: isExt ? (r.title || '') : (loc ? loc.i.txt : ''), priv: !!(loc && loc.i.priv),
        progCode, reportCode: r.code, progLink: link,
        domainId: r.code ? r.code.split('-')[0] : '', stdId: r.code ? r.code.split('-').slice(0, 2).join('-') : '',
        domainName: isExt ? (nameOfDom[r.code ? r.code.split('-')[0] : ''] || '') : (loc ? (loc.d.shortTitle || loc.d.title) : ''), stdName: isExt ? (nameOfStd[r.code ? r.code.split('-').slice(0, 2).join('-') : ''] || '') : (loc ? loc.s.name : ''),
        ev: p ? { count: p.totalFiles, complete: !!p.completed, percent: p.percent } : null,
        raw: r,
      };
    });
    const usable = inds.filter((i) => i.value != null);

    const stdName = {}, domName = {}, domColor = {};
    domains.forEach((d) => { domName[d.id] = d.shortTitle || d.title; domColor[d.id] = d.hex; d.standards.forEach((s) => { stdName[s.id] = s.name; }); });

    const stds = {};
    a.standards.forEach((s) => {
      const corrected = cS[s.id] != null;
      let value = corrected ? cS[s.id] : s.value, computed = false;
      if (value == null) { value = meanOf(usable.filter((i) => i.stdId === s.id).map((i) => i.value)); computed = value != null; }
      const status = value == null ? null : (corrected || computed || !s.colorStatus) ? sKey(value) : s.colorStatus;
      stds[s.id] = { id: s.id, domainId: s.domainId || s.id.split('-')[0], name: stdName[s.id] || s.id, value, status, computed, corrected,
                     review: !corrected && (s.issues || []).some((x) => REVIEW_ISSUES.includes(x)), raw: s };
    });
    // standards present in indicators but absent from the standards page
    inds.forEach((i) => {
      if (i.stdId && !stds[i.stdId]) {
        const v = meanOf(usable.filter((x) => x.stdId === i.stdId).map((x) => x.value));
        stds[i.stdId] = { id: i.stdId, domainId: i.domainId, name: stdName[i.stdId] || i.stdId, value: v, status: sKey(v), computed: true, corrected: false, review: false, raw: null };
      }
    });
    const doms = {};
    a.domains.forEach((d) => {
      const corrected = cD[d.id] != null;
      let value = corrected ? cD[d.id] : d.value, computed = false;
      if (value == null) { value = meanOf(Object.values(stds).filter((s) => s.domainId === d.id && s.value != null).map((s) => s.value)); computed = value != null; }
      const status = value == null ? null : (corrected || computed || !d.colorStatus) ? sKey(value) : d.colorStatus;
      doms[d.id] = { id: d.id, name: domName[d.id] || ('المجال ' + d.id), color: domColor[d.id] || '#1a6fad', value, status, computed, corrected,
                     review: !corrected && (d.issues || []).some((x) => REVIEW_ISSUES.includes(x)), raw: d };
    });
    const o = a.overall || {};
    const ovCorrected = corr.overall != null;
    const ovValue = ovCorrected ? corr.overall : o.value;
    const overall = { value: ovValue, status: ovValue == null ? null : (ovCorrected || !o.colorStatus) ? sKey(ovValue) : o.colorStatus, corrected: ovCorrected,
                      review: !ovCorrected && (o.issues || []).some((x) => REVIEW_ISSUES.includes(x)), raw: o };

    const domList = Object.values(doms).sort((x, y) => Number(x.id) - Number(y.id));
    const stdList = Object.values(stds).sort((x, y) => x.id.localeCompare(y.id, undefined, { numeric: true }));
    const matched = inds.filter((i) => i.matched);
    const unmatched = inds.filter((i) => !i.matched);
    // الذاتي: مؤشرات البرنامج غير الموجودة بالرقم في التقرير. الخارجي: التي لا يقابلها مؤشر في التقرير بالنص
    const reportCodes = isExt ? new Set(Object.keys(ext ? ext.byReport : {}).map((k) => ext.byReport[k].progCode)) : new Set(inds.filter((i) => i.code).map((i) => i.code));
    const absent = [];
    domains.forEach((d) => d.standards.forEach((s) => s.indicators.forEach((i) => {
      if (reportCodes.has(i.code)) return;
      if (i.priv && schoolType === 'gov') return; // not applicable for this school type
      absent.push({ code: i.code, text: i.txt, domainId: String(d.id), stdId: s.id });
    })));
    // الخارجي: مؤشرات البرنامج التي لا يقابلها مؤشر في التقرير تُذكر في ملاحظة مستقلة (برقم البرنامج) ولا تدخل «غير مشمول»/الخطط كي لا يلتبس رقم البرنامج برقم التقرير
    const extAbsent = isExt ? absent.splice(0, absent.length) : [];
    const counts = { excellent: 0, progress: 0, launch: 0, prep: 0 };
    usable.forEach((i) => { counts[i.status]++; });
    const reviewItems = [];
    if (overall.review) reviewItems.push({ kind: 'overall', key: 'overall', label: 'التقدم العام', crop: o.cropKey, value: overall.value, raw: o.valueRaw });
    domList.forEach((d) => { if (d.review) reviewItems.push({ kind: 'domains', key: d.id, label: 'المجال: ' + d.name, crop: d.raw.cropKey, value: d.value, raw: d.raw.valueRaw }); });
    stdList.forEach((s) => { if (s.review) reviewItems.push({ kind: 'standards', key: s.id, label: 'المعيار: ' + s.name + ' (' + s.id + ')', crop: s.raw && s.raw.cropKey, value: s.value, raw: s.raw && s.raw.valueRaw }); });
    inds.forEach((i) => { if (i.review && i.code) reviewItems.push({ kind: 'indicators', key: i.code, label: 'المؤشر ' + i.code, crop: i.cellCrop, value: i.value, raw: i.raw.valueRaw }); });

    const reportType = isExt ? 'external' : 'self';   // التقارير القديمة (المصوَّرة) بلا الحقل = ذاتي
    const extNoLink = isExt ? inds.filter((i) => i.matched && !i.progCode) : [];   // مؤشرات التقرير الخارجي بلا مؤشر مقابل في البرنامج بثقة
    return { reportType, extNoLink, extAbsent, inds, usable, doms: domList, stds: stdList, domMap: doms, stdMap: stds, overall, matched, unmatched, absent, counts,
             reviewItems, issues: a.issues || [], structureDomains: domains, schoolType, stage, stageLabel: stage.label, reportStage };
  }

  // ── Analysis pipeline (browser) ──────────────────────────
  function setProgress(pct, txt) {
    const b = $('an-prog-bar'), t = $('an-prog-txt');
    if (b) b.style.width = pct + '%'; if (t) t.textContent = txt;
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));
  function cropToJpeg(canvas, region, maxW) {
    const sw = Math.max(2, Math.round(region.w * canvas.width)), sh = Math.max(2, Math.round(region.h * canvas.height));
    const sx = Math.round(region.x * canvas.width), sy = Math.round(region.y * canvas.height);
    const k = Math.min(1, maxW / sw);
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(sw * k)); c.height = Math.max(2, Math.round(sh * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(canvas, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  }
  function parsePdfDate(s) {
    const m = /D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec(s || '');
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0))).toISOString() : null;
  }
  const fail = (code, msg) => Object.assign(new Error(msg), { userCode: code });
  // نوع التقرير المحلَّل: 'external' (تقرير التقويم الخارجي، نصي) | 'self' (التقرير الذاتي المصوَّر، وهو الأصل). يُخزَّن داخل analysis.reportType.
  const reportKind = () => (S.resp && S.resp.analysis && S.resp.analysis.reportType === 'external' ? 'external' : 'self');
  const RKW = () => (reportKind() === 'external' ? 'الخارجي' : 'الذاتي');

  // ── التقرير النصي (التقويم الخارجي): قراءة النص والألوان مباشرة ثم قص الصور المساعدة من الصفحات المصوَّرة ──
  async function analyzeTextReport(doc, info) {
    if (typeof ReportTextAnalyzer === 'undefined') return null;
    const n = doc.numPages;
    if (n > 60) throw fail('NOT_REPORT', 'عدد صفحات الملف أكبر من المتوقع لتقرير التقويم.');
    const OPS = typeof pdfjsLib !== 'undefined' ? pdfjsLib.OPS : null;
    const pages = [];
    for (let p = 1; p <= Math.min(3, n); p++) pages.push(await ReportTextAnalyzer.extractPage(await doc.getPage(p), OPS, p));
    const det = ReportTextAnalyzer.detect(pages);
    if (!det.type) return null;                          // لا نص/لا عنوان تقرير ← المسار الأصلي (صور)
    for (let p = pages.length + 1; p <= n; p++) {
      setProgress(5 + Math.round((p - 1) / n * 40), `جاري قراءة التقرير... الصفحة ${p} من ${n}`);
      pages.push(await ReportTextAnalyzer.extractPage(await doc.getPage(p), OPS, p));
      if (p % 3 === 0) await tick();
    }
    const { map } = structure();
    const expected = new Set(Object.keys(map));
    setProgress(48, 'جاري استخراج النتائج...');
    const { analysis, jobs } = ReportTextAnalyzer.analyze(pages, { expectedCodes: expected, reportType: det.type });
    const unreadable = analysis.indicators.filter((r) => r.issues.includes('VALUE_UNREADABLE') || r.issues.includes('CODE_UNREADABLE')).length;
    if (!analysis.overall || analysis.issues.some((i) => i.level === 'error') || analysis.indicators.length < 8 || unreadable > analysis.indicators.length * 0.4) {
      const why = !analysis.indicators.length || analysis.indicators.length < 8 ? 'لم يُعثر في الملف على جدول المؤشرات المعتاد.' : !analysis.overall ? 'تعذر العثور على النسبة العامة للأداء في بطاقة التقرير.' : 'تعذرت قراءة كثير من نسب المؤشرات.';
      throw fail('NOT_REPORT', 'تعذر استخراج بيانات التقرير. ' + why + ' تأكد أن الملف هو تقرير التقويم المدرسي الكامل الصادر عن هيئة تقويم التعليم بصيغة PDF الأصلية.');
    }
    const known = analysis.indicators.filter((r) => r.code && expected.has(r.code)).length;
    if (known < analysis.indicators.length * 0.5) {
      throw fail('WRONG_TYPE', 'أرقام المؤشرات في التقرير لا تطابق نوع المدرسة المختار في البرنامج. تأكد من نوع المدرسة (حكومية / أهلية / طفولة مبكرة / تربية خاصة) ثم أعد المحاولة.');
    }
    // صور مساعدة (نص الهيئة لكل مؤشر، ملصقات النسب): تُقصّ من الصفحات المصوَّرة؛ فشلها لا يمنع التحليل
    const crops = {};
    const byPage = {};
    jobs.forEach((j) => { (byPage[j.region.page] = byPage[j.region.page] || []).push(j); });
    const pageIdx = Object.keys(byPage).map(Number).sort((a, b) => a - b);
    for (let k = 0; k < pageIdx.length; k++) {
      const pi = pageIdx[k];
      setProgress(52 + Math.round(k / pageIdx.length * 40), `جاري تجهيز صور النصوص... ${k + 1} من ${pageIdx.length}`);
      try {
        const pg = await doc.getPage(pi + 1), base = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 1654 / base.width });
        const canvas = document.createElement('canvas');
        await PDFEngine.renderPageToCanvas(pg, canvas, vp, { outputScale: 1 }).promise;
        for (const j of byPage[pi]) { try { crops[j.name] = cropToJpeg(canvas, j.region, j.name.startsWith('rec-') ? 1000 : 600); } catch (_) { /* auxiliary */ } }
        pg.cleanup(); canvas.width = canvas.height = 0;
      } catch (e) { console.error('[AnalysisView] crop page failed', pi, e); }
      await tick();
    }
    setProgress(93, 'جاري التحقق من البيانات...');
    return { analysis, crops, pageCount: n, pdfTitle: info.Title || '', pdfCreationDate: parsePdfDate(info.CreationDate) };
  }

  async function analyzeFile(file, buf) {
    setProgress(3, 'جاري فتح الملف...');
    let doc;
    try { doc = await PDFEngine.openDocument({ data: new Uint8Array(buf.slice(0)) }); }
    catch (e) {
      console.error('[AnalysisView] openDocument failed', e);
      // PDFEngine classifies errors and supplies a user-safe Arabic message.
      throw fail('UNREADABLE', (e && e.friendlyDetail) || 'تعذر فتح الملف. قد يكون تالفًا أو محميًا بكلمة مرور.');
    }
    try {
      const meta = await doc.getMetadata().catch(() => null);
      const info = (meta && meta.info) || {};
      const textRes = await analyzeTextReport(doc, info);   // التقارير النصية (التقويم الخارجي) تُقرأ من طبقة النص؛ الصور (الذاتي) تتابع المسار أدناه دون تغيير
      if (textRes) return textRes;
      const ctx = ReportAnalyzer.makeContext();
      const { map } = structure();   // دون ترشيح مرحلة: يقبل التحليل رموز المرحلتين، ويُحسم الربط لاحقًا عند البناء
      const expected = new Set(Object.keys(map));
      const results = [], crops = {};
      const n = doc.numPages;
      if (n > 60) throw fail('NOT_REPORT', 'عدد صفحات الملف أكبر من المتوقع لتقرير التقويم.');
      for (let p = 1; p <= n; p++) {
        setProgress(5 + Math.round((p - 1) / n * 85), `جاري تحليل التقرير... الصفحة ${p} من ${n}`);
        const page = await doc.getPage(p);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 1654 / base.width }); // ≈200 dpi for A4: the resolution the reader was built for
        const canvas = document.createElement('canvas'); // off-DOM, per PDFEngine's rendering contract
        await PDFEngine.renderPageToCanvas(page, canvas, vp, { outputScale: 1 }).promise;
        const g = canvas.getContext('2d', { willReadFrequently: true });
        const img = g.getImageData(0, 0, canvas.width, canvas.height);
        const pr = ReportAnalyzer.analyzePage({ width: canvas.width, height: canvas.height, data: img.data }, ctx, p - 1);
        for (const job of ReportAnalyzer.cropJobs(pr)) {
          try { crops[job.name] = cropToJpeg(canvas, job.region, job.name.startsWith('rec-') ? 1000 : 600); } catch (_) { /* crop is auxiliary */ }
        }
        results.push(pr);
        page.cleanup(); canvas.width = canvas.height = 0;
        await tick();
      }
      setProgress(93, 'جاري التحقق من البيانات...');
      const analysis = ReportAnalyzer.assemble(results, { expectedCodes: expected });
      const unreadable = analysis.indicators.filter((r) => r.issues.includes('VALUE_UNREADABLE') || r.issues.includes('CODE_UNREADABLE')).length;
      if (analysis.issues.some((i) => i.level === 'error') || analysis.indicators.length < 8 || unreadable > analysis.indicators.length * 0.4) {
        throw fail('NOT_REPORT', 'تعذر تحليل بعض بيانات التقرير. يرجى التأكد من أن الملف هو تقرير التقويم المدرسي الصحيح.');
      }
      const known = analysis.indicators.filter((r) => r.code && expected.has(r.code)).length;
      if (known < analysis.indicators.length * 0.5) {
        throw fail('WRONG_TYPE', 'أرقام المؤشرات في التقرير لا تطابق نوع المدرسة المختار في البرنامج. تأكد من نوع المدرسة (حكومية / أهلية / طفولة مبكرة / تربية خاصة) ثم أعد المحاولة.');
      }
      return { analysis, crops, pageCount: n, pdfTitle: info.Title || '', pdfCreationDate: parsePdfDate(info.CreationDate) };
    } finally { PDFEngine.destroyDocument(doc); }
  }

  async function sha256(buf) {
    try { const h = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join(''); } catch { return ''; }
  }

  // نوع المدرسة الحالي في الواجهة هو المرجع؛ إن لم يكن الخادم قد حفظه بعد (تغيير حديث) يُحفظ الآن قبل التحليل.
  async function syncSchoolType() {
    const ui = typeof schoolType === 'string' ? schoolType : null;
    if (!ui) return;
    const cur = await jget('/api/school').catch(() => null);
    if (cur && cur.school_type === ui) return;
    const r = await fetch(`${API}/api/school`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ school_type: ui }) });
    if (!r.ok) throw fail('STORAGE', 'تعذر تثبيت نوع المدرسة الحالي قبل التحليل.');
  }

  async function handleFile(file) {
    if (!file || S.busy) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { return showError('الملف المختار ليس PDF. اختر ملف تقرير التقويم المدرسي بصيغة PDF.'); }
    if (file.size > MAX_BYTES) return showError('حجم الملف أكبر من الحد المسموح (60 ميغابايت).');
    if (!file.size) return showError('الملف فارغ.');
    S.busy = true; S.phase = 'analyzing'; render(); setProgress(1, 'جاري قراءة الملف...');
    try {
      const buf = await file.arrayBuffer();
      if (new TextDecoder('latin1').decode(buf.slice(0, 5)) !== '%PDF-') throw fail('NOT_PDF', 'الملف ليس PDF سليمًا أو تالف.');
      await syncSchoolType();                            // الخادم يحفظ التحليل بنوع المدرسة المخزَّن عنده: يجب أن يطابق ما تراه الواجهة الآن
      const res = await analyzeFile(file, buf);          // nothing is stored unless this succeeds
      setProgress(95, 'جاري حفظ التقرير ونتائج التحليل...');
      const up = await fetch(`${API}/api/evaluation/report`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent(file.name) }, body: buf });
      const upj = await up.json().catch(() => ({}));
      if (!up.ok) throw fail('STORAGE', upj.error || 'تعذر حفظ ملف التقرير.');
      const body = JSON.stringify({
        report: { filename: upj.filename, originalName: file.name, size: file.size, sha256: await sha256(buf), pageCount: res.pageCount, pdfTitle: res.pdfTitle, pdfCreationDate: res.pdfCreationDate },
        analysis: res.analysis, crops: res.crops,
      });
      if (body.length > 4.8 * 1024 * 1024) throw fail('TOO_BIG', 'حجم بيانات التحليل أكبر من المتوقع.');
      const put = await fetch(`${API}/api/evaluation`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
      const putj = await put.json().catch(() => ({}));
      if (!put.ok) throw fail('STORAGE', putj.error || 'تعذر حفظ نتيجة التحليل.');
      await loadAll();
      // النجاح يُعلن فقط بعد استرجاع النتيجة المحفوظة فعليًا وتأكد أنها لهذا التقرير ولنوع المدرسة الحالي
      const sv = S.resp;
      if (!sv || !sv.exists || !sv.report || sv.report.originalName !== file.name || (putj.savedAt && sv.savedAt !== putj.savedAt)) {
        throw fail('STORAGE', 'تعذر التحقق من حفظ نتيجة التحليل. لم يتغير التحليل السابق.');
      }
      S.phase = 'ready'; S.busy = false; S.open = {};
      render();
      toast('✅ تم تحليل التقرير وحفظه');
    } catch (err) {
      S.busy = false;
      console.error('[AnalysisView]', err);
      showError(err.userCode ? err.message : 'تعذر تحليل التقرير. يرجى التأكد من أن الملف هو تقرير التقويم المدرسي الصحيح.');
    }
  }

  function showError(msg) { S.error = msg; S.phase = 'error'; S.busy = false; render(); }

  // ── Rendering ────────────────────────────────────────────
  function render() {
    const el = root(); if (!el) return;
    if (S.phase === 'loading' || S.phase === 'init') { el.innerHTML = '<div class="an-loading">جارٍ تحميل التحليل...</div>'; return; }
    if (S.phase === 'analyzing') {
      el.innerHTML = `<div class="an-prog"><div style="font-size:2.4rem">📈</div><h3>جاري تحليل التقرير...</h3><p id="an-prog-txt">جاري التحضير...</p><div class="an-bar"><i id="an-prog-bar"></i></div><p style="margin-top:12px">لا تغلق البرنامج أثناء التحليل. تتم القراءة محليًا على جهازك دون إرسال أي بيانات خارجه.</p></div>`;
      return;
    }
    if (S.phase === 'error') {
      el.innerHTML = `<div class="an-errbox"><div style="font-size:2rem">⚠️</div><h3>تعذر إكمال التحليل</h3><p>${esc(S.error)}</p><button class="an-btn" data-act="pick">اختيار ملف آخر</button> ${S.resp && S.resp.exists ? '<button class="an-btn ghost" data-act="back">العودة للتقرير الحالي</button>' : ''}</div>${fileInput()}`;
      bind(); return;
    }
    if (!S.resp || !S.resp.exists) { el.innerHTML = emptyHtml(); bind(); return; }
    el.innerHTML = dashHtml(); bind(); drawTips();
  }
  const fileInput = () => '<input type="file" id="an-file" accept=".pdf,application/pdf" hidden>';

  function emptyHtml() {
    return `<div class="an-empty"><div style="font-size:2.6rem">📈</div><h2>التحليل وخطة التحسين</h2><div class="sub">تقارير الهيئة</div>
      <p>ارفع تقرير التقويم المدرسي الصادر عن هيئة تقويم التعليم لتحليل نتائج المدرسة واستعراض نقاط القوة وأولويات التحسين على مستوى المجالات والمعايير والمؤشرات.</p>
      <div class="an-drop" id="an-drop" role="button" tabindex="0"><div class="ico">📄</div><h3>رفع تقرير التقويم</h3>
      <small>اسحب ملف PDF وأفلته هنا، أو اضغط لاختياره</small><div style="margin-top:12px"><span class="an-btn" style="display:inline-block">اختيار ملف PDF</span></div></div>
      <p class="an-note">يُحلَّل التقرير محليًا داخل البرنامج، ويُحفظ مع نتائجه في مجلد «${esc('تقرير التقويم المدرسي')}» ضمن مجلد الشواهد (ويدخل في النسخ الاحتياطي).</p></div>${fileInput()}`;
  }

  function schoolName() {
    const ex = S.resp.analysis && S.resp.analysis.external && S.resp.analysis.external.school && S.resp.analysis.external.school.name;
    if (ex && String(ex).trim()) return String(ex).trim();
    const t = (S.resp.report.pdfTitle || '').trim();
    const i = t.indexOf(' - تقرير');
    const fromPdf = (i > 0 ? t.slice(0, i) : '').trim();
    return fromPdf || (S.school && S.school.name) || 'المدرسة';
  }
  const fmtDate = (d) => { try { return d ? new Date(d).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }) : '—'; } catch { return '—'; } };
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');
  const crop = (name) => `${API}/api/evaluation/crop/${encodeURIComponent(name)}?v=${encodeURIComponent(S.resp.savedAt || '')}`;

  function ring(v, st) {
    const R = 76, C = 2 * Math.PI * R, f = Math.max(0, Math.min(100, v || 0)) / 100 * C;
    return `<svg class="an-ring" viewBox="0 0 190 190" role="img" aria-label="التقدم العام ${num(v)}"><circle class="tr" cx="95" cy="95" r="${R}"/><circle class="fg" cx="95" cy="95" r="${R}" stroke="${st ? ST[st].color : '#8a97a8'}" stroke-dasharray="${f} ${C}" transform="rotate(-90 95 95)"/>
      <text x="95" y="102" text-anchor="middle" font-size="38" font-weight="800">${v == null ? '—' : esc(num(v))}</text></svg>`;
  }

  function radar(M) {
    const ds = M.doms.filter((d) => d.value != null); const n = ds.length;
    if (n < 3) return '<div class="an-note">لا تتوفر بيانات كافية لرسم الأداء حسب المجالات.</div>';
    const cx = 180, cy = 160, R = 108, pt = (i, r) => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
    let s = `<svg class="an-radar" viewBox="0 0 360 330" role="img" aria-label="أداء المجالات">`;
    [50, 75, 90, 100].forEach((lv) => {
      s += `<polygon class="ring" points="${ds.map((_, i) => pt(i, R * lv / 100).join(',')).join(' ')}"/>`;
      s += `<text class="rl" x="${cx + 3}" y="${cy - R * lv / 100 - 2}">${lv}</text>`;
    });
    ds.forEach((_, i) => { const p = pt(i, R); s += `<line class="axis" x1="${cx}" y1="${cy}" x2="${p[0]}" y2="${p[1]}"/>`; });
    s += `<polygon class="area" points="${ds.map((d, i) => pt(i, R * d.value / 100).join(',')).join(' ')}"/>`;
    ds.forEach((d, i) => {
      const p = pt(i, R * d.value / 100), l = pt(i, R + 22), anc = l[0] < cx - 8 ? 'end' : l[0] > cx + 8 ? 'start' : 'middle';
      s += `<circle class="pt" data-act="domain" data-id="${d.id}" cx="${p[0]}" cy="${p[1]}" r="7" fill="${ST[d.status].color}" tabindex="0"><title>${esc(d.name)} — ${num(d.value)} — ${ST[d.status].ar}</title></circle>`;
      s += `<text class="lab" data-act="domain" data-id="${d.id}" x="${l[0]}" y="${l[1] - 2}" text-anchor="${anc}">${esc(d.name)}</text><text class="val" x="${l[0]}" y="${l[1] + 12}" text-anchor="${anc}" fill="${ST[d.status].color}">${num(d.value)} · ${ST[d.status].ar}</text>`;
    });
    return s + '</svg>';
  }

  function donut(M) {
    const total = ORDER.reduce((a, k) => a + M.counts[k], 0);
    if (!total) return '<div class="an-note">لا توجد مؤشرات مقروءة.</div>';
    const R = 62, C = 2 * Math.PI * R; let off = 0, segs = '';
    ORDER.forEach((k) => {
      const len = M.counts[k] / total * C; if (!len) return;
      segs += `<circle class="an-seg" data-act="status" data-st="${k}" cx="85" cy="85" r="${R}" stroke="${ST[k].color}" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 85 85)"><title>${ST[k].ar}: ${M.counts[k]}</title></circle>`; off += len;
    });
    return `<div class="an-donut"><svg viewBox="0 0 170 170" role="img" aria-label="توزيع المؤشرات حسب الحالة">${segs}<text x="85" y="84" text-anchor="middle" font-size="26" font-weight="800" fill="#0c2a4a">${total}</text><text x="85" y="102" text-anchor="middle" font-size="10" fill="#6b7a8d">مؤشرًا</text></svg>
      <div class="an-lg">${ORDER.map((k) => `<button data-act="status" data-st="${k}" class="an-s-${k}"><i></i>${ST[k].ar}<b>${M.counts[k]} <small style="font-weight:500;color:#6b7a8d">(${Math.round(M.counts[k] / total * 100)}%)</small></b></button>`).join('')}</div></div>`;
  }

  function rankRow(i, n, kind, id, name, sub, v, st) {
    return `<button class="an-rk an-s-${st || 'none'}" data-act="${kind}" data-id="${esc(id)}"><span class="no">${n}</span><span class="tx">${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="pc">${num(v)}</span></button>`;
  }
  function rankings(M, best) {
    const dir = best ? -1 : 1;
    const sortV = (a) => a.filter((x) => x.value != null).sort((x, y) => dir * (x.value - y.value));
    const doms = sortV(M.doms.slice()).slice(0, 2), stds = sortV(M.stds.slice()).slice(0, 3);
    const inds = sortV(M.inds.filter((i) => i.matched || i.code)).slice(0, best ? 5 : 6);
    let h = '<div class="an-rank"><h4>المجالات</h4>' + doms.map((d, i) => rankRow(i, i + 1, 'domain', d.id, d.name, '', d.value, d.status)).join('');
    h += '<h4>المعايير</h4>' + stds.map((s, i) => rankRow(i, i + 1, 'std', s.id, s.name, M.domMap[s.domainId] ? M.domMap[s.domainId].name : '', s.value, s.status)).join('');
    h += '<h4>المؤشرات</h4>' + inds.map((x, i) => rankRow(i, i + 1, 'ind', x.code, x.code + ' — ' + (x.text || 'مؤشر'), (x.domainName || '') + (x.stdName ? ' › ' + x.stdName : ''), x.value, x.status)).join('');
    return h + '</div>';
  }

  function mapHtml(M) {
    const byD = {};
    M.inds.forEach((i) => { (byD[i.domainId] = byD[i.domainId] || []).push(i); });
    let h = '';
    Object.keys(byD).sort().forEach((d) => {
      h += `<div class="an-map-d"><h4>${esc((M.domMap[d] && M.domMap[d].name) || 'المجال ' + d)} ${M.domMap[d] ? chip(M.domMap[d].status) : ''}</h4><div class="an-tiles">`;
      byD[d].forEach((i) => {
        h += `<button class="an-tile an-s-${i.status || 'none'}${i.review ? ' rv' : ''}" data-act="ind" data-id="${esc(i.code || '')}" data-tip="${i.idx}"><b>${num(i.value)}</b><span>${i.status ? ST[i.status].ar : '—'}</span><em>${esc(i.code || '؟')}</em></button>`;
      });
      M.absent.filter((x) => x.domainId === d).forEach((x) => { h += `<div class="an-tile none" data-tip="abs:${esc(x.code)}"><b>—</b><span>غير مشمول</span><em>${esc(x.code)}</em></div>`; });
      h += '</div></div>';
    });
    return h;
  }

  function hierarchy(M) {
    return '<div class="an-acc">' + M.doms.map((d) => {
      const stds = M.stds.filter((s) => s.domainId === d.id);
      const open = S.open['d' + d.id];
      return `<div class="an-lv an-s-${d.status || 'none'}${open ? ' open' : ''}" id="an-d-${d.id}"><button class="an-lv-h" data-act="tog" data-k="d${d.id}"><span class="tt">${esc(d.name)}<small>${stds.length} معايير · ${M.inds.filter((i) => i.domainId === d.id).length} مؤشرًا</small></span>
        <span class="an-meter mini"><i style="width:${d.value || 0}%"></i></span><span class="pc">${num(d.value)}</span>${chip(d.status)}<span class="ch">▾</span></button>
        <div class="an-lv-b">${stds.map((s) => {
          const so = S.open['s' + s.id];
          const inds = M.inds.filter((i) => i.stdId === s.id);
          return `<div class="an-lv an-s-${s.status || 'none'}${so ? ' open' : ''}"><button class="an-lv-h" data-act="tog" data-k="s${s.id}"><span class="tt">${esc(s.name)} <small>${s.id}${s.computed ? ' · محسوب من المؤشرات' : ''}</small></span><span class="an-meter mini"><i style="width:${s.value || 0}%"></i></span><span class="pc">${num(s.value)}</span>${chip(s.status)}<span class="ch">▾</span></button>
            <div class="an-lv-b">${inds.map((i) => `<button class="an-ind an-s-${i.status || 'none'}" data-act="ind" data-id="${esc(i.code || '')}" data-ix="${i.idx}"><span class="cd">${esc(i.code || '؟')}</span><span class="tx">${esc(i.text || 'مؤشر غير مطابق لبنية البرنامج')}</span><span class="pc">${num(i.value)}</span>${chip(i.status)}</button>`).join('')}</div></div>`;
        }).join('')}</div></div>`;
    }).join('') + '</div>';
  }

  function filtered(M) {
    const f = S.f; const q = f.q.trim();
    let rows = M.inds.filter((i) => {
      if (f.domain && i.domainId !== f.domain) return false;
      if (f.status && i.status !== f.status) return false;
      if (f.evidence === 'complete' && !(i.ev && i.ev.complete)) return false;
      if (f.evidence === 'partial' && !(i.ev && !i.ev.complete && i.ev.count > 0)) return false;
      if (f.evidence === 'none' && !(i.ev && i.ev.count === 0)) return false;
      if (q && !((i.code || '').includes(q) || (i.text || '').includes(q) || (i.stdName || '').includes(q))) return false;
      return true;
    });
    const dir = f.dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (f.sort === 'prio') { const d = (PRIO_RANK[a.status] ?? 9) - (PRIO_RANK[b.status] ?? 9); return dir * (d || ((a.value ?? 101) - (b.value ?? 101))); }
      if (f.sort === 'code') return dir * (a.code || '').localeCompare(b.code || '', undefined, { numeric: true });
      return dir * ((a.value ?? 101) - (b.value ?? 101));
    });
    return rows;
  }
  function tableBody(M) {
    const rows = filtered(M);
    const body = rows.map((i) => `<tr class="an-s-${i.status || 'none'}"><td class="cd">${esc(i.code || '؟')}</td><td>${esc(i.text || '—')}${i.review ? ' <span class="an-badge">⚠ تحتاج مراجعة</span>' : ''}</td><td class="sm">${esc(i.domainName || '—')}</td><td class="sm">${esc(i.stdName || '—')}</td>
      <td class="pc">${num(i.value)}</td><td>${chip(i.status)}</td><td>${i.status ? PRIORITY[i.status] : '—'}</td>
      <td class="sm">${i.ev ? (i.ev.count + ' ' + (i.ev.complete ? '✓ مكتملة' : 'غير مكتملة')) : '—'}</td><td><button class="an-btn ghost sm" data-act="ind" data-id="${esc(i.code || '')}" data-ix="${i.idx}">التفاصيل</button></td></tr>`).join('');
    return { body: body || '<tr><td colspan="9" style="text-align:center;padding:22px;color:#6b7a8d">لا توجد مؤشرات مطابقة للتصفية.</td></tr>', n: rows.length };
  }
  function tableHtml(M) {
    const f = S.f, t = tableBody(M);
    const arrow = (k) => (f.sort === k ? (f.dir === 'asc' ? ' ▲' : ' ▼') : '');
    return `<div class="an-tools"><input id="an-q" type="search" placeholder="بحث برقم المؤشر أو نصه أو المعيار..." value="${esc(f.q)}">
      <select id="an-fd"><option value="">كل المجالات</option>${M.doms.map((d) => `<option value="${d.id}"${f.domain === d.id ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
      <select id="an-fs"><option value="">كل الحالات</option>${ORDER.map((k) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${ST[k].ar}</option>`).join('')}</select>
      <select id="an-fe"><option value="">كل حالات الشواهد</option><option value="complete"${f.evidence === 'complete' ? ' selected' : ''}>شواهد مكتملة</option><option value="partial"${f.evidence === 'partial' ? ' selected' : ''}>شواهد غير مكتملة</option><option value="none"${f.evidence === 'none' ? ' selected' : ''}>بلا شواهد</option></select>
      <button class="an-btn ghost sm" data-act="clearf">إعادة ضبط</button></div>
      <div class="an-tw"><table class="an-t"><thead><tr><th class="sort" data-act="sort" data-k="code">المؤشر${arrow('code')}</th><th>نص المؤشر</th><th>المجال</th><th>المعيار</th><th class="sort" data-act="sort" data-k="value">النتيجة${arrow('value')}</th><th>الحالة</th><th class="sort" data-act="sort" data-k="prio">الأولوية${arrow('prio')}</th><th>الشواهد</th><th></th></tr></thead><tbody id="an-tb">${t.body}</tbody></table></div>
      <div class="an-count" id="an-cnt">${t.n} من ${M.inds.length} مؤشرًا · «الأولوية» تصنيف من النظام مشتق من نسبة التقرير.</div>`;
  }

  function evidenceHtml(M) {
    if (!S.progress) return '<div class="an-note">تعذر تحميل بيانات الشواهد من البرنامج حاليًا.</div>';
    const rows = M.inds.filter((i) => i.ev && i.status);
    if (!rows.length) return '<div class="an-note">لا توجد مؤشرات مطابقة بين التقرير وبنية البرنامج لإجراء المقارنة.</div>';
    const grp = { complete: (i) => i.ev.complete, partial: (i) => !i.ev.complete && i.ev.count > 0, none: (i) => i.ev.count === 0 };
    const names = { complete: 'شواهد مكتملة (6 فأكثر)', partial: 'شواهد غير مكتملة', none: 'بلا شواهد' };
    let mx = `<table class="an-mx"><thead><tr><th class="r">حالة الشواهد في البرنامج ↓ / تقييم الهيئة ←</th>${ORDER.map((k) => `<th>${ST[k].ar}</th>`).join('')}</tr></thead><tbody>`;
    Object.keys(grp).forEach((g) => {
      mx += `<tr><th class="r">${names[g]}</th>${ORDER.map((k) => { const c = rows.filter((i) => grp[g](i) && i.status === k).length; return `<td class="an-s-${k}"><button ${c ? '' : 'disabled'} data-act="mx" data-g="${g}" data-st="${k}" aria-label="${names[g]} — ${ST[k].ar}: ${c}">${c}</button></td>`; }).join('')}</tr>`;
    });
    mx += '</tbody></table>';
    const low = (i) => i.status === 'launch' || i.status === 'prep';
    const A = rows.filter((i) => i.ev.complete && low(i)), B = rows.filter((i) => !i.ev.complete && low(i)), C = rows.filter((i) => !i.ev.complete && i.status === 'excellent');
    const codes = (a) => `<div class="an-codes">${a.slice(0, 24).map((i) => `<button data-act="ind" data-id="${esc(i.code)}" data-ix="${i.idx}">${esc(i.code)}</button>`).join('')}${a.length > 24 ? `<span class="an-note">+${a.length - 24}</span>` : ''}</div>`;
    let ins = '<div class="an-ins">';
    if (A.length) ins += `<div class="an-in an-s-launch"><b>${A.length} مؤشرًا: شواهد مكتملة في البرنامج، وتقييم الهيئة أقل من «التقدم».</b><br>اكتمال الشواهد لا يعني بالضرورة جودة الأداء؛ قد يحتاج المؤشر إلى مراجعة مستوى الأداء الفعلي، وليس استكمال الملفات فقط. (تحليل النظام)${codes(A)}</div>`;
    if (B.length) ins += `<div class="an-in an-s-prep"><b>${B.length} مؤشرًا: تقييم منخفض مع شواهد غير مكتملة.</b><br>قد يكون استكمال التوثيق أحد جوانب المعالجة إلى جانب مراجعة الأداء؛ لا يمكن الجزم بالسبب من البيانات المتاحة. (تحليل النظام)${codes(B)}</div>`;
    if (C.length) ins += `<div class="an-in an-s-progress"><b>${C.length} مؤشرًا: تقييم «التميز» مع شواهد غير مكتملة في البرنامج.</b><br>يُستحسن استكمال التوثيق لتسهيل استدامة المستوى. (تحليل النظام)${codes(C)}</div>`;
    if (!A.length && !B.length && !C.length) ins += '<div class="an-in an-s-excellent">لا توجد حالات تباين لافتة بين حالة الشواهد وتقييم الهيئة في المؤشرات المطابقة.</div>';
    return mx + ins + '</div>';
  }

  function summaryHtml(M) {
    const top = M.usable.slice().sort((a, b) => b.value - a.value).slice(0, 3);
    const low = M.usable.slice().sort((a, b) => a.value - b.value).slice(0, 3);
    const dBest = M.doms.filter((d) => d.value != null).sort((a, b) => b.value - a.value);
    const dLow = dBest.slice().reverse();
    const li = (x) => `<li><b>${esc(x.code)}</b> — ${esc(x.text || 'مؤشر')} (${num(x.value)} · ${ST[x.status].ar})</li>`;
    const nonEx = dLow.filter((d) => d.status !== 'excellent');
    return `<div class="an-sum"><div class="an-s-excellent"><h4>🏆 نقاط القوة</h4><ul>${dBest.slice(0, 2).map((d) => `<li>المجال <b>${esc(d.name)}</b> — ${num(d.value)} (${ST[d.status].ar})</li>`).join('')}${top.map(li).join('')}</ul></div>
      <div class="an-s-launch"><h4>⚠️ أولويات التحسين</h4><ul>${(nonEx.length ? nonEx.slice(0, 2) : dLow.slice(0, 1)).map((d) => `<li>المجال <b>${esc(d.name)}</b> — ${num(d.value)} (${ST[d.status].ar})</li>`).join('')}${low.map(li).join('')}</ul></div></div>
      <div class="an-state">الحالة العامة للمدرسة: <span style="color:${M.overall.status ? ST[M.overall.status].color : '#6b7a8d'}">${num(M.overall.value)} — ${M.overall.status ? ST[M.overall.status].ar : 'غير متاح'}</span></div>
      <p class="an-note">الخلاصة مولّدة آليًا من بيانات التقرير المرفوع (تحليل النظام) وليست نصًا صادرًا عن الهيئة.</p>`;
  }

  function dashHtml() {
    const M = S.model, R = S.resp, rep = R.report;
    const typeNow = TYPE_LABEL[R.currentSchoolType] || R.currentSchoolType || '—';
    const banners = [];
    if (R.schoolTypeAtAnalysis && R.currentSchoolType && R.schoolTypeAtAnalysis !== R.currentSchoolType) banners.push(`<div class="an-banner warn"><span class="grow">⚠️ حُلِّل هذا التقرير حين كان نوع المدرسة «${esc(TYPE_LABEL[R.schoolTypeAtAnalysis] || R.schoolTypeAtAnalysis)}»، والنوع الحالي «${esc(typeNow)}». يعتمد ربط المؤشرات على الرقم ضمن نوع المدرسة؛ قد تختلف المطابقة.</span></div>`);
    if (M.reportStage && M.reportStage.mismatch) banners.push(`<div class="an-banner warn"><span class="grow">⚠️ ${esc(M.reportStage.message)}</span></div>`);
    if (!R.pdfPresent) banners.push('<div class="an-banner warn"><span class="grow">⚠️ ملف التقرير الأصلي غير موجود في المجلد (حُذف أو نُقل يدويًا). بيانات التحليل محفوظة، لكن «عرض التقرير الأصلي» غير متاح.</span></div>');
    if (M.reviewItems.length) banners.push(`<div class="an-banner warn"><span class="grow">🔍 ${M.reviewItems.length} قيمة لم تُقرأ بثقة كافية وتحتاج إلى مراجعتك قبل الاعتماد عليها (تظهر بعلامة ⚠). لم يُخمَّن أي رقم.</span><button class="an-btn sm" data-act="review">مراجعة القيم</button></div>`);
    if (M.reportType === 'external' && M.extNoLink.length) banners.push(`<div class="an-banner info"><span class="grow">ℹ️ ${M.extNoLink.length} مؤشرًا في التقرير الخارجي لا يقابله مؤشر في برنامج الشواهد بثقة (صياغته أو ترقيمه تغيّر في نسخة التقرير)، فيظهر بنصّه ونتيجته كما في التقرير دون ربط بالشواهد: ${M.extNoLink.slice(0, 6).map((i) => esc(i.code)).join('، ')}</span></div>`);
    if (M.unmatched.length) banners.push(`<div class="an-banner info"><span class="grow">ℹ️ ${M.unmatched.length} مؤشرًا في التقرير لم يُطابَق مع مؤشرات البرنامج بثقة، لذلك لا تُربط بشواهدها: ${M.unmatched.slice(0, 6).map((i) => esc(i.code || '؟')).join('، ')}</span></div>`);
    const blocking = M.issues.filter((i) => i.level !== 'info');
    blocking.forEach((i) => banners.push(`<div class="an-banner info"><span class="grow">ℹ️ ${esc(i.msg)}</span></div>`));
    const extAbsentNote = M.reportType === 'external' && M.extAbsent.length ? `<p class="an-note">مؤشرات في برنامج الشواهد لا يقابلها مؤشر في هذا التقرير الخارجي (برقم البرنامج): ${M.extAbsent.map((x) => esc(x.code)).join('، ')}.</p>` : '';
    const absentNote = extAbsentNote + (M.absent.length ? `<p class="an-note">مؤشرات في البرنامج لا يتضمنها التقرير (غير مشمولة بالتقييم، مثل اختلاف المرحلة الدراسية): ${M.absent.map((x) => esc(x.code)).join('، ')}.</p>` : '');
    const D = M.doms;
    return `
    <div class="an-head"><div class="an-head-top"><div><h2>📈 التحليل وخطة التحسين</h2><div class="sub">تقارير الهيئة</div><div class="an-kind" id="an-kind-badge" title="نوع التقرير المحلَّل" style="font-size:.78rem;color:var(--muted);margin-top:2px">نوع التقرير: ${reportKind() === 'external' ? 'خارجي' : 'ذاتي'}</div></div>
      <div class="an-head-act"><button class="an-btn primary" data-act="viewpdf" ${R.pdfPresent ? '' : 'disabled'}>📄 عرض التقرير الأصلي</button><button class="an-btn" data-act="pick">🔄 استبدال التقرير</button><button class="an-btn" data-act="del">🗑️ حذف</button><button class="an-btn" id="an-refresh" data-act="refresh">🔄 تحديث</button></div></div>
      </div>
        ${fileInput()}
    <div class="an-grid an-top-reports"><div class="an-card c4 an-export"><div class="an-card-h"><div><div class="an-card-t">📥 عرض قيادي</div></div></div>
      <div class="an-exp-row"><button class="an-btn primary" id="an-exp-btn" data-act="exportpptx">📥 تحميل العرض القيادي PowerPoint</button><span class="an-exp-status" id="an-exp-status" role="status" aria-live="polite"></span></div></div>
    <div class="an-card c4 an-export" id="an-rep-card"><div class="an-card-h"><div><div class="an-card-t">📄 التقرير التحليلي للتقويم ${RKW()}</div></div></div>
      <div class="an-exp-row an-rep-btns"><button class="an-btn primary an-rep-b" id="an-rep-word" data-act="selfreport-word">📄 تحميل التقرير بصيغة Word</button><button class="an-btn primary an-rep-b" id="an-rep-pdf" data-act="selfreport-pdf">📑 تحميل التقرير بصيغة PDF</button><button class="an-btn ghost an-rep-b" id="an-rep-btn" data-act="selfreport">👁 معاينة بيانات التقرير</button><span class="an-exp-status" id="an-rep-status" role="status" aria-live="polite"></span></div></div>
    <div class="an-card c4 an-export" id="an-pl-card"><div class="an-card-h"><div><div class="an-card-t">📋 خطط تحسين المؤشرات</div></div></div>
      <div class="an-exp-row an-rep-btns"><button class="an-btn primary an-rep-b" id="an-pl-pdf" data-act="plans-pdf">📥 تحميل خطط التحسين PDF</button><button class="an-btn primary an-rep-b" id="an-pl-word" data-act="plans-word">📄 تحميل خطط التحسين Word</button><span class="an-exp-status" id="an-pl-status" role="status" aria-live="polite"></span></div></div></div>
    ${banners.join('')}
    <div class="an-grid"><div class="an-card an-hero c4"><div class="lbl">التقدم العام</div>${ring(M.overall.value, M.overall.status)}${chip(M.overall.status)}${M.overall.review ? '<div class="an-badge" style="margin-top:8px">⚠ تحتاج مراجعة</div>' : ''}</div>
      <div class="c8"><div class="an-kpis">${D.map((d) => `<button class="an-kpi an-s-${d.status || 'none'}" data-act="domain" data-id="${d.id}"><div class="row"><span class="n">${esc(d.name)}</span>${chip(d.status)}</div><div class="v">${num(d.value)}</div><div class="an-meter"><i style="width:${d.value || 0}%"></i></div><div class="f">${M.stds.filter((s) => s.domainId === d.id).length} معايير · ${M.inds.filter((i) => i.domainId === d.id).length} مؤشرًا${d.review ? ' · ⚠ تحتاج مراجعة' : ''}</div></button>`).join('')}</div></div></div>
    <div class="an-grid"><div class="an-card c7"><div class="an-card-h"><div><div class="an-card-t">شكل أداء المدرسة حسب المجالات</div><div class="an-card-s">أين تقع المدرسة مقابل حدود الحالات (50 · 75 · 90)؟ اضغط على مجال لعرض تفاصيله.</div></div></div>${radar(M)}</div>
      <div class="an-card c5"><div class="an-card-h"><div><div class="an-card-t">توزيع المؤشرات حسب الحالة</div><div class="an-card-s">كم مؤشرًا في كل مستوى؟ اضغط لتصفية الجدول.</div></div></div>${donut(M)}</div></div>
    <div class="an-grid"><div class="an-card c6 an-s-excellent"><div class="an-card-h"><div><div class="an-card-t">🏆 نقاط القوة</div><div class="an-card-s">الأعلى نتيجة في المجالات والمعايير والمؤشرات</div></div><span class="an-badge">ترتيب النظام</span></div>${rankings(M, true)}</div>
      <div class="an-card c6 an-s-launch"><div class="an-card-h"><div><div class="an-card-t">🎯 أولويات التحسين</div><div class="an-card-s">الأقل نتيجة أولًا؛ التفاصيل ونص الهيئة داخل كل مؤشر</div></div><span class="an-badge">ترتيب النظام</span></div>${rankings(M, false)}<p class="an-note">الترتيب محسوب تلقائيًا من نسب التقرير (تحليل النظام). نص «مقترحات التحسين» الصادر عن الهيئة يظهر كما ورد في التقرير داخل تفاصيل كل مؤشر.</p></div></div>
    <div class="an-grid"><div class="an-card c12"><div class="an-card-h"><div><div class="an-card-t">🗺️ خريطة الأداء</div><div class="an-card-s">كل مربع مؤشر: رقمه ونسبته وحالته. مرّر المؤشر أو اضغطه لعرض التفاصيل.</div></div><div class="an-lg" style="flex-direction:row;flex-wrap:wrap">${ORDER.map((k) => `<span class="an-chip an-s-${k}"><i></i>${ST[k].ar}</span>`).join('')}</div></div>${mapHtml(M)}${absentNote}</div></div>
    <div class="an-grid"><div class="an-card c12" id="an-hier"><div class="an-card-h"><div><div class="an-card-t">التحليل الهرمي: المجال ← المعيار ← المؤشر</div><div class="an-card-s">اضغط للنزول تدريجيًا؛ واضغط المؤشر لتفاصيله وشواهده.</div></div></div>${hierarchy(M)}</div></div>
    <div class="an-grid"><div class="an-card c12" id="an-tbl"><div class="an-card-h"><div><div class="an-card-t">جدول المؤشرات</div></div></div><div id="an-tbl-in">${tableHtml(M)}</div></div></div>
    ${plansCard()}
    <div class="an-grid"><div class="an-card c12"><div class="an-card-h"><div><div class="an-card-t">🔎 الشواهد × تقييم الهيئة</div><div class="an-card-s">هل المشكلة في غياب الشواهد أم في مستوى الأداء؟ اكتمال الشواهد ≠ جودة الأداء.</div></div></div>${evidenceHtml(M)}</div></div>
    <div class="an-grid"><div class="an-card c12"><div class="an-card-h"><div><div class="an-card-t">📝 الخلاصة التنفيذية</div></div></div>${summaryHtml(M)}</div></div>
    <div class="an-ov" id="an-ov"></div><div class="an-tip" id="an-tip"></div>`;
  }

  // ── خطط التحسين لكل مؤشر (من ImprovementPlans — المصدر المشترك مع التقرير والعرض) ──
  const PMODE_ORDER = ['remedial', 'develop', 'sustain', 'unknown'];
  const pmChip = (m) => { const x = ImprovementPlans.MODES[m]; return `<span class="an-pm" style="--pc:#${x.color};--pb:#${x.tint}"><i></i>${esc(x.short)}</span>`; };
  function plansFiltered() {
    const P = S.plans, f = S.pf, q = ImprovementPlans.norm(f.q);
    return P.items.filter((i) => {
      if (f.domain && i.domainId !== f.domain) return false;
      if (f.std && i.stdId !== f.std) return false;
      if (f.mode && (i.mode || 'unknown') !== f.mode) return false;
      if (q) {
        const hay = ImprovementPlans.norm([i.text, i.code, i.stdName, i.view ? i.view.initiative : ''].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
  function plansRowsHtml() {
    const rows = plansFiltered();
    if (!rows.length) return '<div class="an-note" style="padding:18px;text-align:center">لا توجد مؤشرات مطابقة للتصفية.</div>';
    let h = '', curD = null, curS = null;
    rows.forEach((i) => {
      if (i.domainId !== curD) { curD = i.domainId; curS = null; h += `<div class="an-pl-dh">${esc(i.domainName || ('المجال ' + i.domainId))}</div>`; }
      if (i.stdId !== curS) { curS = i.stdId; h += `<div class="an-pl-sh">${esc(i.stdName || i.stdId)} <small>${esc(i.stdId)}</small></div>`; }
      h += `<button class="an-pl-r" data-act="plan" data-id="${esc(i.code)}"><span class="cd">${esc(i.code)}</span><span class="tx">${esc(i.text)}<small>${i.view ? 'المبادرة: ' + esc(i.view.initiative) : 'لا توجد خطة مرجعية مطابقة لهذا المؤشر'}</small></span>
        <span class="vl">${i.hasResult ? num(i.value) : '—'}</span><span class="lv">${i.status ? chip(i.status) : `<span class="an-chip an-s-none"><i></i>${i.stageHeld ? 'تقرير مرحلة أخرى' : 'بلا نتيجة'}</span>`}</span><span class="pt">${pmChip(i.mode || 'unknown')}</span></button>`;
    });
    return h;
  }
  function plansCard() {
    const P = S.plans;
    if (!P) return '';
    if (!P.supported) return `<div class="an-grid"><div class="an-card c12" id="an-plans"><div class="an-card-h"><div><div class="an-card-t">📋 خطط التحسين لكل مؤشر</div></div></div><div class="an-note">${esc(P.notes[0] || '')}</div></div></div>`;
    const V = P.verify, f = S.pf;
    const doms = [...new Map(P.items.map((i) => [i.domainId, i.domainName || ('المجال ' + i.domainId)])).entries()];
    const stds = [...new Map(P.items.filter((i) => !f.domain || i.domainId === f.domain).map((i) => [i.stdId, i.stdName || i.stdId])).entries()];
    const top = P.priority.filter((i) => i.mode === 'remedial' || i.mode === 'develop').slice(0, 5);
    const vOk = V.ok ? `<span class="an-badge ok">✓ ربط كامل بالنص الرسمي: ${V.linked} من ${V.expected} خطة</span>` : `<span class="an-badge">⚠ الربط غير مكتمل: ${V.linked} من ${V.expected} — راجع تقرير التحقق</span>`;
    return `<div class="an-grid"><div class="an-card c12" id="an-plans"><div class="an-card-h"><div><div class="an-card-t">📋 خطط التحسين لكل مؤشر</div>
      <div class="an-card-s">خطة مستقلة لكل مؤشر منطبق (${V.expected} مؤشرًا${P.stage && P.stage.label ? ' — المرحلة: ' + esc(P.stage.label) : ''}) مرتبطة بنصه الرسمي لا برقمه. نوع الخطة يتبع مستوى الأداء: استدامة (التميز) · تطوير (التقدم) · علاجية (الانطلاق/التهيئة).</div></div>
      <div>${vOk} <button class="an-btn ghost sm" data-act="pverify">تقرير التحقق</button></div></div>
      ${(P.notes || []).map((n) => `<div class="an-banner warn an-pl-note"><span class="grow">⚠️ ${esc(n)}</span></div>`).join('')}
      <div class="an-pl-sum">${PMODE_ORDER.filter((m) => V.counts[m] || m !== 'unknown').map((m) => `<button class="an-pl-c${f.mode === m ? ' on' : ''}" data-act="pmode" data-m="${m}" style="--pc:#${ImprovementPlans.MODES[m].color};--pb:#${ImprovementPlans.MODES[m].tint}"><b>${V.counts[m]}</b><span>${esc(ImprovementPlans.MODES[m].ar)}</span></button>`).join('')}</div>
      ${top.length ? `<div class="an-pl-top"><b>أولويات التحسين:</b> ${top.map((i) => `<button data-act="plan" data-id="${esc(i.code)}" title="${esc(i.text)}">${esc(i.code)} · ${num(i.value)}</button>`).join('')}<span class="an-note">الأدنى نتيجة أولًا، من خطط المؤشرات العلاجية ثم التطويرية.</span></div>` : ''}
      <div class="an-tools"><input id="an-pq" type="search" placeholder="بحث باسم المؤشر أو المبادرة أو رقمه..." value="${esc(f.q)}" aria-label="بحث في خطط المؤشرات">
        <select id="an-pd" aria-label="المجال"><option value="">كل المجالات</option>${doms.map(([id, n]) => `<option value="${esc(id)}"${f.domain === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <select id="an-ps" aria-label="المعيار"><option value="">كل المعايير</option>${stds.map(([id, n]) => `<option value="${esc(id)}"${f.std === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <select id="an-pmode" aria-label="نوع الخطة"><option value="">كل المستويات</option>${PMODE_ORDER.map((m) => `<option value="${m}"${f.mode === m ? ' selected' : ''}>${esc(ImprovementPlans.MODES[m].ar)}</option>`).join('')}</select>
        <button class="an-btn ghost sm" data-act="pclear">إعادة ضبط</button></div>
      <div class="an-pl-list" id="an-pl-list">${plansRowsHtml()}</div>
      <div class="an-count"><span id="an-pl-n">${plansFiltered().length} من ${P.items.length} مؤشرًا</span> · المستهدفات الرسمية تظهر فقط إن اعتمدتها المدرسة في «المستهدفات»؛ وإلا «${esc(ImprovementPlans.TBD)}».</div></div></div>`;
  }
  function refreshPlans() {
    const box = $('an-plans'); if (!box) return;
    const had = document.activeElement && document.activeElement.id === 'an-pq';
    const g = box.parentElement; g.outerHTML = plansCard(); bindPlans();
    if (had) { const q = $('an-pq'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  }
  function bindPlans() {
    const q = $('an-pq'); if (!q) return;
    q.oninput = () => { S.pf.q = q.value; const l = $('an-pl-list'); if (l) l.innerHTML = plansRowsHtml(); const c = $('an-pl-n'); if (c) c.textContent = `${plansFiltered().length} من ${S.plans.items.length} مؤشرًا`; };
    $('an-pd').onchange = (e) => { S.pf.domain = e.target.value; S.pf.std = ''; refreshPlans(); };
    $('an-ps').onchange = (e) => { S.pf.std = e.target.value; refreshPlans(); };
    $('an-pmode').onchange = (e) => { S.pf.mode = e.target.value; refreshPlans(); };
  }
  function planPanel(code) {
    const it = S.plans && S.plans.byCode[code]; if (!it) return;
    if (!it.plan) { openPanel(`<h3>المؤشر ${esc(it.code)}</h3><div>${esc(it.text)}</div><p class="an-note">لا توجد خطة مرجعية مطابقة لهذا المؤشر. لم تُستعمل خطة بديلة؛ راجع تقرير التحقق.</p>`); return; }
    const v = it.view, ev = it.ev;
    const li = (a) => '<ol class="an-pl-ol">' + a.map((x) => `<li>${esc(x)}</li>`).join('') + '</ol>';
    const ul = (a) => '<ul class="an-pl-ul">' + a.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>';
    openPanel(`<h3>خطة تحسين المؤشر ${esc(it.code)}</h3><div class="an-pl-off">${esc(it.text)}</div>
      <div class="an-kv an-s-${it.status || 'none'}"><span>المجال</span><b>${esc(it.domainName || '—')}</b><span>المعيار</span><b>${esc(it.stdName || '—')}</b>
        <span>النتيجة الحالية (تقرير الهيئة)</span><b style="color:var(--sc)">${it.hasResult ? num(it.value) + ' — ' + ST[it.status].ar : (it.stageHeld ? 'غير متاحة — التقرير المرفوع يخص مرحلة أخرى' : 'لا نتيجة لهذا المؤشر في التقرير')}</b>
        <span>نوع الخطة (يتبع المستوى)</span><b>${esc(v.modeLabel)}${it.status ? ' · أولوية ' + esc(v.urgency) : ''}</b>
        <span>المستهدف</span><b>${esc(v.targetText)}${v.target == null ? ' <small style="font-weight:500;color:#6b7a8d">(غير معتمد)</small>' : (v.targetDefault ? ' <small style="font-weight:500;color:#6b7a8d">(افتراضي محسوب: الحالي + 10 نقاط بحد أقصى 100%، غير معتمد من الهيئة)</small>' : '')}</b>
        <span>الفجوة عن المستهدف</span><b>${v.gapToTarget != null ? v.gapToTarget + ' نقطة' : 'غير متاحة — يلزم مستهدف معتمد'}</b>
        <span>الفجوة عن مرجع التميز (90%)</span><b>${v.gapToRef != null ? v.gapToRef + ' نقطة' : '—'} <small style="font-weight:500;color:#6b7a8d">(مرجع مقارنة وليس مستهدفًا)</small></b></div>
      <div class="an-pl-foc">${esc(v.focus)}</div>
      <div class="an-pl-sec"><h5>التوصية</h5><p>${esc(v.recommendation)}</p></div>
      <div class="an-pl-sec"><h5>المبادرة: ${esc(v.initiative)}</h5>${li(v.programs)}</div>
      <div class="an-pl-two"><div class="an-pl-sec"><h5>الفريق المكلف</h5>${ul(v.team)}</div><div class="an-pl-sec"><h5>الفريق المكلف بالمتابعة</h5><p>${esc(v.followTeam)} — ${esc(v.cadence)}</p><h5>الفترة الزمنية</h5><p>${esc(v.period)}</p></div></div>
      <div class="an-pl-sec"><h5>الأدلة والشواهد</h5>${ul(v.evidence)}${ev ? `<p class="an-note">الشواهد المرفوعة في البرنامج: ${ev.count} ملفًا ${ev.complete ? '— مكتملة' : '— غير مكتملة'}</p>` : ''}</div>
      <div class="an-pl-sec"><h5>مؤشر القياس</h5><p>${esc(v.kpi)}</p><h5>الاحتياجات</h5><p>${esc(v.needs || 'لا توجد احتياجات مسجلة في الخطة')}</p></div>
      <p class="an-note">محتوى الخطة منقول من نموذج خطة التحسين ويُراجع من فريق المدرسة قبل الاعتماد.</p>
      ${(() => { const x = it.matched && S.model ? S.model.inds.find((y) => y.code === it.code && y.matched) : null; return x ? `${x.progCode ? `<button class="an-btn" data-act="evidence" data-id="${esc(x.progCode)}">📂 عرض الشواهد</button> ` : ''}<button class="an-btn ghost" data-act="ind" data-id="${esc(it.code)}">تفاصيل نتيجة الهيئة</button>` : ''; })()}`, true);
  }
  function verifyPanel() {
    const P = S.plans, V = P.verify;
    const row = (k, v) => `<tr><td>${k}</td><td><b>${v}</b></td></tr>`;
    const list = (a, f) => a.length ? `<ul class="an-pl-ul">${a.map(f).join('')}</ul>` : '<p class="an-note">لا يوجد.</p>';
    openPanel(`<h3>تقرير التحقق من ربط الخطط</h3>
      <table class="an-t"><tbody>${row('نوع المدرسة', esc(TYPE_LABEL[V.schoolType] || V.schoolType || '—'))}${row('عدد المؤشرات المنطبقة (من قائمة المشروع)', V.expected)}${row('المؤشرات المعروضة', V.listed)}${row('الخطط المربوطة بالنص الرسمي', V.linked)}${row('— بمطابقة النص الرسمي', V.viaOfficial)}${row('— بمرادف موثق', V.viaAlias)}${row('مؤشرات خاصة بالأهلية ضمن القائمة', V.privateOnlyListed)}${row('مؤشرات بلا نتيجة في تقرير الهيئة', V.withoutResult)}${row('غير مربوطة', V.unmatched)}${row('تكرار (خطتان لمؤشر واحد)', V.duplicates)}${row('مستبعدة (غير منطبقة)', V.excluded)}${row('الحالة', V.ok ? '✓ سليمة' : '⚠ تحتاج مراجعة')}</tbody></table>
      <h4 style="margin:12px 0 4px">مؤشرات بلا خطة مطابقة</h4>${list(P.unmatched, (x) => `<li><b>${esc(x.code || '؟')}</b> — ${esc(x.text || '')}<br><small>${esc(x.reason)}</small></li>`)}
      <h4 style="margin:12px 0 4px">تشابه محتمل (للمراجعة فقط — لا يُربط)</h4>${list(P.ambiguities, (x) => `<li><b>${esc(x.code)}</b>: ${x.candidates.map((c) => esc(c.code) + ' (' + c.similarity + ')').join('، ')}</li>`)}
      <h4 style="margin:12px 0 4px">خطط ناقصة لمؤشرات منطبقة</h4>${list(V.missingPlans, (x) => `<li><b>${esc(x.code)}</b> — ${esc(x.text)}</li>`)}
      <h4 style="margin:12px 0 4px">مؤشرات مستبعدة</h4>${list(P.excluded, (x) => `<li><b>${esc(x.code)}</b> — ${esc(x.reason)}</li>`)}
      <p class="an-note">القاعدة: المفتاح هو النص الرسمي المطبَّع (التشكيل وعلامات الترقيم والمسافات) لا الرقم، ولا يُستعمل أي تطابق تقريبي ولا خطة عامة بديلة.</p>`, true);
  }

  // ── Detail drawer / review / confirm ─────────────────────
  function openPanel(html, wide) {
    const ov = $('an-ov'); if (!ov) return;
    ov.innerHTML = `<div class="an-panel${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><button class="an-x" data-act="close" aria-label="إغلاق">✕</button>${html}</div>`;
    ov.classList.add('open');
  }
  function closePanel() { const ov = $('an-ov'); if (ov) { ov.classList.remove('open'); ov.innerHTML = ''; } }

  function indDetail(code, ix) {
    const M = S.model;
    const i = (ix != null && ix !== '' ? M.inds[+ix] : null) || M.inds.find((x) => x.code === code);
    if (!i) return;
    const ev = i.ev;
    let evHtml;
    if (!i.matched) evHtml = '<p class="an-note">هذا المؤشر غير مطابق لبنية البرنامج بثقة، لذا لا يُربط بشواهد.</p>';
    else if (!i.progCode) evHtml = '<p class="an-note">لا يوجد في برنامج الشواهد مؤشر مقابل لهذا المؤشر بثقة (تغيّرت صياغته أو ترقيمه في نسخة التقرير الخارجي)، لذا لا يُربط بشواهد. نتيجته ونصه كما وردا في التقرير.</p>';
    else if (!ev) evHtml = '<p class="an-note">تعذر تحميل بيانات الشواهد لهذا المؤشر.</p>';
    else evHtml = `<div class="an-kv"><span>الشواهد في البرنامج</span><b>${ev.count} ملفًا ${ev.complete ? '— مكتملة' : '— غير مكتملة'}</b></div>
      <p class="an-note" style="margin:0 0 8px">${analysisNote(i)}</p><button class="an-btn" data-act="evidence" data-id="${esc(i.progCode || i.code)}">📂 عرض الشواهد</button>`;
    openPanel(`<h3>المؤشر ${esc(i.code || '؟')}</h3><div>${esc(i.text || '')}</div>${M.reportType === 'external' && i.progCode && i.progCode !== i.code ? `<p class="an-note" style="margin:6px 0">المؤشر المقابل في برنامج الشواهد: <b>${esc(i.progCode)}</b> (رقمه في التقرير الخارجي ${esc(i.code)}).</p>` : ''}
      <div class="an-kv an-s-${i.status || 'none'}"><span>تقييم الهيئة</span><b style="color:var(--sc)">${num(i.value)} — ${i.status ? ST[i.status].ar : 'غير متاح'}${i.corrected ? ' (قيمة مؤكَّدة يدويًا)' : ''}${i.review ? ' ⚠ تحتاج مراجعة' : ''}</b>
      <span>المجال</span><b>${esc(i.domainName || '—')}</b><span>المعيار</span><b>${esc(i.stdName || '—')}</b><span>الأولوية (تحليل النظام)</span><b>${i.status ? PRIORITY[i.status] : '—'}</b><span>الصفحة في التقرير</span><b>${i.page}</b></div>
      <div class="an-auth"><h5><span class="an-badge auth">نص الهيئة</span> كما ورد في التقرير</h5><img alt="نص مقترحات التحسين من الهيئة" src="${crop(i.recCrop)}" onerror="this.parentNode.innerHTML='<div class=an-note>تعذر عرض النص المقصوص؛ راجع التقرير الأصلي.</div>'"></div>
      <h4 style="margin:12px 0 6px;font-size:.88rem">🔎 الشواهد مقابل تقييم الهيئة</h4>${evHtml}`);
  }
  function analysisNote(i) {
    const ev = i.ev, low = i.status === 'launch' || i.status === 'prep';
    if (ev.complete && low) return '<span class="an-badge">تحليل النظام</span> الشواهد مكتملة لكن تقييم الهيئة أقل من «التقدم»؛ قد يحتاج المؤشر إلى تحسين في الأداء وليس فقط استكمال الشواهد. اكتمال الشواهد لا يعني بالضرورة جودة الأداء.';
    if (!ev.complete && low) return '<span class="an-badge">تحليل النظام</span> التقييم منخفض والشواهد غير مكتملة؛ استكمال التوثيق قد يكون أحد جوانب المعالجة، مع مراجعة الأداء الفعلي.';
    if (!ev.complete && i.status === 'excellent') return '<span class="an-badge">تحليل النظام</span> تقييم متميز مع شواهد غير مكتملة؛ يُستحسن استكمال التوثيق لاستدامة المستوى.';
    if (ev.complete && i.status === 'excellent') return '<span class="an-badge">تحليل النظام</span> الشواهد مكتملة والتقييم متميز.';
    return '<span class="an-badge">تحليل النظام</span> قارن عدد الشواهد بمستوى الأداء المبيّن؛ الاكتمال لا يساوي جودة الأداء.';
  }

  function stdOrDomDetail(kind, id) {
    const M = S.model; const open = kind === 'domain' ? 'd' + id : 's' + id;
    if (kind === 'std') S.open['d' + (M.stdMap[id] ? M.stdMap[id].domainId : '')] = true;
    S.open[open] = true;
    closePanel(); render();
    const el = $('an-hier'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function reviewPanel() {
    const M = S.model;
    openPanel(`<h3>🔍 مراجعة القيم</h3><p class="an-note">القيم التالية لم تُقرأ بثقة كافية. قارن الصورة المقصوصة من التقرير بالرقم ثم صحّحه إن لزم، واضغط «حفظ». لا يُعتمد أي رقم دون موافقتك.</p>
      ${M.reviewItems.map((r, n) => `<div class="an-rvitem"><div class="t">${esc(r.label)}<small>القراءة الآلية: ${esc(r.raw || '—')}</small>${r.crop ? `<img alt="" src="${crop(r.crop)}">` : ''}</div><div><input type="number" step="0.01" min="0" max="100" data-rv="${n}" value="${r.value != null ? r.value : ''}" aria-label="القيمة الصحيحة"> %</div></div>`).join('')}
      <button class="an-btn" data-act="saverev">حفظ القيم المؤكَّدة</button>`, true);
  }
  async function saveReview() {
    const M = S.model, cur = JSON.parse(JSON.stringify(S.resp.corrections || { overall: null, domains: {}, standards: {}, indicators: {} }));
    let n = 0;
    document.querySelectorAll('[data-rv]').forEach((inp) => {
      const r = M.reviewItems[+inp.dataset.rv]; const v = parseFloat(inp.value);
      if (!Number.isFinite(v) || v < 0 || v > 100) return;
      if (r.kind === 'overall') cur.overall = v; else cur[r.kind][r.key] = v; n++;
    });
    if (!n) return toast('أدخل قيمة صحيحة بين 0 و 100', 'error');
    try {
      const r = await fetch(`${API}/api/evaluation/corrections`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cur) });
      if (!r.ok) throw new Error('save');
      await loadAll(); closePanel(); render(); toast('✅ حُفظت القيم المؤكَّدة');
    } catch { toast('⚠️ تعذر حفظ القيم', 'error'); }
  }

  function confirmDelete() {
    openPanel(`<h3>حذف التقرير؟</h3><p class="an-note">سيُحذف ملف التقرير ونتائج تحليله من البرنامج. لن يتأثر أي مؤشر أو شاهد أو إعداد آخر.</p><button class="an-btn danger" data-act="del-ok">نعم، احذف التقرير</button> <button class="an-btn ghost" data-act="close">إلغاء</button>`);
  }
  async function doDelete() {
    try { const r = await fetch(`${API}/api/evaluation`, { method: 'DELETE' }); if (!r.ok) throw new Error(); await loadAll(); closePanel(); S.phase = 'ready'; render(); toast('🗑️ حُذف التقرير'); }
    catch { toast('⚠️ تعذر حذف التقرير', 'error'); }
  }
  function viewPdf() {
    const rep = S.resp.report;
    if (typeof Viewer === 'undefined') return;
    Viewer.openSection('evaluation-report', { name: rep.filename, ext: '.pdf', bytes: rep.size, size: rep.size, modified: rep.uploadedAt, created: rep.uploadedAt });
  }

  // ── Tooltips for the map ─────────────────────────────────
  function drawTips() {
    const tip = $('an-tip'); if (!tip) return;
    root().querySelectorAll('[data-tip]').forEach((el) => {
      const show = (e) => {
        const k = el.dataset.tip; let h;
        if (k.startsWith('abs:')) h = `<b>${esc(k.slice(4))}</b>غير مشمول في هذا التقرير`;
        else { const i = S.model.inds[+k]; h = `<b>${esc(i.code || '؟')} — ${esc(i.text || 'مؤشر')}</b>${esc(i.domainName || '')}${i.stdName ? ' › ' + esc(i.stdName) : ''}<br>${num(i.value)} — ${i.status ? ST[i.status].ar : '—'}<br><span style="opacity:.75">اضغط لعرض التفاصيل ونص الهيئة</span>`; }
        tip.innerHTML = h; tip.style.opacity = 1;
        const r = el.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(window.innerWidth - 300, r.left + r.width / 2 - 140)) + 'px'; tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + 'px';
      };
      el.addEventListener('mouseenter', show); el.addEventListener('focus', show);
      el.addEventListener('mouseleave', () => { tip.style.opacity = 0; }); el.addEventListener('blur', () => { tip.style.opacity = 0; });
    });
  }

  // ── Events ───────────────────────────────────────────────
  function refreshTable() { const box = $('an-tbl-in'); if (box) { const q = $('an-q'); const had = document.activeElement === q; box.innerHTML = tableHtml(S.model); bindTable(); if (had) { const q2 = $('an-q'); q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); } } }
  function bindTable() {
    const q = $('an-q'); if (!q) return;
    q.oninput = () => { S.f.q = q.value; const t = tableBody(S.model); $('an-tb').innerHTML = t.body; $('an-cnt').textContent = `${t.n} من ${S.model.inds.length} مؤشرًا · «الأولوية» تصنيف من النظام مشتق من نسبة التقرير.`; };
    $('an-fd').onchange = (e) => { S.f.domain = e.target.value; refreshTable(); };
    $('an-fs').onchange = (e) => { S.f.status = e.target.value; refreshTable(); };
    $('an-fe').onchange = (e) => { S.f.evidence = e.target.value; refreshTable(); };
  }
  function pick() { const f = $('an-file'); if (f) { f.value = ''; f.click(); } }

  function bind() {
    const el = root();
    const f = $('an-file'); if (f) f.onchange = () => handleFile(f.files[0]);
    const dz = $('an-drop');
    if (dz) {
      dz.onclick = pick; dz.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
      ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
      dz.addEventListener('drop', (e) => handleFile(e.dataTransfer.files[0]));
    }
    bindTable(); bindPlans();
    el.onclick = (e) => {
      if (e.target.id === 'an-ov') return closePanel();
      const b = e.target.closest('[data-act]'); if (!b) return;
      const a = b.dataset.act, d = b.dataset;
      if (a === 'pick') pick();
      else if (a === 'exportpptx') exportPptx();
      else if (a === 'refresh') refreshSaved();
      else if (a === 'selfreport') openSelfReport();
      else if (a === 'selfreport-word') exportSelfReport('docx');
      else if (a === 'selfreport-pdf') exportSelfReport('pdf');
      else if (a === 'plans-pdf') exportPlansPdf();
      else if (a === 'plans-word') exportPlansDocx();
      else if (a === 'back') { S.phase = 'ready'; render(); }
      else if (a === 'viewpdf') viewPdf();
      else if (a === 'del') confirmDelete();
      else if (a === 'del-ok') doDelete();
      else if (a === 'close') closePanel();
      else if (a === 'review') reviewPanel();
      else if (a === 'saverev') saveReview();
      else if (a === 'domain') stdOrDomDetail('domain', d.id);
      else if (a === 'std') stdOrDomDetail('std', d.id);
      else if (a === 'ind') indDetail(d.id, d.ix);
      else if (a === 'evidence') { closePanel(); if (typeof execOpenIndicator === 'function') execOpenIndicator(d.id); }
      else if (a === 'tog') { S.open[d.k] = !S.open[d.k]; b.parentElement.classList.toggle('open', !!S.open[d.k]); }
      else if (a === 'status') { S.f.status = d.st; refreshTable(); const t = $('an-tbl'); if (t) t.scrollIntoView({ behavior: 'smooth' }); }
      else if (a === 'mx') { S.f.status = d.st; S.f.evidence = d.g; refreshTable(); const t = $('an-tbl'); if (t) t.scrollIntoView({ behavior: 'smooth' }); }
      else if (a === 'sort') { if (S.f.sort === d.k) S.f.dir = S.f.dir === 'asc' ? 'desc' : 'asc'; else { S.f.sort = d.k; S.f.dir = 'asc'; } refreshTable(); }
      else if (a === 'plan') planPanel(d.id);
      else if (a === 'pverify') verifyPanel();
      else if (a === 'pmode') { S.pf.mode = S.pf.mode === d.m ? '' : d.m; refreshPlans(); }
      else if (a === 'pclear') { S.pf = { q: '', domain: '', std: '', mode: '' }; refreshPlans(); }
      else if (a === 'clearf') { S.f = { q: '', domain: '', status: '', evidence: '', sort: 'value', dir: 'asc' }; refreshTable(); }
    };
    el.onkeydown = (e) => { if (e.key === 'Escape') closePanel(); };
  }

  // ── تصدير PowerPoint ─────────────────────────────────────
  const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  function exportFileName(R) {
    const d = R.report && R.report.pdfCreationDate ? String(R.report.pdfCreationDate).slice(0, 10) : '';
    return safeName(`عرض قيادي - ${schoolName()}${d ? ' - ' + d : ''}`) + '.pptx';
  }
  function expStatus(msg, kind) {
    const el = $('an-exp-status'); if (!el) return;
    el.textContent = msg || ''; el.className = 'an-exp-status' + (kind ? ' ' + kind : '');
  }
  function blobToDataUrl(blob) { return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); }); }
  async function loadCropImage(name) {
    try {
      const r = await fetch(crop(name)); if (!r.ok) return null;
      const data = await blobToDataUrl(await r.blob());
      const dim = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = rej; im.src = data; });
      return dim.w && dim.h ? { data, w: dim.w, h: dim.h } : null;
    } catch (_) { return null; }
  }
  function exportInput() {
    return { model: S.model, resp: S.resp, school: S.school, schoolName: schoolName(), targets: S.targets };
  }
  async function exportPptx() {
    if (S.exporting || S.busy) return;
    const btn = $('an-exp-btn');
    S.exporting = true; if (btn) btn.disabled = true;
    try {
      if (typeof PptxGenJS === 'undefined' || typeof AnalysisExport === 'undefined') throw fail('LIB', 'مكوّن إنشاء العروض غير متاح. أعد تشغيل البرنامج.');
      expStatus('جاري تحميل أحدث بيانات التقرير...', 'busy');
      const before = S.resp && S.resp.savedAt;
      await loadAll();                                    // دائمًا من المحفوظ حاليًا — لا نسخة قديمة في الذاكرة
      if (!S.resp || !S.resp.exists || !S.model) throw fail('NO_REPORT', 'لا يوجد تقرير محلَّل حاليًا. ارفع تقرير الهيئة أولًا.');
      const stamp = S.resp.savedAt + '|' + ((S.resp.report && S.resp.report.sha256) || '');
      if (before && before !== S.resp.savedAt) toast('ℹ️ حُدِّث التقرير؛ سيُنشأ العرض من التقرير الحالي');
      expStatus('جاري إنشاء العرض التقديمي...', 'busy'); await tick();
      const input = exportInput();
      input.images = { cycle: await loadCropImage('cycle.jpg'), schoolCard: await loadCropImage('school-card.jpg') };
      await tick();
      const pptx = AnalysisExport.make(PptxGenJS, input);
      const out = await pptx.write({ outputType: 'arraybuffer' });
      let data = new Uint8Array(out);
      if (!data.length || data[0] !== 0x50 || data[1] !== 0x4b) throw fail('BAD_FILE', 'تعذر إنشاء ملف العرض.');
      try { data = await OfficeFinalize.finalizePptx(JSZip, data); } catch (e) { console.error('[AnalysisView] PPTX finalize failed', e); throw fail('BAD_FILE', 'تعذر التحقق من سلامة ملف العرض. أعد المحاولة.'); }
      // تأكد أن التقرير لم يُستبدل أثناء الإنشاء
      const chk = await jget('/api/evaluation').catch(() => null);
      if (!chk || !chk.exists || (chk.savedAt + '|' + ((chk.report && chk.report.sha256) || '')) !== stamp) throw fail('STALE', 'تغيّر التقرير أثناء إنشاء العرض. أعد المحاولة ليُبنى العرض من التقرير الحالي.');
      expStatus('اختر مكان حفظ الملف...', 'busy');
      const name = exportFileName(S.resp);
      if (window.electronAPI && typeof window.electronAPI.saveFile === 'function') {
        const r = await window.electronAPI.saveFile({ defaultName: name, data, title: 'حفظ العرض القيادي', filters: [{ name: 'عرض PowerPoint', extensions: ['pptx'] }] });
        if (r && r.canceled) { expStatus('أُلغي الحفظ.', ''); return; }
        if (!r || r.error) throw fail('SAVE', (r && r.error) || 'تعذر حفظ الملف.');
        expStatus('✅ حُفظ العرض: ' + r.filePath, 'ok');
      } else {
        const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
        const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        expStatus('✅ تم إنشاء العرض وتنزيله: ' + name, 'ok');
      }
    } catch (err) {
      console.error('[AnalysisView] export failed', err);
      expStatus('⚠️ ' + (err && err.userCode ? err.message : 'تعذر إنشاء العرض التقديمي. حاول مرة أخرى.'), 'err');
    } finally {
      S.exporting = false; const b2 = $('an-exp-btn'); if (b2) b2.disabled = false;
    }
  }


  // ── التقرير التحليلي للتقويم الذاتي (Word / PDF) ───────────────
  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  function repStatus(msg, kind) { const el = $('an-rep-status'), el2 = $('an-rep-st2'); [el, el2].forEach((e) => { if (e) { e.textContent = msg || ''; e.className = 'an-exp-status' + (kind ? ' ' + kind : ''); } }); }
  function reportFileName(R) {
    const d = R.report && R.report.pdfCreationDate ? String(R.report.pdfCreationDate).slice(0, 10) : '';
    return safeName(`التقرير التحليلي للتقويم ${RKW()}${schoolName() ? ' - ' + schoolName() : ''}${d ? ' - ' + d : ''}`) + '.docx';
  }
  async function loadReportExtras(opt) {
    const plansOnly = !!(opt && opt.plansOnly);
    // كل ما يلزم من البيانات المحفوظة حاليًا: المستهدفات، صور من التقرير، شواهد الدليل المطابقة بالرمز. الفشل في أي منها لا يوقف الإنشاء (تُعلَّم «غير متاح»).
    const out = { targets: null, images: {}, guide: {} };
    out.targets = await jget('/api/targets').catch(() => null);
    const D = AnalysisExport._derive(S.model), P = SelfEvalReport.selectPriority(D);
    if (!plansOnly) { out.images.schoolCard = await loadCropImage('school-card.jpg'); out.images.cycle = await loadCropImage('cycle.jpg'); }
    out.images.recs = {};
    if (!plansOnly) for (const i of P) { if (i.recCrop) { const im = await loadCropImage(i.recCrop); if (im) out.images.recs[i.code] = im; } }
    for (const side of ['right', 'left']) {
      const url = S.school && S.school['logo_' + side];
      if (url) { try { const r = await fetch(url); if (r.ok) { const b = await r.blob(); const data = await blobToDataUrl(b); const dim = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = rej; im.src = data; }); const t = /png/i.test(b.type) ? 'png' : /jpe?g/i.test(b.type) ? 'jpg' : null; if (t && dim.w) out.images['logo' + (side === 'right' ? 'Right' : 'Left')] = { data, w: dim.w, h: dim.h, type: t }; } } catch (_) { /* الشعار اختياري */ } }
    }
    // رسوم قالب الخطط المرجعي (الترويسة والمخططات) تُرسم بـ Canvas؛ تعذّرها لا يوقف التصدير (تُستعمل بدائل جدولية وترويسة نصية)
    if (plansOnly && typeof ReportRefVisuals !== 'undefined') { try { out.visuals = await ReportRefVisuals.preload(); } catch (_) { out.visuals = null; } }
    if (!plansOnly && typeof EvidenceGuide !== 'undefined' && EvidenceGuide.lookup) { for (const i of P) { const g = await EvidenceGuide.lookup(i.code); if (g) out.guide[i.code] = g; } }
    return out;
  }
  // ── 🔄 تحديث: إعادة جلب الحالة المحفوظة فقط (لا تحليل ولا إنشاء تقارير ولا تعديل ملفات) ──
  function scrollers() { const out = []; for (let n = root(); n; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1) out.push([n, n.scrollTop]); return out; }
  async function refreshSaved() {
    if (S.refreshing || S.busy || S.exporting) return;
    S.refreshing = true;
    const btn = $('an-refresh'); if (btn) { btn.disabled = true; btn.textContent = '⏳ جاري التحديث...'; btn.setAttribute('aria-busy', 'true'); }
    try {
      const keep = scrollers(), y = window.scrollY;
      await loadAll();
      S.phase = 'ready'; render();
      keep.forEach(([n, t]) => { n.scrollTop = t; }); window.scrollTo(0, y);
      toast(S.resp && S.resp.exists ? '✅ تم تحديث بيانات التقرير من آخر حالة محفوظة' : 'ℹ️ لا يوجد تقرير محفوظ حاليًا', 'success');
    } catch (e) {
      console.error('[AnalysisView] refresh failed', e);
      toast('⚠️ تعذر تحديث البيانات. أبقينا العرض الحالي كما هو.', 'error');
      const b2 = $('an-refresh'); if (b2) { b2.disabled = false; b2.textContent = '🔄 تحديث'; b2.removeAttribute('aria-busy'); }
    } finally { S.refreshing = false; }
  }

  // ── معاينة المستند الفعلي داخل التطبيق ─────────────────────
  // المصدر: المستند نفسه الذي يُنزَّل (نفس مُدخل SelfEvalReport.make من نتيجة التحليل المحفوظة).
  // ① مع محرك الطباعة (البرنامج المكتبي): يُنشأ PDF حقيقي ثم تُرسم صفحاته بـ pdf.js (تخطيط الصفحات والترقيم كما في التنزيل).
  // ② بدونه: يُعرض المستند نفسه (HTML من المحتوى ذاته) داخل إطار معزول، مع تنبيه صريح بأن تخطيط الصفحات غير متاح.
  const PV = { gen: 0, doc: null, zoom: 1, pages: [], fit: 1 };
  function pvClose() {
    PV.gen++; const o = $('an-prev'); if (o) o.remove();
    if (PV.doc) { try { PDFEngine.destroyDocument(PV.doc); } catch (e) { /* ignore */ } PV.doc = null; }
    PV.pages = []; document.removeEventListener('keydown', pvKey, true); S.previewing = false;
    const b = $('an-rep-btn'); if (b) { b.disabled = false; b.focus(); }
  }
  function pvKey(e) { if (e.key === 'Escape') { e.stopPropagation(); pvClose(); } }
  function pvStatus(msg, kind) { const el = $('an-prev-st'); if (el) { el.textContent = msg || ''; el.className = 'an-prev-st' + (kind ? ' ' + kind : ''); } }
  function pvMessage(title, text) {
    const body = $('an-prev-body'); if (!body) return;
    body.innerHTML = `<div class="an-prev-msg"><h3>${esc(title)}</h3><p>${esc(text)}</p><button class="an-btn" data-pv="close">إغلاق</button></div>`;
    ['an-prev-nav'].forEach((i) => { const e = $(i); if (e) e.hidden = true; });
  }
  function pvCurrent() {
    const body = $('an-prev-body'); if (!body || !PV.pages.length) return 1;
    const top = body.getBoundingClientRect().top + body.clientHeight * 0.3; let cur = 1;
    PV.pages.forEach((p, i) => { if (p.el.getBoundingClientRect().top <= top) cur = i + 1; });
    return cur;
  }
  function pvUpdateCounter() { const n = pvCurrent(), inp = $('an-prev-n'); if (inp && document.activeElement !== inp) inp.value = n; const t = $('an-prev-total'); if (t) t.textContent = PV.pages.length; const pb = $('an-prev-prev'), nb = $('an-prev-next'); if (pb) pb.disabled = n <= 1; if (nb) nb.disabled = n >= PV.pages.length; }
  function pvGo(n) { n = Math.max(1, Math.min(PV.pages.length, parseInt(n, 10) || 1)); const p = PV.pages[n - 1]; if (p) p.el.scrollIntoView({ block: 'start' }); pvUpdateCounter(); }
  function pvApplyZoom() {
    PV.pages.forEach((p) => { p.el.style.width = Math.round(p.w * PV.fit * PV.zoom) + 'px'; });
    const z = $('an-prev-zoom'); if (z) z.textContent = Math.round(PV.zoom * 100) + '%';
  }
  async function pvRenderPdf(bytes, gen) {
    const body = $('an-prev-body'); body.innerHTML = '';
    const doc = await PDFEngine.openDocument({ data: bytes.slice().buffer });
    if (gen !== PV.gen) { PDFEngine.destroyDocument(doc); return; }
    PV.doc = doc; PV.pages = [];
    const avail = Math.max(280, Math.min(body.clientWidth - 32, 980));
    const vps = [];
    for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i); vps.push([pg, pg.getViewport({ scale: 1 })]); if (gen !== PV.gen) return; }
    PV.fit = avail / vps[0][1].width; PV.zoom = 1;
    vps.forEach(([pg, vp], i) => {
      const el = document.createElement('div'); el.className = 'an-prev-pg'; el.dataset.page = i + 1;
      el.style.aspectRatio = vp.width + ' / ' + vp.height; el.setAttribute('aria-label', 'صفحة ' + (i + 1));
      body.appendChild(el); PV.pages.push({ el, w: vp.width, pg, vp });
    });
    pvApplyZoom(); const nav = $('an-prev-nav'); if (nav) nav.hidden = false; pvUpdateCounter();
    body.onscroll = pvUpdateCounter;
    for (let i = 0; i < PV.pages.length; i++) {
      if (gen !== PV.gen) return;
      const { pg, vp, el } = PV.pages[i], sc = Math.min(2, Math.max(1, (window.devicePixelRatio || 1))) * 1.35 * PV.fit;
      const cv = document.createElement('canvas'), v2 = pg.getViewport({ scale: sc });
      await PDFEngine.renderPageToCanvas(pg, cv, v2, { outputScale: 1 }).promise;
      if (gen !== PV.gen) return;
      cv.style.width = '100%'; cv.style.height = 'auto'; el.appendChild(cv); void vp;
      pvStatus('تم عرض ' + (i + 1) + ' من ' + PV.pages.length + ' صفحة', '');
    }
    pvStatus('', '');
  }
  function pvRenderHtml(html, warn) {
    const body = $('an-prev-body'); body.innerHTML = '';
    if (warn) { const w = document.createElement('div'); w.className = 'an-prev-warn'; w.textContent = warn; body.appendChild(w); }
    const fr = document.createElement('iframe'); fr.className = 'an-prev-frame'; fr.title = 'معاينة التقرير التحليلي للتقويم ' + RKW();
    fr.setAttribute('sandbox', ''); fr.srcdoc = html; body.appendChild(fr);
    const nav = $('an-prev-nav'); if (nav) nav.hidden = true; pvStatus('', '');
  }
  async function openSelfReport() {
    if (S.exporting || S.busy || S.previewing) return;
    S.previewing = true; const gen = ++PV.gen;
    const bt = $('an-rep-btn'); if (bt) bt.disabled = true;
    const ov = document.createElement('div'); ov.id = 'an-prev'; ov.className = 'an-prev'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'معاينة التقرير التحليلي للتقويم ' + RKW());
    ov.innerHTML = `<div class="an-prev-bar"><b class="an-prev-t">👁 معاينة التقرير التحليلي للتقويم ${RKW()}</b>
      <span class="an-prev-nav" id="an-prev-nav" hidden><button class="an-btn ghost sm" id="an-prev-prev" data-pv="prev" aria-label="الصفحة السابقة">‹</button><input id="an-prev-n" type="number" min="1" value="1" aria-label="رقم الصفحة"> / <span id="an-prev-total">—</span><button class="an-btn ghost sm" id="an-prev-next" data-pv="next" aria-label="الصفحة التالية">›</button>
      <button class="an-btn ghost sm" data-pv="zout" aria-label="تصغير">−</button><span id="an-prev-zoom">100%</span><button class="an-btn ghost sm" data-pv="zin" aria-label="تكبير">+</button></span>
      <span class="an-prev-st" id="an-prev-st" role="status" aria-live="polite"></span>
      <button class="an-btn sm" data-pv="close" aria-label="إغلاق المعاينة">✕ إغلاق</button></div>
      <div class="an-prev-body" id="an-prev-body"><div class="an-prev-msg"><p>جاري تجهيز المستند...</p></div></div>`;
    ov.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pv]'); if (!b) return; const a = b.dataset.pv;
      if (a === 'close') pvClose(); else if (a === 'prev') pvGo(pvCurrent() - 1); else if (a === 'next') pvGo(pvCurrent() + 1);
      else if (a === 'zin') { PV.zoom = Math.min(2.5, Math.round((PV.zoom + 0.25) * 100) / 100); pvApplyZoom(); }
      else if (a === 'zout') { PV.zoom = Math.max(0.5, Math.round((PV.zoom - 0.25) * 100) / 100); pvApplyZoom(); }
    });
    ov.addEventListener('change', (e) => { if (e.target.id === 'an-prev-n') pvGo(e.target.value); });
    document.body.appendChild(ov); document.addEventListener('keydown', pvKey, true);
    const alive = () => gen === PV.gen;
    try {
      await loadAll();
      if (!alive()) return;
      if (!S.resp || !S.resp.exists || !S.model || !S.model.usable.length) return pvMessage('لا يوجد مستند للمعاينة', 'لا توجد نتيجة تحليل صالحة حاليًا. ارفع تقرير الهيئة وحلّله أولًا؛ لن يُعرض مستند فارغ أو مضلل.');
      if (typeof SelfEvalReport === 'undefined' || typeof AnalysisExport === 'undefined' || typeof SelfEvalHtml === 'undefined') return pvMessage('تعذرت المعاينة', 'مكوّن إنشاء التقرير غير متاح. أعد تشغيل البرنامج.');
      pvStatus('جاري جمع بيانات التقرير...', 'busy');
      const extras = await loadReportExtras(); if (!alive()) return;
      const input = Object.assign(exportInput(), { targets: extras.targets, images: extras.images, guide: extras.guide, now: new Date().toISOString() });
      const api = window.electronAPI;
      const printer = api && typeof api.printReportToPdf === 'function' ? async (html) => {
        const r = await api.printReportToPdf(html);
        if (!r || r.error || !r.data) throw fail('PRINT', (r && r.error) || 'تعذر إنشاء PDF من محرك الطباعة.');
        return new Uint8Array(r.data);
      } : null;
      if (printer) {
        try {
          pvStatus('جاري إنشاء صفحات المستند...', 'busy');
          const out = await SelfEvalPdf.generate(input, printer, PDFEngine, (m) => { if (alive()) pvStatus(m, 'busy'); });
          if (!alive()) return;
          return await pvRenderPdf(out.data, gen);
        } catch (err) {
          console.error('[AnalysisView] preview pdf failed', err && err.stage, err);
          if (!alive()) return;
          const built = SelfEvalHtml.build(input, {});
          if (built.unknown.length) return pvMessage('تعذرت المعاينة', 'تعذر تنسيق جزء من التقرير للعرض.');
          return pvRenderHtml(built.html, 'تعذر إنشاء صفحات PDF للمعاينة (' + (err && err.userCode ? err.message : 'خطأ في محرك الطباعة') + '). يُعرض المستند نفسه بتخطيط الشاشة بدل تخطيط الصفحات.');
        }
      }
      const built = SelfEvalHtml.build(input, {});
      if (built.unknown.length) return pvMessage('تعذرت المعاينة', 'تعذر تنسيق جزء من التقرير للعرض.');
      pvRenderHtml(built.html, 'محرك الطباعة غير متاح في هذا العرض، لذلك يُعرض المستند نفسه بتخطيط الشاشة (دون ترقيم صفحات PDF).');
    } catch (e) {
      console.error('[AnalysisView] preview failed', e);
      if (alive()) pvMessage('تعذرت المعاينة', 'تعذر تجهيز المستند للمعاينة. أعد المحاولة، ويمكنك تحميل التقرير بصيغة Word أو PDF.');
    }
  }
  const PDF_MIME = 'application/pdf';
  function setRepBusy(on) { ['an-rep-word', 'an-rep-pdf', 'an-rep-go-word', 'an-rep-go-pdf', 'an-pl-pdf', 'an-pl-word'].forEach((id) => { const b = $(id); if (b) b.disabled = on; }); }
  async function deliver(data, name, mime, title, filterName, ext, say) {
    say = say || repStatus;
    if (window.electronAPI && typeof window.electronAPI.saveFile === 'function') {
      const r = await window.electronAPI.saveFile({ defaultName: name, data, title, filters: [{ name: filterName, extensions: [ext] }] });
      if (r && r.canceled) { say('أُلغي الحفظ.', ''); return false; }
      if (!r || r.error) throw fail('SAVE', (r && r.error) || 'تعذر حفظ الملف.');
      say('✅ حُفظ التقرير: ' + r.filePath, 'ok');
    } else {
      const url = URL.createObjectURL(new Blob([data], { type: mime }));
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      say('✅ تم إنشاء التقرير وتنزيله: ' + name, 'ok');
    }
    return true;
  }
  // الصيغتان تُبنيان من المُدخل نفسه (نتيجة التحليل المحفوظة + الموارد) ومحتوى واحد (SelfEvalReport.make).
  async function exportSelfReport(fmt) {
    if (S.exporting || S.busy) return;
    fmt = fmt === 'pdf' ? 'pdf' : 'docx';
    const isPdf = fmt === 'pdf';
    S.exporting = true; setRepBusy(true);
    try {
      if (typeof SelfEvalReport === 'undefined' || typeof AnalysisExport === 'undefined' || (!isPdf && typeof docx === 'undefined')) throw fail('LIB', 'مكوّن إنشاء التقرير غير متاح. أعد تشغيل البرنامج.');
      repStatus('جاري تحميل أحدث نتيجة تحليل...', 'busy');
      await loadAll();
      if (!S.resp || !S.resp.exists || !S.model || !S.model.usable.length) throw fail('NO_REPORT', 'لا توجد نتيجة تحليل صالحة. حلّل تقرير الهيئة أولًا.');
      const stamp = S.resp.savedAt + '|' + ((S.resp.report && S.resp.report.sha256) || '');
      repStatus('جاري جمع البيانات المرتبطة (المستهدفات، الشواهد، صور التقرير)...', 'busy'); await tick();
      const extras = await loadReportExtras();
      const input = Object.assign(exportInput(), { targets: extras.targets, images: extras.images, guide: extras.guide, now: new Date().toISOString() });
      let data, mime, title, filterName, ext, name;
      if (!isPdf) {
        repStatus('جاري إنشاء مستند Word...', 'busy'); await tick();
        const built = SelfEvalReport.make(docx, input);
        const blob = await docx.Packer.toBlob(built.document);
        data = new Uint8Array(await blob.arrayBuffer());
        if (!data.length || data[0] !== 0x50 || data[1] !== 0x4b) throw fail('BAD_FILE', 'تعذر إنشاء ملف التقرير.');
        repStatus('جاري إنهاء ملف Word وفحص سلامته...', 'busy'); await tick();
        try { data = await OfficeFinalize.finalize(JSZip, data); } catch (e) { console.error('[AnalysisView] DOCX finalize failed', e); throw fail('BAD_FILE', 'تعذر إنهاء ملف Word بصورة سليمة.'); }
        mime = DOCX_MIME; title = 'حفظ التقرير التحليلي للتقويم ' + RKW() + ' (Word)'; filterName = 'مستند Word'; ext = 'docx';
      } else {
        const api = window.electronAPI;
        const printer = api && typeof api.printReportToPdf === 'function' ? async (html) => {
          const r = await api.printReportToPdf(html);
          if (!r || r.error || !r.data) throw fail('PRINT', (r && r.error) || 'تعذر إنشاء PDF من محرك الطباعة.');
          return new Uint8Array(r.data);
        } : null;
        const out = await SelfEvalPdf.generate(input, printer, PDFEngine, (m) => { repStatus(m, 'busy'); });
        data = out.data; mime = PDF_MIME; title = 'حفظ التقرير التحليلي للتقويم ' + RKW() + ' (PDF)'; filterName = 'ملف PDF'; ext = 'pdf';
        S.lastPdf = { pages: out.pages, tocNumbered: out.tocNumbered };
      }
      const chk = await jget('/api/evaluation').catch(() => null);
      if (!chk || !chk.exists || (chk.savedAt + '|' + ((chk.report && chk.report.sha256) || '')) !== stamp) throw fail('STALE', 'تغيّر التقرير المحلَّل أثناء الإنشاء. أعد المحاولة ليُبنى من التقرير الحالي.');
      name = reportFileName(S.resp).replace(/\.docx$/, '.' + ext);
      repStatus('اختر مكان حفظ الملف...', 'busy');
      if (!(await deliver(data, name, mime, title, filterName, ext))) return;
      const s1 = $('an-rep-status'); if (s1) { s1.textContent = '✅ ' + name; s1.className = 'an-exp-status ok'; }
    } catch (err) {
      console.error('[AnalysisView] self-report failed', isPdf ? 'PDF' : 'DOCX', 'stage=' + (err && err.stage), err && err.diag ? JSON.stringify(err.diag) : '', err);
      S.lastReportError = { fmt, stage: err && err.stage || null, code: err && err.userCode || null, diag: err && err.diag || null, at: new Date().toISOString() };
      const base = err && err.userCode ? err.message : (isPdf ? 'تعذر إنشاء PDF.' : 'تعذر إنشاء التقرير.') + ' حاول مرة أخرى.';
      repStatus('⚠️ ' + base + (isPdf && err && err.stage ? ' (رمز: PDF-' + String(err.stage).toUpperCase() + ')' : '') + (isPdf && err && err.userCode !== 'STALE' && err.userCode !== 'NO_REPORT' ? ' يمكنك تحميل نسخة Word بدلًا منه.' : ''), 'err');
    } finally {
      S.exporting = false; setRepBusy(false);
    }
  }

  // ── 📋 ملفا «خطط تحسين المؤشرات» PDF وWord: مستقلان عن التقرير التحليلي، يُبنيان حيًّا من خطط المؤشرات المنطبقة على نوع المدرسة ومرحلتها،
  //    وبالمحتوى نفسه (SelfEvalReport.makePlans). الدرجات والمستهدفات من تقرير الهيئة المحفوظ ومستهدفات المدرسة فقط. ──
  function plansStatus(msg, kind) { const el = $('an-pl-status'); if (el) { el.textContent = msg || ''; el.className = 'an-exp-status' + (kind ? ' ' + kind : ''); } }
  function plansFileName(ext) { return safeName('خطط تحسين المؤشرات' + (schoolName() ? ' - ' + schoolName() : '')) + '.' + (ext || 'pdf'); }
  const planStamp = (r) => r.savedAt + '|' + ((r.report && r.report.sha256) || '') + '|' + (r.currentSchoolType || '') + '|' + (r.currentSchoolStage || '');
  /** يحمّل أحدث نتيجة ويتحقق من صلاحيتها للتصدير؛ يعيد ختمًا لكشف تغيّر التقرير/النوع/المرحلة أثناء الإنشاء. */
  async function plansPrecheck() {
    plansStatus('جاري تحميل أحدث نتيجة تحليل...', 'busy');
    await loadAll();
    if (!S.resp || !S.resp.exists || !S.model || !S.model.usable.length) throw fail('NO_REPORT', 'لا توجد نتيجة تحليل صالحة. حلّل تقرير الهيئة أولًا.');
    if (!S.plans || !S.plans.supported) throw fail('UNSUPPORTED', (S.plans && S.plans.notes && S.plans.notes[0]) || 'خطط التحسين غير متاحة لنوع المدرسة الحالي.');
    return planStamp(S.resp);
  }
  async function plansStaleCheck(stamp) {
    const chk = await jget('/api/evaluation').catch(() => null);
    if (!chk || !chk.exists || planStamp(chk) !== stamp) throw fail('STALE', 'تغيّر التقرير المحلَّل أو نوع المدرسة أو مرحلتها أثناء الإنشاء. أعد المحاولة ليُبنى الملف من الحالة الحالية.');
  }
  function plansPrinter() {
    const api = window.electronAPI;
    return api && typeof api.printReportToPdf === 'function' ? async (html) => {
      const r = await api.printReportToPdf(html);
      if (!r || r.error || !r.data) throw fail('PRINT', (r && r.error) || 'تعذر إنشاء PDF من محرك الطباعة.');
      return new Uint8Array(r.data);
    } : null;
  }
  async function plansInput() {
    const extras = await loadReportExtras({ plansOnly: true });
    return Object.assign(exportInput(), { targets: extras.targets, images: extras.images, guide: {}, visuals: extras.visuals || null, now: new Date().toISOString() });
  }
  function plansCountCheck(codes) {
    const want = S.plans.verify.listed;
    const got = codes ? codes.length : -1;
    if (got !== want || new Set(codes).size !== want) throw fail('COUNT', 'عدد الخطط في الملف لا يطابق عدد المؤشرات المنطبقة. لم يُحفظ الملف.');
    return got;
  }
  async function exportPlansDocx() {
    if (S.exporting || S.busy) return;
    S.exporting = true; setRepBusy(true);
    try {
      if (typeof SelfEvalReport === 'undefined' || typeof ImprovementPlans === 'undefined' || typeof docx === 'undefined') throw fail('LIB', 'مكوّن إنشاء خطط التحسين غير متاح. أعد تشغيل البرنامج.');
      const stamp = await plansPrecheck();
      plansStatus('جاري جمع البيانات المرتبطة (المستهدفات والشعارات)...', 'busy'); await tick();
      const input = await plansInput();
      plansStatus('جاري إنشاء مستند Word...', 'busy'); await tick();
      const built = SelfEvalReport.makePlans(docx, input);
      const got = plansCountCheck(built.summary && built.summary.planCodes);
      const blob = await docx.Packer.toBlob(built.document);
      let data = new Uint8Array(await blob.arrayBuffer());
      if (!data.length || data[0] !== 0x50 || data[1] !== 0x4b) throw fail('BAD_FILE', 'تعذر إنشاء ملف خطط التحسين.');
      plansStatus('جاري إنهاء ملف Word وفحص سلامته...', 'busy'); await tick();
      try { data = await OfficeFinalize.finalize(JSZip, data, { tocSizes: [26, 24, 22] }); } catch (e) { console.error('[AnalysisView] plans DOCX finalize failed', e); throw fail('BAD_FILE', 'تعذر إنهاء ملف Word بصورة سليمة.'); }
      await plansStaleCheck(stamp);
      const name = plansFileName('docx');
      plansStatus('اختر مكان حفظ الملف...', 'busy');
      S.lastPlansDocx = { plans: got, bytes: data.length };
      if (!(await deliver(data, name, DOCX_MIME, 'حفظ خطط تحسين المؤشرات (Word)', 'مستند Word', 'docx', plansStatus))) { plansStatus('', ''); return; }
      plansStatus(`✅ ${name} — ${got} خطة`, 'ok');
    } catch (err) {
      console.error('[AnalysisView] plans DOCX failed', 'stage=' + (err && err.stage), err && err.diag ? JSON.stringify(err.diag) : '', err);
      const base = err && err.userCode ? err.message : 'تعذر إنشاء ملف خطط التحسين. حاول مرة أخرى.';
      plansStatus('⚠️ ' + base, 'err');
    } finally {
      S.exporting = false; setRepBusy(false);
    }
  }
  async function exportPlansPdf() {
    if (S.exporting || S.busy) return;
    S.exporting = true; setRepBusy(true);
    try {
      if (typeof SelfEvalReport === 'undefined' || typeof SelfEvalPdf === 'undefined' || typeof ImprovementPlans === 'undefined') throw fail('LIB', 'مكوّن إنشاء خطط التحسين غير متاح. أعد تشغيل البرنامج.');
      const stamp = await plansPrecheck();
      plansStatus('جاري جمع البيانات المرتبطة (المستهدفات والشعارات)...', 'busy'); await tick();
      const input = await plansInput();
      const out = await SelfEvalPdf.generate(input, plansPrinter(), PDFEngine, (m) => { plansStatus(m, 'busy'); }, SelfEvalReport.makePlans);
      const got = plansCountCheck(out.summary && out.summary.planCodes);
      await plansStaleCheck(stamp);
      const name = plansFileName('pdf');
      plansStatus('اختر مكان حفظ الملف...', 'busy');
      S.lastPlansPdf = { pages: out.pages, plans: got };
      if (!(await deliver(out.data, name, PDF_MIME, 'حفظ خطط تحسين المؤشرات (PDF)', 'ملف PDF', 'pdf', plansStatus))) { plansStatus('', ''); return; }
      plansStatus(`✅ ${name} — ${got} خطة`, 'ok');
    } catch (err) {
      console.error('[AnalysisView] plans PDF failed', 'stage=' + (err && err.stage), err && err.diag ? JSON.stringify(err.diag) : '', err);
      const base = err && err.userCode ? err.message : 'تعذر إنشاء ملف خطط التحسين. حاول مرة أخرى.';
      plansStatus('⚠️ ' + base + (err && err.stage && err.userCode !== 'COUNT' ? ' (رمز: PDF-' + String(err.stage).toUpperCase() + ')' : ''), 'err');
    } finally {
      S.exporting = false; setRepBusy(false);
    }
  }

  // ── Public ───────────────────────────────────────────────
  async function show() {
    if (S.busy) { render(); return; }
    S.phase = 'loading'; render();
    try { await loadAll(); S.phase = 'ready'; }
    catch (e) { console.error('[AnalysisView]', e); S.phase = 'error'; S.error = 'تعذر تحميل بيانات التحليل من البرنامج.'; }
    render();
  }
  return { show, _test: { exportInput, exportFileName, reportFileName, openSelfReport, state: () => S } };
})();

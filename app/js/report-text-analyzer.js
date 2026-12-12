/* ════════════════════════════════════════════════════════════
   REPORT TEXT ANALYZER — «التحليل وخطة التحسين» (تقارير الهيئة النصية)
   ────────────────────────────────────────────────────────────
   يقرأ «تقرير التقويم المدرسي» (الخارجي، وأي تقرير للهيئة بالبنية نفسها) من طبقة النص
   والرسم الموجودة داخل ملف PDF (pdf.js: عناصر نصية بإحداثياتها + مستطيلات التعبئة الملوّنة)،
   ويُخرج بيانات بالشكل نفسه الذي يُخرجه ReportAnalyzer (التقرير الذاتي المصوَّر) كي يعمل
   بقية القسم (العرض، الحفظ، التصحيحات، الخطط، التصدير) دون أي تفريع.

   بنية التقرير الخارجي كما قُرئت من ملف الهيئة الفعلي:
     • صفحة «بطاقة التقويم المدرسي»: بيانات المدرسة، النسبة العامة (العداد)، أعمدة المجالات،
       وبطاقات المعايير (بطاقة لكل مجال، أعمدتها المعايير)؛ فوق كل عمود نسبته ولونه = حالته.
     • صفحات «الأداء التفصيلي»: لكل مؤشر شريط (رقم المؤشر + نصه) تليه خلية ملوّنة بالحالة فيها
       النسبة واسم الحالة ونص «مقترحات التحسين» من الهيئة. قد تنفصل الخلية عن شريطها بفاصل صفحة.
     • رقم المؤشر يُطبع بترتيب بصري معكوس (1-1-2-1 تعني المؤشر 1-2-1-1) — يُعكس هنا ويُتحقق منه
       بمطابقته لبنية المؤشرات المعتمدة في البرنامج (CODE_NOT_IN_STRUCTURE).

   لا يُخمَّن أي رقم: ما لا يُقرأ بوضوح يُعلَّم «يحتاج مراجعة» أو يُترك فارغًا، والتحقق المتقاطع
   (لون الخلية مقابل النسبة، نسبة المعيار مقابل متوسط مؤشراته) نفسه المطبَّق على التقرير الذاتي.

   المدخل: صفحات بسيطة {page,w,h,items:[{str,x,y(من الأعلى),w,h}],fills:[{x0,x1,y0,y1,c}]}
   فلا اعتماد على DOM، ويُختبر في Node (scripts/report-text-analyzer-test.js).
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReportTextAnalyzer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── مفردات الحالة (نفس حدود ReportAnalyzer ولون الهيئة في التقرير الخارجي) ──
  const STATUS_ORDER = ['excellent', 'progress', 'launch', 'prep'];
  const STATUS_AR = { excellent: 'التميز', progress: 'التقدم', launch: 'الانطلاق', prep: 'التهيئة' };
  const STATUS_RGB = { excellent: [0, 176, 80], progress: [66, 105, 184], launch: [244, 159, 81], prep: [210, 35, 42] };
  const AR_TO_STATUS = { 'التميز': 'excellent', 'التقدم': 'progress', 'الانطلاق': 'launch', 'التهيئة': 'prep' };
  function statusForValue(v) { return v >= 90 ? 'excellent' : v >= 75 ? 'progress' : v >= 50 ? 'launch' : 'prep'; }
  function hexRgb(h) { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return null; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  // صيغة 2026 (v2) تستعمل ألوانًا أخرى لنفس الحالات الأربع؛ لا تُعتمد إلا عند طلبها صراحةً (v2=true) كي لا يتغير سلوك الصيغة القديمة.
  const STATUS_RGB2 = { excellent: [7, 148, 85], progress: [21, 112, 239], launch: [220, 104, 3], prep: [217, 45, 32] };
  function statusOfColor(hex, v2) {
    const c = hexRgb(hex); if (!c) return null;
    let best = null, bd = 60;
    for (const pal of (v2 ? [STATUS_RGB, STATUS_RGB2] : [STATUS_RGB])) {
      for (const k of STATUS_ORDER) { const s = pal[k], d = Math.abs(c[0] - s[0]) + Math.abs(c[1] - s[1]) + Math.abs(c[2] - s[2]); if (d < bd) { bd = d; best = k; } }
    }
    return best;
  }

  // ── تطبيع النص العربي: أشكال العرض → حروف، حذف التطويل والتشكيل وعلامات الاتجاه ──
  function norm(s) {
    return String(s == null ? '' : s).normalize('NFKC')
      .replace(/[ـً-ٰٟ​-‏‪-‮⁦-⁩﻿]/g, '')
      .replace(/\s+/g, ' ').trim();
  }
  const PCT_RE = /^%?\s*(\d{1,3}(?:\.\d+)?)\s*%?$/;
  function parsePct(t) { const m = PCT_RE.exec(norm(t)); if (!m) return null; const v = Number(m[1]); return v >= 0 && v <= 100 ? v : null; }
  const CODE_RE = /^(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{1,2})$/;
  /** الرقم يُطبع بترتيب بصري معكوس: 1-1-2-1 ← المؤشر 1-2-1-1 */
  function parseCode(t) { const m = CODE_RE.exec(norm(t)); return m ? [m[4], m[3], m[2], m[1]].join('-') : null; }

  const cx = (i) => i.x + i.w / 2;
  const inRect = (i, r, padX, padY) => cx(i) >= r.x0 - (padX || 0) && cx(i) <= r.x1 + (padX || 0) && i.y >= r.y0 - (padY || 0) && i.y <= r.y1 + (padY || 0);

  /** نص منطقة بترتيب القراءة العربي: أسطر من الأعلى، وكلمات كل سطر من اليمين. */
  function textIn(page, rect, o) {
    o = o || {};
    const its = page.items.filter((i) => inRect(i, rect, o.padX, o.padY)).map((i) => {
      const raw = String(i.str == null ? '' : i.str);
      const t = /^ـ+$/.test(raw) ? 'ـ' : norm(raw);   // سلسلة تطويل وحدها = شرطة الاسم «ـ»
      return { t, x: i.x, y: i.y, w: i.w };
    }).filter((i) => i.t);
    its.sort((a, b) => a.y - b.y);
    const lines = [];
    for (const it of its) {
      const L = lines.find((l) => Math.abs(l.y - it.y) <= 3.5);
      if (L) L.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    return lines.sort((a, b) => a.y - b.y).map((l) => l.items.sort((a, b) => b.x - a.x).map((i) => i.t).join(' ')).join(o.lineSep == null ? ' ' : o.lineSep).replace(/\s+/g, ' ').trim();
  }

  // ── رسم الصفحة: مستطيلات التعبئة الملوّنة (لون الخلية = حالة المؤشر) ──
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
        if (out.length >= 1500) break;
      }
    }
    return out.map((r) => ({ x0: Math.round(r.x0 * 10) / 10, x1: Math.round(r.x1 * 10) / 10, y0: Math.round(r.y0 * 10) / 10, y1: Math.round(r.y1 * 10) / 10, c: r.c }));
  }

  /** صفحة pdf.js → صفحة بسيطة (y من أعلى الصفحة). الألوان اختيارية في الواجهة لكنها لازمة لهذا القارئ. */
  async function extractPage(pg, OPS, pageNo) {
    const vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
    const items = tc.items.filter((i) => i.str !== undefined && i.str !== '').map((i) => ({ str: i.str, x: i.transform[4], y: vp.height - i.transform[5], w: i.width, h: i.height }));
    let fills = [];
    try { if (OPS) fills = collectFills(await pg.getOperatorList(), OPS, vp.height); } catch (_) { fills = []; }
    return { page: pageNo, w: vp.width, h: vp.height, items, fills };
  }

  // ── التعرّف على نوع التقرير ──
  /** { hasText, type: 'external'|'self'|null, layout: 'v1'|'v2' }؛ type=null ← لا يُعالج هنا (صورة/ملف آخر).
   *  v1 = صيغة 2025 (غلاف «التقويم الخارجي» وبطاقة واحدة)، v2 = صيغة 2026 («تقرير التقويم المدرسي - الخارجي» بلا غلاف، الحروف منفصلة). */
  function detect(pages) {
    const chars = pages.reduce((a, p) => a + p.items.reduce((b, i) => b + norm(i.str).replace(/\s/g, '').length, 0), 0);
    if (chars < 400) return { hasText: chars > 0, type: null, chars };
    const head = pages.slice(0, 3).map((p) => textIn(p, { x0: -1e4, x1: 1e4, y0: -1e4, y1: 1e4 })).join(' ');
    const has = (s) => head.includes(s);
    const cells = pages.reduce((a, p) => a + p.fills.filter((f) => statusOfColor(f.c) && f.x1 - f.x0 > 60 && f.y1 - f.y0 > 30).length, 0);
    let type = null, layout = 'v1';
    if (has('تقرير التقويم المدرسي') || has('التقويم المدرسي')) {
      if (has('التقويم الخارجي')) type = 'external';
      else if (has('التقويم الذاتي')) type = 'self';
    }
    if (!type && v2Recognized(pages)) { type = 'external'; layout = 'v2'; }
    return { hasText: true, type, layout, chars, statusCells: cells };
  }
  /** الصيغة المستعملة في التحليل: v1 ما لم يثبت أنها صيغة 2026. */
  function layoutOf(pages) {
    const head = pages.slice(0, 3).map((p) => textIn(p, { x0: -1e4, x1: 1e4, y0: -1e4, y1: 1e4 })).join(' ');
    if (head.includes('التقويم الخارجي') || head.includes('التقويم الذاتي')) return 'v1';
    return v2Recognized(pages) ? 'v2' : 'v1';
  }

  // ── البنية الهندسية ──
  const isCell = (f) => !!statusOfColor(f.c) && f.x1 - f.x0 >= 60 && f.x1 - f.x0 <= 130 && f.y1 - f.y0 >= 30;
  const isBar = (f) => !!statusOfColor(f.c) && f.x1 - f.x0 >= 6 && f.x1 - f.x0 <= 45 && f.y1 - f.y0 >= 14;
  const isCard = (f) => f.x1 - f.x0 >= 150 && f.x1 - f.x0 <= 340 && f.y1 - f.y0 >= 100 && f.y1 - f.y0 <= 240;

  /** ملصق النسبة فوق عمود: أقرب نص نسبة فوق العمود ومتمركز عليه. */
  function labelAbove(page, bar, used) {
    const bc = (bar.x0 + bar.x1) / 2;
    const c = page.items.filter((i) => !used.has(i) && parsePct(i.str) != null && /%/.test(norm(i.str)) && Math.abs(cx(i) - bc) <= 16 && i.y <= bar.y0 + 3 && i.y >= bar.y0 - 45);
    c.sort((a, b) => Math.abs(a.y - (bar.y0 - 6)) - Math.abs(b.y - (bar.y0 - 6)));
    return c[0] || null;
  }
  const fracRegion = (page, pageIdx, x0, y0, x1, y1) => ({ page: pageIdx, x: Math.max(0, x0 / page.w), y: Math.max(0, y0 / page.h), w: Math.max(0.005, (x1 - x0) / page.w), h: Math.max(0.005, (y1 - y0) / page.h) });

  function readItem(page, pageIdx, bar, used, cropKey) {
    const lab = labelAbove(page, bar, used);
    if (lab) used.add(lab);
    const out = { colorStatus: statusOfColor(bar.c), valueRaw: lab ? norm(lab.str) : '', value: lab ? parsePct(lab.str) : null, issues: [], cropKey,
      labelRegion: lab ? fracRegion(page, pageIdx, Math.min(lab.x, bar.x0) - 14, lab.y - (lab.h || 9) - 3, Math.max(lab.x + lab.w, bar.x1) + 14, bar.y0 + 3) : fracRegion(page, pageIdx, bar.x0 - 14, bar.y0 - 24, bar.x1 + 14, bar.y0 + 3) };
    if (out.value == null) out.issues.push('VALUE_UNREADABLE');
    else if (statusForValue(out.value) !== out.colorStatus) out.issues.push('BAND_MISMATCH');
    return out;
  }

  // ════════ التحليل الكامل ════════
  function analyze(pages, opts) {
    opts = opts || {};
    if ((opts.layout || layoutOf(pages)) === 'v2') return analyzeV2(pages, opts);
    const issues = [];
    const addIssue = (level, code, msg, ref) => issues.push({ level, code, msg, ref: ref || null });
    const out = { version: 1, sourceKind: 'text', reportType: opts.reportType || null, pageCount: pages.length, overall: null, domains: [], standards: [], indicators: [], regions: {}, issues, external: {} };
    const jobs = [];

    // 1) المؤشرات: شريط (رمز + نص) ثم خلية ملوّنة (نسبة + حالة + مقترحات) — بالتسلسل عبر الصفحات
    const seq = [];
    pages.forEach((p, pi) => {
      const cells = p.fills.filter(isCell);
      if (cells.length) {
        const xs = cells.map((c) => c.x0).sort((a, b) => a - b), x0 = xs[(xs.length / 2) | 0];
        const col = cells.filter((c) => Math.abs(c.x0 - x0) < 6);
        for (const c of col) {
          const inner = p.items.filter((i) => inRect(i, c, 2, 1));
          const pctItem = inner.find((i) => /%/.test(norm(i.str)) && parsePct(i.str) != null);
          if (!pctItem) continue;
          const word = inner.map((i) => norm(i.str)).find((t) => AR_TO_STATUS[t]);
          seq.push({ kind: 'cell', pi, y: c.y0, cell: c, pctItem, word: word || null, col: [c.x0, c.x1] });
        }
        const bandL = x0 - 8, bandR = Math.max(...col.map((c) => c.x1)) + 8;
        p.items.forEach((i) => { const code = parseCode(i.str); if (code && cx(i) >= bandL && cx(i) <= bandR) seq.push({ kind: 'code', pi, y: i.y, code, item: i }); });
      }
    });
    seq.sort((a, b) => a.pi - b.pi || a.y - b.y);
    const rows = [];
    let cur = null;
    for (const s of seq) {
      if (s.kind === 'code') { cur = { code: s.code, codeItem: s.item, codePage: s.pi, cell: null }; rows.push(cur); }
      else if (cur && !cur.cell) { cur.cell = s; }
      else { rows.push({ code: null, codeItem: null, codePage: s.pi, cell: s }); cur = null; }
    }
    // رموز قوائم الملخص (صفحة النتائج) لا تتبعها خلية فلا تُنشئ صفًا
    let rowIndex = 0;
    // شريط داخل نطاق صفحات الجدول بلا خلية نسبة (نسبة غير مقروءة أو ناقصة) يُسجَّل صفًا «غير مقروء» ولا يُسقط بصمت؛
    // أما رموز قوائم الملخص وغيرها خارج صفحات الجدول فلا تُنشئ صفوفًا.
    const cellPages = seq.filter((x) => x.kind === 'cell').map((x) => x.pi);
    const lo = cellPages.length ? Math.min(...cellPages) : -1, hi = cellPages.length ? Math.max(...cellPages) + 1 : -1;
    for (const r of rows) {
      if (!r.cell && r.code && r.codePage >= lo && r.codePage <= hi) {
        const row = { page: r.codePage, rowIndex, codeRaw: norm(r.codeItem.str), code: r.code, valueRaw: '', value: null, colorStatus: null, statusLabel: null, issues: ['VALUE_UNREADABLE'], rec: null, cellRegion: null, recCrop: null, cellCrop: null, title: textIn(pages[r.codePage], { x0: -1e4, x1: r.codeItem.x - 4, y0: r.codeItem.y - 8, y1: r.codeItem.y + 6 }), recText: '' };
        out.indicators.push(row); rowIndex++;
        continue;
      }
      if (!r.cell) continue;
      const p = pages[r.cell.pi], c = r.cell.cell, v = parsePct(r.cell.pctItem.str);
      const titleP = r.codeItem ? pages[r.codePage] : null;
      let title = '';
      if (titleP && r.codeItem) title = textIn(titleP, { x0: -1e4, x1: r.codeItem.x - 4, y0: r.codeItem.y - 8, y1: r.codeItem.y + 6 });
      const recText = textIn(p, { x0: -1e4, x1: c.x0 - 2, y0: c.y0, y1: c.y1 }, { lineSep: ' ' });
      const row = {
        page: r.cell.pi, rowIndex, codeRaw: r.codeItem ? norm(r.codeItem.str) : '', code: r.code, valueRaw: norm(r.cell.pctItem.str), value: v,
        colorStatus: statusOfColor(c.c), statusLabel: r.cell.word, issues: [],
        cellRegion: fracRegion(p, r.cell.pi, c.x0, c.y0, c.x1, c.y1),
        recCrop: `rec-${r.cell.pi}-${rowIndex}.jpg`, cellCrop: `cell-${r.cell.pi}-${rowIndex}.jpg`,
        title, recText,
      };
      // مقترحات الهيئة تقع يسار الخلية داخل حدود الجدول
      const left = p.fills.filter((f) => f.y0 <= c.y0 + 2 && f.y1 >= c.y1 - 2 && f.x1 <= c.x0 + 2 && f.x1 - f.x0 > 150).sort((a, b) => a.x0 - b.x0)[0];
      row.rec = fracRegion(p, r.cell.pi, left ? left.x0 : 72, c.y0, c.x0 - 2, c.y1);
      if (!row.code) row.issues.push('CODE_UNREADABLE');
      if (row.value == null) row.issues.push('VALUE_UNREADABLE');
      else {
        if (statusForValue(row.value) !== row.colorStatus) row.issues.push('BAND_MISMATCH');
        else if (row.statusLabel && AR_TO_STATUS[row.statusLabel] !== row.colorStatus) row.issues.push('BAND_MISMATCH');
      }
      out.indicators.push(row);
      jobs.push({ name: row.recCrop, region: row.rec }, { name: row.cellCrop, region: row.cellRegion });
      rowIndex++;
    }
    const seen = new Set();
    for (const r of out.indicators) {
      if (!r.code) continue;
      if (seen.has(r.code)) r.issues.push('CODE_DUPLICATE');
      seen.add(r.code);
      if (opts.expectedCodes && !opts.expectedCodes.has(r.code)) r.issues.push('CODE_NOT_IN_STRUCTURE');
    }
    const cmp = (a, b) => { const x = a.split('-').map(Number), y = b.split('-').map(Number); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    for (let i = 1; i < out.indicators.length; i++) {
      const a = out.indicators[i - 1], b = out.indicators[i];
      if (a.code && b.code && cmp(a.code, b.code) >= 0 && !b.issues.includes('CODE_DUPLICATE')) b.issues.push('CODE_OUT_OF_ORDER');
    }

    // 2) بطاقة التقويم: النسبة العامة + المجالات + المعايير
    const standardIds = {};
    for (const r of out.indicators) {
      if (!r.code) continue;
      const [d, s] = r.code.split('-');
      (standardIds[d] = standardIds[d] || new Set()).add(d + '-' + s);
    }
    const domainIds = Object.keys(standardIds).sort((a, b) => Number(a) - Number(b));

    const firstCellPage = pages.findIndex((p) => p.fills.some(isCell));
    let cardIdx = -1, bestN = 0;
    pages.forEach((p, pi) => { if (firstCellPage >= 0 && pi >= firstCellPage) return; const n = p.fills.filter(isBar).length; if (n > bestN) { bestN = n; cardIdx = pi; } });
    if (cardIdx >= 0 && bestN >= 5) {
      const P = pages[cardIdx], used = new Set();
      const cards = P.fills.filter(isCard).sort((a, b) => a.y0 - b.y0 || b.x0 - a.x0);
      // ترتيب البطاقات: صفوف من الأعلى، وفي كل صف من اليمين
      const rowsC = [];
      for (const c of cards) { const g = rowsC.find((r) => Math.abs(r.y - c.y0) < 12); if (g) g.cards.push(c); else rowsC.push({ y: c.y0, cards: [c] }); }
      const ordered = rowsC.sort((a, b) => a.y - b.y).flatMap((r) => r.cards.sort((a, b) => b.x0 - a.x0));
      const bars = P.fills.filter(isBar);
      const inCard = (b) => ordered.find((c) => (b.x0 + b.x1) / 2 >= c.x0 && (b.x0 + b.x1) / 2 <= c.x1 && b.y0 >= c.y0 && b.y1 <= c.y1 + 4);
      const domBars = bars.filter((b) => !inCard(b)).sort((a, b) => b.x0 - a.x0);
      // المجالات (أعمدة خارج البطاقات: أقصى اليمين = المجال الأول)
      domBars.forEach((b, i) => {
        const it = readItem(P, cardIdx, b, used, `bar-${cardIdx}-d${i}.jpg`);
        const id = domainIds[i] || String(i + 1);
        out.domains.push(Object.assign({ id }, it));
        jobs.push({ name: it.cropKey, region: it.labelRegion });
      });
      if (domainIds.length && domBars.length !== domainIds.length) addIssue('warn', 'DOMAIN_COUNT_MISMATCH', `عدد المجالات في بطاقة التقرير (${domBars.length}) لا يطابق المجالات في جداول المؤشرات (${domainIds.length}).`);
      // المعايير (أعمدة كل بطاقة؛ البطاقة i ↔ المجال i)
      ordered.forEach((card, ci) => {
        const did = domainIds[ci] || String(ci + 1);
        const cb = bars.filter((b) => inCard(b) === card).sort((a, b) => b.x0 - a.x0);
        const stdList = standardIds[did] ? Array.from(standardIds[did]).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])) : [];
        if (standardIds[did] && stdList.length !== cb.length) addIssue('warn', 'STANDARD_COUNT_MISMATCH', `عدد معايير المجال ${did} في بطاقة التقرير (${cb.length}) لا يطابق جداول المؤشرات (${stdList.length}).`, did);
        cb.forEach((b, bi) => {
          const it = readItem(P, cardIdx, b, used, `bar-${cardIdx}-s${ci}-${bi}.jpg`);
          out.standards.push(Object.assign({ id: stdList[bi] || (did + '-?'), domainId: did }, it));
          jobs.push({ name: it.cropKey, region: it.labelRegion });
        });
      });
      if (ordered.length && domainIds.length && ordered.length !== domainIds.length) addIssue('warn', 'DOMAIN_COUNT_MISMATCH', `عدد بطاقات المعايير (${ordered.length}) لا يطابق عدد المجالات (${domainIds.length}).`);

      // النسبة العامة: أكبر نص نسبة غير مرتبط بعمود، ثم اسم الحالة الأقرب أسفله
      const free = P.items.filter((i) => !used.has(i) && /%/.test(norm(i.str)) && parsePct(i.str) != null && !ordered.some((c) => inRect(i, c, 0, 0))).sort((a, b) => (b.h || 0) - (a.h || 0));
      const pill = free[0] || null;
      if (pill) {
        const sw = P.items.filter((i) => AR_TO_STATUS[norm(i.str)] && i.y > pill.y - 2 && i.y < pill.y + 70 && Math.abs(cx(i) - cx(pill)) < 140).sort((a, b) => Math.abs(a.y - pill.y) - Math.abs(b.y - pill.y))[0];
        const label = sw ? norm(sw.str) : null, v = parsePct(pill.str);
        const o = { value: v, valueRaw: norm(pill.str), colorStatus: label ? AR_TO_STATUS[label] : (v != null ? statusForValue(v) : null), statusLabel: label, issues: [], cropKey: 'overall.jpg',
          labelRegion: fracRegion(P, cardIdx, pill.x - 14, pill.y - (pill.h || 20) - 6, pill.x + pill.w + 14, pill.y + 8) };
        if (v == null) o.issues.push('VALUE_UNREADABLE');
        else if (label && AR_TO_STATUS[label] !== statusForValue(v)) o.issues.push('BAND_MISMATCH');
        out.overall = o;
        jobs.push({ name: o.cropKey, region: o.labelRegion });
      }
      // بيانات المدرسة (جدول بعنوان «بيانات المدرسة»): خلايا العناوين المظللة ثم صف القيم تحتها
      const school = {};
      const labelRects = P.fills.filter((f) => f.y1 - f.y0 >= 10 && f.y1 - f.y0 <= 22 && f.x1 - f.x0 >= 60 && !statusOfColor(f.c) && /^#e[0-9a-f]{5}$/i.test(f.c) && f.y0 < 200).sort((a, b) => a.y0 - b.y0 || b.x0 - a.x0);
      const KEYS = [['اسم المدرسة', 'name'], ['الرقم الوزاري', 'code'], ['جنس المدرسة', 'gender'], ['إدارة التعليم', 'admin'], ['عدد الطلاب', 'students'], ['المرحلة الدراسية', 'stage']];
      for (const lr of labelRects) {
        const lab = textIn(P, lr, { padY: 2 }), k = KEYS.find((x) => lab.includes(x[0]));
        if (!k) continue;
        const nextY = (labelRects.filter((x) => x.y0 > lr.y0 + 5).map((x) => x.y0).sort((a, b) => a - b)[0]) || lr.y1 + 40;
        school[k[1]] = textIn(P, { x0: lr.x0, x1: lr.x1, y0: lr.y1 + 1, y1: nextY - 1 });
      }
      out.external.school = school;
      const hdr = P.fills.filter((f) => f.y0 < 120 && f.y1 - f.y0 >= 20 && f.x1 - f.x0 > 300 && f.y0 > 75).sort((a, b) => a.y0 - b.y0)[0];
      const nextHdr = P.fills.filter((f) => hdr && f.y0 > hdr.y1 + 40 && f.x1 - f.x0 > 300 && f.y1 - f.y0 >= 20).sort((a, b) => a.y0 - b.y0)[0];
      if (hdr) {
        out.regions.schoolCard = fracRegion(P, cardIdx, hdr.x0, hdr.y0, hdr.x1, nextHdr ? nextHdr.y0 - 2 : hdr.y0 + 100);
        jobs.push({ name: 'school-card.jpg', region: out.regions.schoolCard });
      }
    } else addIssue('error', 'SUMMARY_PAGE_NOT_FOUND', 'لم يُعثر على صفحة بطاقة التقويم (الأداء العام ومجالات التقرير ومعاييره).');

    // 3) دورة التقويم (عنوان الغلاف: «للعام 2025م …») وبيانات الغلاف
    const cover = pages[0];
    if (cover) {
      const yr = cover.items.find((i) => /للعام/.test(norm(i.str)));
      if (yr) {
        const same = cover.items.filter((i) => Math.abs(i.y - yr.y) <= 4);
        const x0 = Math.min(...same.map((i) => i.x)), x1 = Math.max(...same.map((i) => i.x + i.w));
        const text = textIn(cover, { x0: x0 - 1, x1: x1 + 1, y0: yr.y - 4, y1: yr.y + 4 });
        const m = /(\d{4})\s*م/.exec(text); out.external.year = m ? m[1] : null;
        out.external.updated = /محدث/.test(text);
        out.external.cycleText = out.external.year ? 'للعام ' + out.external.year + 'م' + (out.external.updated ? ' (تقرير محدث)' : '') : text;
        out.regions.cycle = fracRegion(cover, 0, x0 - 6, yr.y - (yr.h || 14) - 4, x1 + 6, yr.y + 8);
        jobs.push({ name: 'cycle.jpg', region: out.regions.cycle });
      }
    }

    // 4) تحقق متقاطع ناعم: نسبة المعيار قريبة من متوسط مؤشراته
    for (const st of out.standards) {
      if (st.value == null) continue;
      const inds = out.indicators.filter((r) => r.code && r.value != null && r.code.split('-').slice(0, 2).join('-') === st.id);
      if (!inds.length) continue;
      const mean = inds.reduce((s, r) => s + r.value, 0) / inds.length;
      st.indicatorMean = Math.round(mean * 100) / 100;
      if (Math.abs(mean - st.value) > (opts.standardTolerance || 6)) st.issues.push('STANDARD_INCONSISTENT');
    }

    if (!out.indicators.length) addIssue('error', 'NO_INDICATORS', 'لم يُعثر على أي مؤشرات في التقرير.');
    if (!out.overall) addIssue('error', 'NO_OVERALL', 'تعذّر تحديد التقدم العام للمدرسة.');
    return { analysis: out, jobs };
  }


  // ════════ صيغة 2026 (v2): «تقرير التقويم المدرسي - الخارجي» بلا غلاف ════════
  // الفروق عن صيغة 2025 (كما قُرئت من ملفين فعليين من الهيئة):
  //   • الحروف تصل من pdf.js قطعًا منفصلة (حرف لكل عنصر)، والمسافات عناصر مستقلة؛ وبعض الحروف المركّبة (لم، شر، سي، …) تأتي مقلوبة الحرفين.
  //   • رقم المؤشر يُطبع بترتيبه الطبيعي (1-2-1-1) لا بالمعكوس.
  //   • صفحة 1: بيانات المدرسة + النسبة العامة + أعمدة المجالات؛ صفحة 2: أعمدة المعايير لكل مجال؛ ثم صفحات المؤشرات.
  //   • المؤشر = خلية ملوّنة (النسبة + الحالة) يمين/يسارها سطر (الرقم + نص المؤشر) وتحتها بطاقة «مقترحات الهيئة».
  //   • ألوان الحالات مختلفة (انظر STATUS_RGB2).
  const AR_DUAL = new Set('بتثجحخسشصضطظعغفقكلمنهيئى');       // حروف تتصل بما بعدها
  const AR_NOLINK = new Set('اأإآودذؤةء');                      // حروف لا تتصل بما بعدها
  // يُحذف أيضًا أي محرف تحكم (مثل NUL الذي يضعه pdf.js مكان رمز الشدّة/التنوين داخل بعض الكلمات)؛ فوجوده يجعل ملفات Word/PowerPoint «غير سليمة».
  const NORM_RE = /[ـً-ٰٟ​-‏‪-‮⁦-⁩﻿\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
  /** نص عنصر pdf.js بعد إصلاح الحروف المركّبة المقلوبة (عنصر من حرفين عربيين عاديين حرفه الثاني يتصل بما قبله) وتحويل أشكال العرض. */
  function fix2(s) {
    const raw = String(s == null ? '' : s);
    if (/^[ء-ي]{2}$/.test(raw) && AR_DUAL.has(raw[1]) && !AR_NOLINK.has(raw[0])) return raw[1] + raw[0];
    if (/^ـ+$/.test(raw)) return 'ـ';   // شرطة الاسم «ـ» (كما في القراءة القديمة)
    // شرطة الاسم قد تأتي ملتصقة بعنصر يليه («ــ ا»): تُحفظ قبل حذف التطويل
    return raw.replace(/^ـ+(?=\s)/, '\u0001').normalize('NFKC').replace(NORM_RE, '').replace('\u0001', 'ـ');
  }
  const sp = (t) => String(t).replace(/\s+/g, ' ').trim();
  /** نص عناصر سطر واحد بالترتيب من اليمين: عنصر مسافة ضيق جدًا (فاصل تقنيّ بين حرفين متصلين) لا يُعدّ مسافة. */
  function joinLine(items) {
    const H = Math.max(1, ...items.map((i) => i.h || 0));
    return sp(items.map((i) => (String(i.str).trim() ? fix2(i.str) : ((i.w || 0) / H >= 0.22 ? ' ' : ''))).join(''));
  }
  const reverseCode = (c) => String(c).split('-').reverse().join('-');
  /** عناصر على أسطر (y متقارب)، وكل سطر من اليمين لليسار؛ تُحذف الأسطر الفارغة. */
  function v2Lines(items) {
    const lines = [];
    for (const it of items) {
      const L = lines.find((l) => Math.abs(l.y - it.y) <= 2.5);
      if (L) L.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    return lines.sort((a, b) => a.y - b.y).map((l) => {
      l.items.sort((a, b) => b.x - a.x);
      return { y: l.y, x0: Math.min(...l.items.map((i) => i.x)), x1: Math.max(...l.items.map((i) => i.x + i.w)), items: l.items, text: joinLine(l.items) };
    }).filter((l) => l.text);
  }
  function v2Text(page, rect, o) {
    o = o || {};
    return v2Lines(page.items.filter((i) => inRect(i, rect, o.padX, o.padY))).map((l) => l.text).join(' ');
  }
  /** خلايا نص على سطر واحد: تُفصل حيث الفراغ بين عنصرين > gap. */
  function v2Cells(items, gap) {
    const its = items.slice().sort((a, b) => b.x - a.x), cells = [];
    let cur = null;
    for (const it of its) {
      if (cur && cur.x0 - (it.x + it.w) <= gap) { cur.items.push(it); cur.x0 = Math.min(cur.x0, it.x); }
      else { cur = { items: [it], x0: it.x, x1: it.x + it.w, y: it.y }; cells.push(cur); }
    }
    cells.forEach((c) => { c.items.sort((a, b) => b.x - a.x); c.text = joinLine(c.items); });
    return cells.filter((c) => c.text);
  }
  /** هل رأس الصفحات الأولى «تقرير التقويم المدرسي - الخارجي» بصيغة 2026؟ */
  function v2Recognized(pages) {
    const txt = pages.slice(0, 2).map((p) => v2Lines(p.items.filter((i) => i.y < 130)).map((l) => l.text).join(' ')).join(' ');
    return /التقويم المدرسي/.test(txt) && /الخارجي/.test(txt) && !/الذاتي/.test(txt);
  }
  const STATUS_KEYS = Object.keys(AR_TO_STATUS);
  const letterKey = (s) => norm(s).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^ء-ي]/g, '').split('').sort().join('');
  const STATUS_KEY = {}; STATUS_KEYS.forEach((k) => { STATUS_KEY[letterKey(k)] = k; });
  function statusWordOf(text) {
    for (const w of String(text || '').split(/\s+/)) { const k = STATUS_KEY[letterKey(w)]; if (k) return k; }
    return null;
  }

  function analyzeV2(pages, opts) {
    opts = opts || {};
    const issues = [];
    const addIssue = (level, code, msg, ref) => issues.push({ level, code, msg, ref: ref || null });
    const out = { version: 1, sourceKind: 'text', reportType: opts.reportType || 'external', layout: 'v2', pageCount: pages.length, overall: null, domains: [], standards: [], indicators: [], regions: {}, issues, external: {} };
    const jobs = [];
    const exp = opts.expectedCodes;
    const SC = (c) => statusOfColor(c, true);
    const isCellV2 = (f) => !!SC(f.c) && f.x1 - f.x0 >= 60 && f.x1 - f.x0 <= 90 && f.y1 - f.y0 >= 30 && f.y1 - f.y0 <= 70;
    const isCardV2 = (f) => !SC(f.c) && f.x1 - f.x0 > 300 && f.y1 - f.y0 > 20 && /^#f[0-9a-f]{5}$/i.test(f.c);
    const isBarV2 = (f) => !!SC(f.c) && f.x1 - f.x0 >= 24 && f.x1 - f.x0 <= 36 && f.y1 - f.y0 >= 4;
    const resolveCode = (raw) => {
      if (!raw) return null;
      if (!exp || exp.has(raw)) return raw;
      const rv = reverseCode(raw);
      return exp.has(rv) ? rv : raw;
    };

    // 1) المؤشرات
    const cellPages = [];
    let rowIndex = 0;
    pages.forEach((p, pi) => {
      const cells = p.fills.filter(isCellV2).sort((a, b) => a.y0 - b.y0);
      if (!cells.length) return;
      cellPages.push(pi);
      for (const c of cells) {
        const inner = p.items.filter((i) => inRect(i, c, 2, 1));
        const pctItem = inner.find((i) => /%/.test(norm(i.str)) && parsePct(i.str) != null) || null;
        const word = statusWordOf(v2Text(p, c, { padX: 2, padY: 1 }));
        const band = p.items.filter((i) => cx(i) > c.x1 && i.y >= c.y0 - 2 && i.y <= c.y1 + 2);
        const codeItem = band.find((i) => CODE_RE.test(norm(i.str))) || null;
        const codeRaw = codeItem ? norm(codeItem.str) : '';
        const code = resolveCode(codeRaw);
        const title = v2Lines(band.filter((i) => i !== codeItem)).map((l) => l.text).join(' ');
        const card = p.fills.filter(isCardV2).find((f) => f.y0 >= c.y1 - 2 && f.y0 <= c.y1 + 6 && f.x0 <= c.x0 + 6);
        const recText = card ? v2Text(p, card) : '';
        const v = pctItem ? parsePct(pctItem.str) : null;
        const row = {
          page: pi, rowIndex, codeRaw, code, valueRaw: pctItem ? norm(pctItem.str) : '', value: v,
          colorStatus: SC(c.c), statusLabel: word, issues: [],
          cellRegion: fracRegion(p, pi, c.x0, c.y0, c.x1, c.y1),
          recCrop: card ? `rec-${pi}-${rowIndex}.jpg` : null, cellCrop: `cell-${pi}-${rowIndex}.jpg`,
          rec: card ? fracRegion(p, pi, card.x0, card.y0, card.x1, card.y1) : null,
          title, recText,
        };
        if (!row.code) row.issues.push('CODE_UNREADABLE');
        if (row.value == null) row.issues.push('VALUE_UNREADABLE');
        else if (statusForValue(row.value) !== row.colorStatus) row.issues.push('BAND_MISMATCH');
        else if (row.statusLabel && AR_TO_STATUS[row.statusLabel] !== row.colorStatus) row.issues.push('BAND_MISMATCH');
        out.indicators.push(row);
        if (row.recCrop) jobs.push({ name: row.recCrop, region: row.rec });
        jobs.push({ name: row.cellCrop, region: row.cellRegion });
        rowIndex++;
      }
    });
    const seen = new Set();
    for (const r of out.indicators) {
      if (!r.code) continue;
      if (seen.has(r.code)) r.issues.push('CODE_DUPLICATE');
      seen.add(r.code);
      if (exp && !exp.has(r.code)) r.issues.push('CODE_NOT_IN_STRUCTURE');
    }
    const cmp = (a, b) => { const x = a.split('-').map(Number), y = b.split('-').map(Number); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    // الهيئة ترتّب المؤشرات أحيانًا ترتيبًا نصيًا (2-1-1-1 ثم 2-1-1-10 ثم 2-1-1-2): يُقبل الترتيب الرقمي أو النصي.
    for (let i = 1; i < out.indicators.length; i++) {
      const a = out.indicators[i - 1], b = out.indicators[i];
      if (a.code && b.code && cmp(a.code, b.code) >= 0 && a.code >= b.code && !b.issues.includes('CODE_DUPLICATE')) b.issues.push('CODE_OUT_OF_ORDER');
    }

    // 2) الصفحات التي قبل جداول المؤشرات: بطاقة المدرسة والنسبة العامة والمجالات (صفحة) ثم المعايير (صفحة أو أكثر)
    const standardIds = {};
    for (const r of out.indicators) {
      if (!r.code) continue;
      const [d, s] = r.code.split('-');
      (standardIds[d] = standardIds[d] || new Set()).add(d + '-' + s);
    }
    const domainIds = Object.keys(standardIds).sort((a, b) => Number(a) - Number(b));
    const firstCellPage = cellPages.length ? cellPages[0] : pages.length;
    const used = new Set();
    const readBar = (page, pi, bar, cropKey) => {
      const lab = labelAbove(page, bar, used);
      if (lab) used.add(lab);
      const o = { colorStatus: SC(bar.c), valueRaw: lab ? norm(lab.str) : '', value: lab ? parsePct(lab.str) : null, issues: [], cropKey,
        labelRegion: lab ? fracRegion(page, pi, Math.min(lab.x, bar.x0) - 14, lab.y - (lab.h || 9) - 3, Math.max(lab.x + lab.w, bar.x1) + 14, bar.y0 + 3) : fracRegion(page, pi, bar.x0 - 14, bar.y0 - 24, bar.x1 + 14, bar.y0 + 3) };
      if (o.value == null) o.issues.push('VALUE_UNREADABLE');
      else if (statusForValue(o.value) !== o.colorStatus) o.issues.push('BAND_MISMATCH');
      return o;
    };

    let domainPage = -1;
    for (let pi = 0; pi < firstCellPage; pi++) {
      const P = pages[pi];
      // النسبة العامة: شريط ملوّن عريض فيه نسبة واسم الحالة
      const strip = P.fills.find((f) => SC(f.c) && f.x1 - f.x0 > 400 && f.y1 - f.y0 >= 20 && f.y1 - f.y0 <= 50);
      if (strip && !out.overall) {
        domainPage = pi;
        const pill = P.items.find((i) => inRect(i, strip, 2, 2) && /%/.test(norm(i.str)) && parsePct(i.str) != null);
        const label = statusWordOf(v2Text(P, strip, { padX: 2, padY: 2 }));
        const v = pill ? parsePct(pill.str) : null;
        const o = { value: v, valueRaw: pill ? norm(pill.str) : '', colorStatus: label ? AR_TO_STATUS[label] : SC(strip.c), statusLabel: label, issues: [], cropKey: 'overall.jpg',
          labelRegion: fracRegion(P, pi, strip.x0, strip.y0 - 4, strip.x1, strip.y1 + 4) };
        if (v == null) o.issues.push('VALUE_UNREADABLE');
        else if (statusForValue(v) !== SC(strip.c) || (label && AR_TO_STATUS[label] !== statusForValue(v))) o.issues.push('BAND_MISMATCH');
        out.overall = o;
        jobs.push({ name: o.cropKey, region: o.labelRegion });
      }
    }
    // أعمدة المجالات (صفحة النسبة العامة): الأقصى يمينًا = المجال الأول
    if (domainPage >= 0) {
      const P = pages[domainPage];
      const dBars = P.fills.filter(isBarV2).filter((b) => b.y1 - b.y0 >= 6).sort((a, b) => b.x0 - a.x0);
      dBars.forEach((b, i) => {
        const it = readBar(P, domainPage, b, `bar-${domainPage}-d${i}.jpg`);
        out.domains.push(Object.assign({ id: domainIds[i] || String(i + 1), name: v2Text(P, { x0: (b.x0 + b.x1) / 2 - 55, x1: (b.x0 + b.x1) / 2 + 55, y0: b.y1 + 2, y1: b.y1 + 45 }) }, it));
        jobs.push({ name: it.cropKey, region: it.labelRegion });
      });
      if (domainIds.length && dBars.length !== domainIds.length) addIssue('warn', 'DOMAIN_COUNT_MISMATCH', `عدد المجالات في بطاقة التقرير (${dBars.length}) لا يطابق المجالات في جداول المؤشرات (${domainIds.length}).`);
    }
    // أعمدة المعايير: كل عمود يُنسب إلى المجال الذي عنوانه (اسم المجال) فوقه وأقرب إليه، ثم تُرتَّب أعمدة كل مجال من اليمين
    for (let pi = 0; pi < firstCellPage; pi++) {
      if (pi === domainPage) continue;
      const P = pages[pi];
      const bars = P.fills.filter(isBarV2);
      if (!bars.length) continue;
      const heads = [];
      const keyToDom = {}; out.domains.forEach((d) => { if (d.name) keyToDom[letterKey(d.name)] = d; });
      v2Lines(P.items).forEach((l) => v2Cells(l.items, 12).forEach((c) => { const d = keyToDom[letterKey(c.text)]; if (d) heads.push({ d, x1: c.x1, y: l.y }); }));
      const byDom = {};
      for (const b of bars) {
        const cands = heads.filter((h) => h.y < b.y0 - 4 && h.x1 >= b.x1 - 4).sort((a, c) => (c.y - a.y) || (a.x1 - c.x1));
        const top = cands[0];
        if (!top) { addIssue('warn', 'STANDARD_UNASSIGNED', 'عمود معيار في صفحة ' + (pi + 1) + ' تعذّر نسبه إلى مجال.'); continue; }
        // الأقرب رأسيًا ثم الأضيق أفقيًا
        const nearY = cands.filter((h) => Math.abs(h.y - top.y) < 6).sort((a, c) => a.x1 - c.x1)[0];
        (byDom[nearY.d.id] = byDom[nearY.d.id] || { dom: nearY.d, bars: [] }).bars.push(b);
      }
      for (const did of Object.keys(byDom).sort((a, b) => Number(a) - Number(b))) {
        const { bars: cb } = byDom[did];
        cb.sort((a, b) => b.x0 - a.x0);
        const stdList = standardIds[did] ? Array.from(standardIds[did]).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])) : [];
        if (standardIds[did] && stdList.length !== cb.length) addIssue('warn', 'STANDARD_COUNT_MISMATCH', `عدد معايير المجال ${did} في بطاقة التقرير (${cb.length}) لا يطابق جداول المؤشرات (${stdList.length}).`, did);
        cb.forEach((b, bi) => {
          const it = readBar(P, pi, b, `bar-${pi}-s${did}-${bi}.jpg`);
          out.standards.push(Object.assign({ id: stdList[bi] || (did + '-?'), domainId: did }, it));
          jobs.push({ name: it.cropKey, region: it.labelRegion });
        });
      }
    }

    // 3) بيانات المدرسة ودورة التقويم (الصفحة الأولى)
    const P0 = pages[0];
    if (P0) {
      const school = {};
      const codeItem = P0.items.find((i) => /^S-\d+$/.test(norm(i.str)));
      if (codeItem) {
        school.code = norm(codeItem.str);
        const lineItems = P0.items.filter((i) => Math.abs(i.y - codeItem.y) <= 4);
        const name = v2Cells(lineItems, 9).find((c) => !/الرقم الوزاري|S-\d+/.test(c.text));
        if (name) school.name = name.text;
      }
      const KEYS = [['إدارة التعليم', 'admin'], ['السلطة', 'authority'], ['الجنس', 'gender'], ['عدد الطلبة', 'students']];
      const labLine = v2Lines(P0.items).find((l) => KEYS.filter((k) => l.text.includes(k[0])).length >= 3);
      if (labLine) {
        const labs = v2Cells(labLine.items, 12).map((c) => ({ c, key: (KEYS.find((k) => c.text.includes(k[0])) || [])[1] })).filter((x) => x.key);
        const vals = P0.items.filter((i) => i.y > labLine.y + 6 && i.y < labLine.y + 60);
        const got = {};
        v2Lines(vals).forEach((l) => v2Cells(l.items, 9).forEach((c) => {
          const near = labs.slice().sort((x, y) => Math.abs(c.x1 - x.c.x1) - Math.abs(c.x1 - y.c.x1))[0];
          if (near) (got[near.key] = got[near.key] || []).push({ y: l.y, t: c.text });
        }));
        for (const k of Object.keys(got)) school[k] = got[k].sort((x, y) => x.y - y.y).map((x) => x.t).join(' ');
        out.regions.schoolCard = fracRegion(P0, 0, 33, (codeItem ? codeItem.y : labLine.y - 28) - 22, 562, Math.max(...vals.map((i) => i.y)) + 18);
        jobs.push({ name: 'school-card.jpg', region: out.regions.schoolCard });
      }
      // المرحلة: لا حقل لها في هذه الصيغة؛ تُستنتج من اسم المدرسة (وتُوسَم مستنتَجة) ولا تُخمَّن إن لم يوجد
      const nm = school.name || '';
      school.stage = /ثانوي/.test(nm) ? 'ثانوي' : /متوسط/.test(nm) ? 'متوسط' : /ابتدائ/.test(nm) ? 'ابتدائي' : '';
      if (school.stage) school.stageInferred = true;
      out.external.school = school;
      const yr = v2Lines(P0.items).find((l) => /دورة التقويم/.test(l.text));
      if (yr) {
        const m = /(\d{4})/.exec(yr.text);
        out.external.year = m ? m[1] : null;
        out.external.updated = false;
        out.external.cycleText = yr.text;
        out.regions.cycle = fracRegion(P0, 0, yr.x0 - 6, yr.y - 14, yr.x1 + 6, yr.y + 8);
        jobs.push({ name: 'cycle.jpg', region: out.regions.cycle });
      }
    }

    // 4) تحقق متقاطع ناعم: نسبة المعيار قريبة من متوسط مؤشراته
    for (const st of out.standards) {
      if (st.value == null) continue;
      const inds = out.indicators.filter((r) => r.code && r.value != null && r.code.split('-').slice(0, 2).join('-') === st.id);
      if (!inds.length) continue;
      const mean = inds.reduce((a, r) => a + r.value, 0) / inds.length;
      st.indicatorMean = Math.round(mean * 100) / 100;
      if (Math.abs(mean - st.value) > (opts.standardTolerance || 6)) st.issues.push('STANDARD_INCONSISTENT');
    }
    if (!out.indicators.length) addIssue('error', 'NO_INDICATORS', 'لم يُعثر على أي مؤشرات في التقرير.');
    if (!out.overall) addIssue('error', 'NO_OVERALL', 'تعذّر تحديد التقدم العام للمدرسة.');
    if (!out.standards.length) addIssue('warn', 'NO_STANDARDS', 'لم تُقرأ نسب المعايير من التقرير.');
    return { analysis: out, jobs };
  }


  // ════════ ربط مؤشرات التقرير بمؤشرات البرنامج بالنص (لا بالرقم) ════════
  // التقرير الخارجي المحدَّث أعاد ترقيم وصياغة بعض المؤشرات عن بنية البرنامج؛ فالربط بالرقم وحده قد ينسب نتيجة مؤشر إلى مؤشر آخر.
  // لذلك يُربط بتشابه النص بشروط صارمة: المجال نفسه، حدّ أدنى للتشابه، فارق واضح عن ثاني أقرب مؤشر، وعلاقة واحد-لواحد.
  // ما لا يُربط بثقة يبقى بنصّه ونتيجته من التقرير ولا يُربط بشواهد/خطة من البرنامج (لا ربط تقريبي).
  const STOP = new Set('و في من على الي عن بما بمن ما التي الذي مع لدي كما او ان هذا ذلك له لها منهم فيهم بشكل المدرسه المتعلمين المتعلمون'.split(' '));
  function tokens(s) {
    return norm(s).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\u0621-\u064A ]/g, ' ').split(/\s+/).filter(Boolean)
      .map((w) => w.replace(/^(وال|بال|لل|ال|ول|و)(?=.{3,})/, '')).filter((w) => w.length > 1 && !STOP.has(w));
  }
  const MATCH_MIN = 0.45, MATCH_MIN_SAME_CODE = 0.30, MATCH_MARGIN = 0.10;
  function matchProgram(reportInds, programInds) {
    const R = reportInds.filter((r) => r && r.code).map((r) => ({ code: r.code, t: tokens(r.title || r.text || '') }));
    const P = programInds.filter((p) => p && p.code).map((p) => ({ code: p.code, t: tokens(p.txt || p.text || ''), priv: !!p.priv }));
    const docs = R.map((x) => x.t).concat(P.map((x) => x.t)), df = {};
    docs.forEach((d) => new Set(d).forEach((w) => { df[w] = (df[w] || 0) + 1; }));
    const idf = (w) => Math.log(1 + docs.length / (df[w] || 1));
    const score = (a, b) => { const A = new Set(a), B = new Set(b); let i = 0, u = 0; new Set([...A, ...B]).forEach((w) => { const x = idf(w); u += x; if (A.has(w) && B.has(w)) i += x; }); return u ? i / u : 0; };
    const dom = (c) => String(c).split('-')[0];
    const cands = {};
    for (const r of R) {
      const c = P.filter((p) => dom(p.code) === dom(r.code)).map((p) => ({ code: p.code, s: r.t.length && p.t.length ? score(r.t, p.t) : 0 })).sort((a, b) => b.s - a.s || (a.code === r.code ? -1 : 0));
      cands[r.code] = c;
    }
    const ok = (r, c, second) => (c.s >= MATCH_MIN || (c.s >= MATCH_MIN_SAME_CODE && c.code === r.code)) && (c.s >= 0.9 || c.s - (second ? second.s : 0) >= MATCH_MARGIN);
    const prop = [];
    for (const r of R) { const c = cands[r.code]; if (c[0] && ok(r, c[0], c[1])) prop.push({ r: r.code, p: c[0].code, s: c[0].s, m: c[0].s - (c[1] ? c[1].s : 0) }); }
    // واحد-لواحد: عند تنافس مؤشرين على مؤشر برنامج واحد يفوز الأعلى تشابهًا ويبقى الآخر بلا ربط (لا ربط تقريبي)
    prop.sort((a, b) => b.s - a.s);
    const taken = new Set(), byReport = {};
    for (const x of prop) { if (taken.has(x.p)) continue; taken.add(x.p); byReport[x.r] = { progCode: x.p, score: Math.round(x.s * 100) / 100, margin: Math.round(x.m * 100) / 100, sameCode: x.p === x.r }; }
    const unmatchedReport = R.filter((r) => !byReport[r.code]).map((r) => r.code);
    const absentProgram = P.filter((p) => !taken.has(p.code)).map((p) => p.code);
    return { byReport, unmatchedReport, absentProgram };
  }

  return { matchProgram, tokens, STATUS_ORDER, STATUS_AR, statusForValue, statusOfColor, norm, parsePct, parseCode, textIn, collectFills, extractPage, detect, layoutOf, analyze, fix2, v2Lines };
});

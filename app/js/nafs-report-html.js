/* ════════════════════════════════════════════════════════════
   NafsReportHtml — «التقرير التحليلي لنتائج نافس»: صفحات A4 عربية RTL مهيّأة للطباعة إلى PDF (وللمعاينة داخل البرنامج).
   ────────────────────────────────────────────────────────────
   • المصدر الوحيد للأرقام: كائن NafsAnalysis.build (المبني من بطاقة نافس). لا أرقام ثابتة ولا بيانات مدرسة بعينها.
   • الرسوم SVG مضمّنة: عناوين ومحاور ووحدات وقيم مكتوبة ووسيلة إيضاح بأنماط تعبئة (لا اعتماد على اللون وحده).
     القيمة المفقودة تُكتب «غير متاح» ولا تُرسم صفرًا؛ والمحاور تبدأ من الصفر (لا مقاييس مضللة).
   • وسوم المصدر في كل جدول/فقرة: [من البطاقة] [محسوب] [تحليل] [مقترح] [غير متاح]؛ المستهدفات المقترحة لا تُعرض كرسمية.
   • طبقات منفصلة: بناء المحتوى (chapters) ← الرسوم (charts) ← التنسيق (css) ← التجميع (build).
   build(input, {tocPages}) → { html, tocEntries:[{id,title}], pageTitles, stats }
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nafs-analysis.js'), (function () { try { return require('./nafs-report-fonts.js'); } catch (_) { return null; } })());
  else root.NafsReportHtml = factory(root.NafsAnalysis, root.NafsReportFonts);
})(typeof self !== 'undefined' ? self : this, function (NA, FONTS) {
  'use strict';

  const NAV = 'غير متاح';
  // هوية بصرية: خلفية بيضاء، عناوين كحلية، تركواز للنتائج الفعلية، عنبر هادئ للفجوات والتنبيهات، بنفسجي ثابت للمستهدفات (2026 فاتح و2030 داكن).
  const C = { school: '#0E7C7B', admin: '#355C8C', kingdom: '#A3B0C0', t26: '#9A8BD0', t30: '#4C2F8C', gap: '#D9961F', gapDark: '#9A5B00', sevHigh: '#B45309', sevMed: '#D9961F', sevLow: '#EBC377', ink: '#1B2B3F', mute: '#4A596C', second: '#3A495E', navy: '#0B2A4A', line: '#CBD5E1', grid: '#E6EBF1', hair: '#EEF2F6' };
  const SER = [['school', 'المدرسة', C.school], ['admin', 'إدارة التعليم', C.admin], ['kingdom', 'المملكة', C.kingdom]];
  const LV = [['high', 'مرتفع', '#0E7C7B'], ['medium', 'متوسط', '#7CC1BC'], ['low', 'منخفض', '#E7BB6A'], ['veryLow', 'منخفض جدًا', '#B8661A']];
  const TAGS = { src: 'من البطاقة', calc: 'محسوب', ana: 'تحليل', sug: 'مقترح', na: NAV };
  const SEV_AR = { high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const fmt = (v, d) => (isNum(v) ? (Math.round(v * Math.pow(10, d == null ? 1 : d)) / Math.pow(10, d == null ? 1 : d)).toString() : NAV);
  const pc = (v, d) => (isNum(v) ? '<bdi class="n">' + fmt(v, d) + '%</bdi>' : '<span class="na">' + NAV + '</span>');
  const nm = (v, d) => (isNum(v) ? '<bdi class="n">' + fmt(v, d) + '</bdi>' : '<span class="na">' + NAV + '</span>');
  const sgn = (v, d, unit) => (isNum(v) ? '<bdi class="n">' + (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), d) + '</bdi>' + (unit || '') : '<span class="na">' + NAV + '</span>');
  const tag = (k) => '<span class="tg ' + k + '">' + esc(TAGS[k]) + '</span>';
  const ar = (n) => String(n);

  // ═══ طبقة الرسوم ═════════════════════════════════════════════
  // تعبئة صلبة فقط (بلا شفافية ولا أنماط)؛ التمييز بين السلاسل بالقيمة المكتوبة وبالترتيب والرمز لا باللون وحده.
  const r1 = (v) => Math.round(v * 10) / 10;
  const FONT = 'NafsTajawal, Tajawal, Arial, sans-serif';
  // في اتجاه RTL يُقاس text-anchor من جهة النص: start = الحافة اليمنى، end = الحافة اليسرى؛ لذلك تُعكس القيم للمعنى الفيزيائي (end=يمين، start=يسار).
  const T = (x, y, t, o) => { o = o || {}; const a = o.anchor || 'middle', ltr = o.dir === 'ltr', an = ltr || a === 'middle' ? a : (a === 'end' ? 'start' : 'end'); return '<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 10) + '" fill="' + (o.fill || C.ink) + '" text-anchor="' + an + '"' + (o.bold ? ' font-weight="700"' : '') + (o.halo ? ' stroke="#fff" stroke-width="3.2" stroke-linejoin="round" paint-order="stroke"' : '') + (o.rot ? ' transform="rotate(' + o.rot + ' ' + x + ' ' + y + ')"' : '') + ' direction="' + (ltr ? 'ltr' : 'rtl') + '">' + esc(t) + '</text>'; };
  const NUMT = (x, y, t, o) => T(x, y, t, Object.assign({}, o, { dir: 'ltr' }));
  const da = (o) => Object.keys(o).map((k) => ' data-' + k + '="' + esc(o[k]) + '"').join('');
  const dnum = (v) => (isNum(v) ? String(v) : '');
  /** تفاف تسمية عربية طويلة على سطرين/ثلاثة بدل قصّها. */
  function wrap(text, maxCh) {
    const words = clean(text).split(' '); const lines = []; let cur = '';
    words.forEach((w) => { if (cur && (cur + ' ' + w).length > maxCh) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; });
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }
  function legend(items, W, y) {
    let x = W - 8; let out = '';
    items.forEach((s) => { const lw = String(s[1]).length * 5.6 + 4; out += '<rect x="' + (x - 11) + '" y="' + (y - 9) + '" width="11" height="11" rx="2" fill="' + s[2] + '"/>' + T(x - 16, y, s[1], { anchor: 'end', size: 9.5, fill: C.ink }); x -= 16 + lw + 16; });
    return out;
  }
  function frame(W, H, title, inner, sub, id) {
    return '<figure class="chart"><figcaption>' + esc(title) + '</figcaption><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(title) + '"' + (id ? ' data-chart="' + id + '"' : '') + ' xmlns="http://www.w3.org/2000/svg" font-family="' + FONT + '">' + inner + '</svg>' + (sub ? '<div class="cap">' + sub + '</div>' : '') + '</figure>';
  }
  const niceMax = (vals, floor) => Math.max(floor || 10, Math.ceil(Math.max.apply(null, [1].concat(vals.filter(isNum))) / 10) * 10);
  /** أعمدة أفقية مجمّعة: الفئات على اليمين والأعمدة تمتد نحو اليسار من محور يبدأ من الصفر؛ القيمة مكتوبة بجانب كل عمود.
      o.side: أسطر نصية لكل فئة في عمود أيسر (للفجوات)، o.mark(i,j): لاحقة للقيمة، o.colorOf(i,j): لون خاص، o.labelOf(i,j): نص القيمة كاملًا. */
  function barsChart(o) {
    const W = 520, ns = o.series.length, labW = o.labW || 120, sideW = o.sideW || 0, left = 40 + sideW, top = o.marks ? 44 : 30, bh = 13, gap = 3;
    const chPer = Math.floor((labW - 14) / 5.3);
    const rows = o.cats.map((c) => { const ln = wrap(c, chPer); return { ln, h: Math.max(ns * (bh + gap) + 12, ln.length * 12 + 10, (o.side && o.side.length ? 0 : 0)) }; });
    if (o.side) rows.forEach((r, i) => { r.h = Math.max(r.h, (o.side[i] || []).length * 12 + 10); });
    const total = rows.reduce((a, r) => a + r.h, 0), H = top + total + 44;
    const max = o.max || niceMax([].concat.apply([], o.series.map((s) => s.values)));
    const x0 = W - labW, pw = x0 - left - 40;
    let g = o.legend === false ? '' : legend(o.legendItems || o.series.map((s) => [s.key, s.name, s.color]), W, 14);
    const stp = max <= 12 ? 2 : max / 5; for (let t = 0; t <= max + 1e-6; t += stp) { const x = x0 - (t / max) * pw; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.grid + '"/>' + NUMT(x, H - 22, fmt(t, 0), { size: 9, fill: C.mute }); }
    g += T(x0 - pw / 2, H - 6, o.xTitle || 'النسبة المئوية (%)', { size: 9.5, fill: C.mute });
    (o.marks || []).forEach((m) => { const x = x0 - (m.v / max) * pw; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.mute + '" stroke-dasharray="3 3"/>' + T(x, top - 4, m.t, { size: 8.5, fill: C.mute }); });
    let y = top;
    o.cats.forEach((c, i) => {
      const r = rows[i], pad = (r.h - ns * (bh + gap) + gap) / 2;
      if (i > 0) g += '<line x1="8" y1="' + y + '" x2="' + W + '" y2="' + y + '" stroke="' + C.hair + '"/>';
      r.ln.forEach((l, k) => { g += T(x0 + labW - 8, y + r.h / 2 + 3.5 + (k - (r.ln.length - 1) / 2) * 12, l, { anchor: 'end', size: 10, bold: true }); });
      (o.side && o.side[i] || []).forEach((l, k, arr) => { g += T(8, y + r.h / 2 + 3.5 + (k - (arr.length - 1) / 2) * 12, l.t, { anchor: 'start', size: 8.6, fill: l.fill || C.ink, bold: !!l.bold }); });
      o.series.forEach((s, j) => {
        const v = s.values[i], by = y + pad + j * (bh + gap), col = (o.colorOf && o.colorOf(i, j)) || s.color;
        const meta = da({ cat: c, series: s.key, v: dnum(v) });
        if (!isNum(v)) { g += '<g class="bar"' + meta + '>' + T(x0 - 4, by + 10, NAV, { anchor: 'end', size: 9, fill: C.mute }) + '</g>'; return; }
        const w = Math.max(1.5, (v / max) * pw), lab = o.labelOf ? o.labelOf(i, j, v) : fmt(v) + (o.unit === '' ? '' : '%') + (o.mark && o.mark(i, j) || '');
        g += '<g class="bar"' + meta + '><rect x="' + (x0 - w) + '" y="' + by + '" width="' + w + '" height="' + bh + '" fill="' + col + '"/>' + NUMT(x0 - w - 4, by + 10.3, lab, { anchor: 'end', size: 9.5, bold: j === 0 || o.series.length === 1, halo: !!o.marks }) + '</g>';
      });
      y += r.h;
    });
    g += '<line x1="' + x0 + '" y1="' + top + '" x2="' + x0 + '" y2="' + (H - 34) + '" stroke="' + C.mute + '"/>';
    return frame(W, H, o.title, g, o.cap, o.id);
  }
  /** انحراف عن المرجع: أعمدة موجبة/سالبة حول خط الصفر (النقاط المئوية)، الإشارة مكتوبة صراحة. */
  function divChart(o) {
    const W = 520, labW = o.labW || 170, left = 44, top = 30, rowH = 20, chPer = Math.floor((labW - 14) / 5.3);
    const rows = o.cats.map((c) => wrap(c, chPer)), hs = rows.map((l) => Math.max(rowH, l.length * 12 + 8)), H = top + hs.reduce((a, b) => a + b, 0) + 44;
    const m = niceMax(o.values.map((v) => (isNum(v) ? Math.abs(v) : null)), 5), step = m <= 10 ? 2 : m <= 20 ? 5 : m / 4;
    const x1 = W - labW - 8, xl = left, pw = x1 - xl, zx = xl + pw / 2, half = pw / 2 - 30;
    let g = legend([['p', o.posName, C.school], ['n', o.negName, C.gap]], W, 14);
    for (let t = -m; t <= m + 1e-6; t += step) { const x = zx + (t / m) * half; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.grid + '"/>' + NUMT(x, H - 22, (t > 0 ? '+' : t < 0 ? '−' : '') + fmt(Math.abs(t), 0), { size: 9, fill: C.mute }); }
    g += T((xl + x1) / 2, H - 6, o.xTitle, { size: 9.5, fill: C.mute });
    let y = top;
    o.cats.forEach((c, i) => {
      const v = o.values[i], h = hs[i], cy = y + h / 2;
      if (i > 0) g += '<line x1="8" y1="' + y + '" x2="' + W + '" y2="' + y + '" stroke="' + C.hair + '"/>';
      rows[i].forEach((l, k) => { g += T(W - 8, cy + 3.5 + (k - (rows[i].length - 1) / 2) * 12, l, { anchor: 'end', size: 10, bold: true }); });
      const meta = da({ cat: c, v: dnum(v) });
      if (!isNum(v)) g += '<g class="bar"' + meta + '>' + T(zx, cy + 3.5, NAV, { size: 9, fill: C.mute }) + '</g>';
      else { const w = Math.max(1.5, Math.abs(v) / m * half), x = v >= 0 ? zx : zx - w, lab = (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v)); g += '<g class="bar"' + meta + '><rect x="' + x + '" y="' + (cy - 7) + '" width="' + w + '" height="14" fill="' + (v >= 0 ? C.school : C.gap) + '"/>' + NUMT(v >= 0 ? zx + w + 4 : zx - w - 4, cy + 3.8, lab, { anchor: v >= 0 ? 'start' : 'end', size: 9.5, bold: true }) + '</g>'; }
      y += h;
    });
    g += '<line x1="' + zx + '" y1="' + top + '" x2="' + zx + '" y2="' + (H - 34) + '" stroke="' + C.mute + '"/>';
    return frame(W, H, o.title, g, o.cap, o.id);
  }
  /** شريط واحد مكدّس 100% (توزيع المستويات) بقيم مكتوبة وأسماء مباشرة تحت كل شريحة. */
  function stackedChart(o) {
    const W = 520, H = 100, x0 = W - 20, pw = W - 40; let x = x0; let g = '';
    const tot = LV.reduce((a, l) => a + (isNum(o.pcts[l[0]]) ? o.pcts[l[0]] : 0), 0);
    if (!(tot > 0)) return frame(W, 40, o.title, T(W / 2, 24, NAV, { fill: C.mute }), '', o.id);
    LV.forEach((l) => {
      const v = o.pcts[l[0]]; if (!isNum(v)) return; const w = v / tot * pw, cx = x - w / 2, dark = l[0] === 'high' || l[0] === 'veryLow';
      g += '<g class="bar"' + da({ cat: l[1], series: l[0], v: dnum(v) }) + '><rect x="' + (x - w) + '" y="12" width="' + w + '" height="34" fill="' + l[2] + '" stroke="#fff" stroke-width="1.5"/>';
      g += w > 40 ? NUMT(cx, 34, fmt(v) + '%', { size: 11, bold: true, fill: dark ? '#fff' : C.ink }) : NUMT(cx, 60, fmt(v) + '%', { size: 10, bold: true });
      g += '</g>' + T(cx, w > 40 ? 62 : 74, l[1], { size: 9.5, fill: C.ink }); x -= w;
    });
    g += T(W / 2, H - 6, o.xTitle || 'نسبة طلبة المدرسة المختبرين في كل مستوى أداء (%) — الترتيب من اليمين: ' + LV.map((l) => l[1]).join(' ← '), { size: 9.5, fill: C.mute });
    return frame(W, H, o.title, g, o.cap, o.id);
  }
  /** مشاركة: شريط واحد (مختبرون / غير مختبرين) بالأعداد والنسبة. */
  function partChart(P, title, id) {
    const W = 520, H = 112, x0 = W - 20, pw = W - 40;
    if (!P || !isNum(P.tested) || !isNum(P.untested) || !(P.enrolled > 0)) return frame(W, 40, title, T(W / 2, 24, NAV, { fill: C.mute }), '', id);
    const wt = P.tested / P.enrolled * pw, wu = P.untested / P.enrolled * pw;
    let g = '<g class="bar"' + da({ cat: 'المختبرون', series: 'tested', v: P.tested }) + '><rect x="' + (x0 - wt) + '" y="14" width="' + wt + '" height="32" fill="' + C.school + '" stroke="#fff" stroke-width="1.5"/></g>' +
      '<g class="bar"' + da({ cat: 'غير المختبرين', series: 'untested', v: P.untested }) + '><rect x="' + (x0 - wt - wu) + '" y="14" width="' + wu + '" height="32" fill="' + C.gap + '" stroke="#fff" stroke-width="1.5"/></g>';
    g += NUMT(x0 - wt / 2, 35, fmt(P.tested / P.enrolled * 100) + '%', { size: 12, bold: true, fill: '#fff' });
    g += T(x0 - wt / 2, 64, 'المختبرون', { size: 10, bold: true }) + NUMT(x0 - wt / 2, 78, String(P.tested) + ' طالبًا', { size: 9.5 }).replace(' طالبًا', '');
    const cu = x0 - wt - wu / 2;
    g += NUMT(cu, 35, fmt(P.untested / P.enrolled * 100) + '%', { size: 10.5, bold: true, fill: C.ink });
    g += T(cu, 64, 'غير المختبرين', { size: 10, bold: true }) + NUMT(cu, 78, String(P.untested), { size: 9.5 });
    g += T(W / 2, H - 6, 'عدد الطلبة المسجلين = ' + P.enrolled + ' (100%) — نسبة المشاركة ' + fmt(P.rate) + '%', { size: 9.5, fill: C.mute });
    return frame(W, H, title, g, '', id);
  }
  /** خطوط عبر الأعوام بترتيب زمني من اليسار إلى اليمين؛ المحور الرأسي يبدأ من 0؛ غياب النقطة = فجوة لا صفر. */
  function lineChart(o) {
    const W = 520, H = 212, L = 56, R = 52, top = 34, bot = 52, pw = W - L - R, ph = H - top - bot, pad = 34;
    const max = o.max || niceMax([].concat.apply([], o.series.map((s) => s.values)));
    const n = o.years.length, xs = o.years.map((y, i) => (n === 1 ? L + pw / 2 : L + pad + i / (n - 1) * (pw - 2 * pad)));
    const yy = (v) => top + ph - (v / max) * ph;
    let g = legend(o.series.map((s) => [s.key, s.name, s.color]), W, 16);
    const stp = max <= 12 ? 2 : max / 5; for (let t = 0; t <= max + 1e-6; t += stp) { g += '<line x1="' + L + '" y1="' + yy(t) + '" x2="' + (W - R) + '" y2="' + yy(t) + '" stroke="' + (t === 0 ? C.mute : C.grid) + '"/>' + NUMT(L - 6, yy(t) + 3, fmt(t, 0), { anchor: 'end', size: 9, fill: C.mute }); }
    o.years.forEach((y, i) => { g += NUMT(xs[i], H - bot + 16, y, { size: 10, bold: true }); });
    g += T((L + W - R) / 2, H - 8, o.xTitle || 'عام التطبيق (الأقدم إلى الأحدث ←)', { size: 9.5, fill: C.mute }) + T(11, top + ph / 2, o.yTitle || 'النسبة المئوية (%)', { size: 9.5, fill: C.mute, rot: -90 });
    // وضع القيم: الأعلى فوق نقطته، والأدنى تحتها، والمتوسطة بجانبها (مع هالة بيضاء) لتفادي التداخل.
    const byX = {}; o.series.forEach((s, si) => s.values.forEach((v, i) => { if (isNum(v)) (byX[i] = byX[i] || []).push({ si, v }); }));
    const pos = {}; Object.keys(byX).forEach((i) => { const arr = byX[i].slice().sort((a, b) => b.v - a.v); arr.forEach((e, k) => { pos[i + ':' + e.si] = arr.length === 1 ? 'up' : k === 0 ? 'up' : k === arr.length - 1 ? 'dn' : 'side'; }); });
    o.series.forEach((s, si) => {
      const pts = []; s.values.forEach((v, i) => { if (isNum(v)) pts.push([xs[i], yy(v), v, o.years[i], i]); });
      if (pts.length > 1) g += '<polyline points="' + pts.map((p) => p[0] + ',' + p[1]).join(' ') + '" fill="none" stroke="' + s.color + '" stroke-width="' + (si === 0 ? 2.6 : 1.9) + '" stroke-linejoin="round"/>';
      pts.forEach((p) => {
        const ps_ = pos[p[4] + ':' + si], lo = { size: 9, fill: si === 2 ? C.mute : s.color, bold: true, halo: true };
        const mk = si === 0 ? '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="' + s.color + '"/>' : si === 1 ? '<rect x="' + (p[0] - 3.4) + '" y="' + (p[1] - 3.4) + '" width="6.8" height="6.8" fill="' + s.color + '"/>' : '<path d="M' + p[0] + ' ' + (p[1] - 4.5) + 'L' + (p[0] + 4.5) + ' ' + (p[1] + 3.8) + 'L' + (p[0] - 4.5) + ' ' + (p[1] + 3.8) + 'Z" fill="' + s.color + '"/>';
        const lab = fmt(p[2]) + '%', right = p[4] === o.years.length - 1;
        const t = ps_ === 'up' ? NUMT(p[0], p[1] - 9, lab, lo) : ps_ === 'dn' ? NUMT(p[0], p[1] + 16, lab, lo) : NUMT(p[0] + (right ? 10 : -10), p[1] + 3.4, lab, Object.assign({ anchor: right ? 'start' : 'end' }, lo));
        g += '<g class="pt"' + da({ series: s.key, year: p[3], v: p[2] }) + '>' + mk + t + '</g>';
      });
    });
    const miss = o.series.filter((s) => s.values.some((v) => !isNum(v))).map((s) => s.name);
    return frame(W, H, o.title, g, (o.cap || '') + (o.series.length > 1 ? ' عند تقارب القيم تُكتب قيم كل عام كاملة في الجدول المجاور.' : '') + (miss.length ? ' الأعوام التي لا قيمة لها غير مرسومة (غير متاحة في البطاقة وليست صفرًا).' : ''), o.id);
  }

  // ═══ طبقة الجداول والمكونات ══════════════════════════════════
  function table(cls, head, rows, o) {
    o = o || {};
    return '<table class="' + cls + '"><thead><tr>' + head.map((h) => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr' + (r.cls ? ' class="' + r.cls + '"' : '') + '>' + (r.cells || r).map((c) => '<td>' + (c == null ? '<span class="na">' + NAV + '</span>' : c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  }
  const kpi = (lab, val, sub, kind) => '<div class="kpi ' + (kind || '') + '"><div class="kl">' + lab + '</div><div class="kv">' + val + '</div>' + (sub ? '<div class="ks">' + sub + '</div>' : '') + '</div>';
  const callout = (kind, title, body) => '<div class="callout ' + kind + '"><b>' + title + '</b>' + body + '</div>';
  const ul = (arr, tg) => '<ul>' + arr.filter(Boolean).map((x) => '<li>' + esc(clean(x)) + (tg ? ' ' + tag(tg) : '') + '</li>').join('') + '</ul>';

  // ═══ بناء الفصول ═════════════════════════════════════════════
  function build(input, opts) {
    opts = opts || {};
    const A = input && input.A;
    if (!A || !A.ok) throw new Error('NafsReportHtml: لا يوجد تحليل صالح');
    const S = A.school || {}, P = A.participation, ps = A.subjects.filter((s) => s.present), yrs = A.years || [];
    const txt = (k) => (S[k] && S[k].text ? clean(S[k].text) : '');
    const schoolName = clean(input.schoolName) || txt('name') || 'اسم المدرسة غير متوفر في البطاقة';
    const now = input.now ? new Date(input.now) : new Date();
    const dateAr = (() => { try { return isNaN(now) ? '' : now.toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { year: 'numeric', month: 'long', day: 'numeric' }); } catch (_) { return ''; } })();
    const latest = A.latest;
    const stats = { charts: 0, tables: 0 };
    const chapters = []; // {id,title,html,land}
    const add = (id, title, html, o) => chapters.push(Object.assign({ id, title, html }, o || {}));
    const reviewTargets = ps.some((s) => s.targets && Object.keys(s.targets).some((y) => s.targets[y] && s.targets[y].status === 'review'));
    const tgtNote = reviewTargets ? callout('warn', 'تنبيه حول المستهدفات الرسمية', 'قُرئت مستهدفات نافس (2023 / 2026 / 2030) من البطاقة، وبعض أرقامها مقصوص أو غير مكتمل الظهور في ملف PDF، لذلك وُسمت «تحتاج إلى مراجعة». يُرجى مطابقتها مع البطاقة الأصلية قبل اعتمادها في أي قرار. ' + tag('src')) : '';

    // ── الغلاف ─────────────────────────────────────────────
    const coverMeta = [['المرحلة', txt('stage')], ['الصف', txt('grade')], ['جنس المدرسة', txt('gender')], ['إدارة التعليم', txt('admin')], ['العام الدراسي', txt('year')], ['الرقم الوزاري', txt('code')]].filter((r) => r[1]);
    const cover = '<section class="cover"><div class="cv-band"></div><div class="cv-in"><div class="cv-kicker">تقييم نافس · تقرير تحليلي</div><h1>التقرير التحليلي لنتائج نافس<br>وخطة التحسين</h1><div class="cv-school">' + esc(schoolName) + '</div>' +
      '<table class="cv-meta"><tbody>' + coverMeta.map((r) => '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>').join('') + '</tbody></table>' +
      '<p class="cv-note">أُعدّ هذا التقرير آليًا اعتمادًا على «بطاقة نافس» الرسمية للمدرسة بوصفها المصدر الوحيد للنتائج. النتائج والمستهدفات الرسمية مأخوذة من البطاقة كما وردت، أما التحليل والتوصيات والمستهدفات المقترحة فهي اجتهادات تحليلية تحتاج إلى مراجعة فريق المدرسة واعتماد قيادتها.' + (A.imageMode ? ' ملاحظة: البطاقة المرفوعة صورة بلا نص؛ لم تُقرأ أي قيمة آليًا، وأدخل المستخدم الأرقام يدويًا من صورة البطاقة وأقرّ بصحتها، وما لم يُدخل يظهر «غير متاح».' : '') + '</p>' +
      '<div class="cv-foot">تاريخ إعداد التقرير: ' + esc(dateAr) + (S.printedAt ? ' · تاريخ طباعة البطاقة: <bdi class="n">' + esc(S.printedAt) + '</bdi>' : '') + '</div></div></section>';

    // ── الفهرس (يُملأ بعد معرفة الفصول) ───────────────────────

    // ── 1) الملخص التنفيذي (لوحة مؤشرات) ─────────────────────
    const ov = A.overall.prof;
    const prevY = yrs[yrs.length - 2] || '';
    const topP = (A.priority || []).filter((p) => p.complete).slice(0, 5);
    const chg = A.overall.change && A.overall.change.d2526;
    const arrow = (v) => (isNum(v) ? '<i class="ar ' + (v > 0 ? 'up' : v < 0 ? 'dn' : 'eq') + '"></i>' : '');
    const chgPill = (v) => (isNum(v) ? '<span class="chg ' + (v > 0 ? 'up' : v < 0 ? 'dn' : 'eq') + '">' + arrow(v) + (v > 0 ? 'ارتفاع ' : v < 0 ? 'انخفاض ' : 'ثبات ') + (v === 0 ? '' : '<bdi class="n">' + fmt(Math.abs(v), 1) + '</bdi> نقطة') + '</span>' : '<span class="na">' + NAV + '</span>');
    const withTg = ps.filter((s) => s.targetGap && s.targetGap.met != null && isNum(s.targetGap.gapPp));
    const belowS = withTg.filter((s) => !s.targetGap.met), aboveS = withTg.filter((s) => s.targetGap.met), noTgS = ps.filter((s) => !withTg.includes(s));
    const topOne = topP[0];
    const kCard = (cls, lab, val, sub, st, d) => '<div class="kc ' + cls + '"' + da(d || {}) + '><div class="kl">' + lab + '</div><div class="kv">' + val + '</div>' + (st ? '<div class="kst">' + st + '</div>' : '') + (sub ? '<div class="ks">' + sub + '</div>' : '') + '</div>';
    const cards = '<div class="kc4">' +
      kCard('teal', 'الإتقان في ' + esc(A.overall.label) + ' ' + esc(latest), pc(ov[latest]), 'مقارنة بعام ' + esc(prevY) + ' ' + tag('src'), chgPill(chg), { kpi: 'overall', v: dnum(ov[latest]) }) +
      kCard('navy', 'نسبة المشاركة في الاختبار', pc(P.rate), tag('calc'), isNum(P.tested) ? '<span class="st">اختبر <bdi class="n">' + P.tested + '</bdi> من <bdi class="n">' + P.enrolled + '</bdi></span>' : '', { kpi: 'rate', v: dnum(P.rate) }) +
      kCard(belowS.length ? 'amber' : (withTg.length ? 'teal' : 'gray'), 'مواد دون المستهدف الرسمي ' + esc(latest), withTg.length ? '<bdi class="n">' + belowS.length + '</bdi> من <bdi class="n">' + withTg.length + '</bdi>' : '<span class="na">' + NAV + '</span>', withTg.length ? (belowS.length ? esc(belowS.map((s) => s.ar).join('، ')) : 'جميع المواد تحقق مستهدفها') : '', withTg.length ? '<span class="st ' + (belowS.length ? 'bad' : 'ok') + '">' + (belowS.length ? 'تحتاج إلى تدخل' : 'متحقق') + '</span>' : '', { kpi: 'below', v: withTg.length ? belowS.length : '' }) +
      kCard(topOne ? 'amber' : 'gray', 'أعلى مجال أولوية للتدخل', topOne ? '<span class="kvs">' + esc(topOne.subdomain) + '</span>' : '<span class="na">' + NAV + '</span>', topOne ? esc(topOne.subjectAr) + ' · الدرجة <bdi class="n">' + topOne.score + '</bdi> / 12 ' + tag('calc') : '', topOne ? '<span class="st bad">شدة ' + esc(topOne.severityAr) + '</span>' : '', { kpi: 'top', v: topOne ? topOne.score : '' }) + '</div>';
    const partPanel = '<div class="panel"><h3 class="hl">المشاركة في الاختبار <span class="pleg"><span><i class="sw t"></i>مختبرون</span><span><i class="sw u"></i>غير مختبرين</span> ' + tag('calc') + '</span></h3>' + (isNum(P.tested) && P.enrolled > 0 ? '<div class="pstats">' +
      [['المسجلون', P.enrolled, 'enrolled'], ['المختبرون', P.tested, 'tested'], ['غير المختبرين', P.untested, 'untested'], ['نسبة المشاركة', P.rate, 'rate']].map((x) => '<div' + da({ part: x[2], v: dnum(x[1]) }) + '><span>' + x[0] + '</span><b>' + (x[2] === 'rate' ? pc(x[1]) : nm(x[1], 0)) + '</b></div>').join('') + '</div>' +
      '<div class="pbar"' + da({ part: 'bar', tested: P.tested, untested: P.untested }) + '><i class="t" style="width:' + (P.tested / P.enrolled * 100) + '%"></i><i class="u" style="width:' + (P.untested / P.enrolled * 100) + '%"></i></div>' : '<p class="na">' + NAV + '</p>') + '</div>';
    const rev = (t) => (t && t.status === 'review' ? ' <span class="rv">(تحتاج مراجعة)</span>' : '');
    const gpRow = (s) => {
      const t26 = s.targets && s.targets['2026'], t30 = s.targets && s.targets['2030'], cur = s.current.prof, tg = s.targetGap;
      const v26 = t26 && isNum(t26.value) ? t26.value : null, v30 = t30 && isNum(t30.value) ? t30.value : null;
      const g30 = v30 != null && isNum(cur) ? r1(v30 - cur) : null;
      const cls = tg && tg.met === true ? 'ok' : tg && tg.met === false ? 'bad' : 'na';
      const stT = tg && isNum(tg.gapPp) ? (tg.met ? 'متحقق — يتجاوز بـ <bdi class="n">' + fmt(Math.abs(tg.gapPp)) + '</bdi> نقطة' : 'دون المستهدف بـ <bdi class="n">' + fmt(tg.gapPp) + '</bdi> نقطة') : 'المستهدف الرسمي ' + NAV;
      return '<div class="gp ' + cls + '"' + da({ gp: s.id, cur: dnum(cur), t26: dnum(v26), t30: dnum(v30), gap26: dnum(tg && tg.gapPp), gap30: dnum(g30) }) + '><div class="gh"><b>' + esc(s.ar) + '</b><span class="st ' + cls + '">' + stT + '</span></div>' +
        '<div class="trk"><i class="fill" style="width:' + (isNum(cur) ? Math.min(100, Math.max(0, cur)) : 0) + '%"></i>' + (v26 != null ? '<i class="tk a" style="right:' + Math.min(100, v26) + '%"></i>' : '') + (v30 != null ? '<i class="tk b" style="right:' + Math.min(100, v30) + '%"></i>' : '') + '</div>' +
        '<div class="gn"><span>الحالي <b>' + pc(cur) + '</b></span><span><i class="sw t26"></i>مستهدف 2026: ' + (v26 != null ? '<b>' + pc(v26, 0) + '</b>' + rev(t26) + (tg && isNum(tg.gapPp) ? (tg.met ? ' · يتجاوزه بـ ' : ' · الفجوة ') + nm(Math.abs(tg.gapPp)) + ' نقطة' : '') : '<span class="na">' + NAV + '</span>') + '</span><span><i class="sw t30"></i>مستهدف 2030: ' + (v30 != null ? '<b>' + pc(v30, 0) + '</b>' + rev(t30) + (g30 != null ? (g30 <= 0 ? ' · يتجاوزه بـ ' : ' · الفجوة ') + nm(Math.abs(g30)) + ' نقطة' : '') : '<span class="na">' + NAV + '</span>') + '</span></div></div>';
    };
    const gapPanel = '<div class="panel brk"><h3>الفعلي مقابل المستهدف الرسمي لكل مادة</h3>' + (ps.length ? '<div class="trkleg"><span><i class="sw s"></i>الحالي</span><span><i class="sw t26"></i>مستهدف 2026</span><span><i class="sw t30"></i>مستهدف 2030</span><span class="mute">المقياس 0–100% · الفجوة = المستهدف − الحالي بالنقاط المئوية ' + tag('calc') + '</span></div>' +
      (belowS.length ? '<div class="grp bad">مواد تحتاج إلى تدخل</div>' + belowS.map(gpRow).join('') : '') + (aboveS.length ? '<div class="grp ok">مواد حققت المستهدف أو تجاوزته</div>' + aboveS.map(gpRow).join('') : '') + (noTgS.length ? '<div class="grp na">مواد مستهدفها الرسمي غير متاح</div>' + noTgS.map(gpRow).join('') : '') : '<p class="na">' + NAV + '</p>') + '</div>';
    const chgRows = [{ ar: A.overall.label, prev: ov[prevY], cur: ov[latest], d: chg, k: 'overall' }].concat(ps.map((s) => ({ ar: s.ar, prev: s.series.school.prof ? s.series.school.prof[prevY] : null, cur: s.current.prof, d: s.trend && s.trend.prof && s.trend.prof.school ? s.trend.prof.school.d2526 : null, k: s.id }))).filter((r) => isNum(r.d));
    const mx = Math.max.apply(null, [1].concat(chgRows.map((r) => Math.abs(r.d))));
    const chgPanel = chgRows.length ? '<div class="panel"><h3>التغير عن العام السابق (' + esc(prevY) + ' ← ' + esc(latest) + ')</h3>' + chgRows.map((r) => '<div class="cr"' + da({ chg: r.k, d: dnum(r.d) }) + '><span class="cn">' + esc(r.ar) + '</span><span class="cv"><bdi class="n">' + fmt(r.prev) + '%</bdi> ← <bdi class="n">' + fmt(r.cur) + '%</bdi></span><span class="dv"><i class="ax"></i><i class="bb ' + (r.d >= 0 ? 'up' : 'dn') + '" style="' + (r.d >= 0 ? 'left:50%' : 'right:50%') + ';width:' + (Math.abs(r.d) / mx * 46) + '%"></i></span>' + chgPill(r.d) + '</div>').join('') + '<p class="note">كل عام فوج مختلف من الطلبة؛ هذه مقارنة بين أفواج وليست تتبعًا لنفس الطلبة، ولا يُحكم بأن أي تغير جوهري. ' + tag('src') + '</p></div>' : '';
    add('c-exec', 'الملخص التنفيذي', '<h2>الملخص التنفيذي</h2>' + cards + partPanel + chgPanel + gapPanel +
      '<h3>أبرز ما تكشفه النتائج</h3>' + ul(A.executive, 'ana') +
      '<h3>أعلى الفجوات أولوية للتدخل</h3>' + (topP.length ? table('t', ['الترتيب', 'المادة', 'المجال الفرعي', 'نسبة المدرسة', 'درجة الشدة'], topP.map((p, i) => [ar(i + 1), esc(p.subjectAr), esc(p.subdomain), pc(p.current), '<b class="n">' + p.score + '</b> / 12 — ' + esc(p.severityAr) + ' ' + tag('calc')])) : '<p class="na">لا تتوفر بيانات مجالات فرعية كافية لترتيب الأولويات.</p>') + tgtNote + '<p class="note">كل رقم في التقرير موسوم بمصدره (من البطاقة / محسوب / تحليل / مقترح / غير متاح)؛ شرح الوسوم في ختام التقرير.</p>', {});
    stats.tables += 1;

    // ── 2) النتائج العامة والمشاركة ──────────────────────────
    const partRows = [['إجمالي عدد الطلبة', nm(P.enrolled, 0), tag('src')], ['عدد الطلبة المختبرين', nm(P.tested, 0), tag('src')], ['غير المختبرين', nm(P.untested, 0), tag('calc')], ['نسبة المشاركة', pc(P.rate), tag('calc')], ['نسبة غير المختبرين', pc(P.untestedRate), tag('calc')]];
    const ovRows = yrs.map((y) => [esc(y), pc(ov[y]), tag(isNum(ov[y]) ? 'src' : 'na')]);
    const subjCmp = barsChart({ id: 'A-compare', title: 'نسبة الإتقان ' + latest + ': المدرسة مقابل إدارة التعليم والمملكة', cats: ps.map((s) => s.ar), series: SER.map((s) => ({ key: s[0], name: s[1], color: s[2], values: ps.map((x) => x.series[s[0]] && x.series[s[0]].prof ? x.series[s[0]].prof[latest] : null) })), cap: 'المصدر: بطاقة نافس. محور النسب يبدأ من الصفر.' });
    const tv = (s, y) => (s.targets && s.targets[y] && isNum(s.targets[y].value) ? s.targets[y].value : null);
    const anyRev = ps.some((s) => ['2026', '2030'].some((y) => s.targets && s.targets[y] && s.targets[y].status === 'review' && isNum(s.targets[y].value)));
    const sideT = ps.map((s) => {
      const tg = s.targetGap, v30 = tv(s, '2030'), cur = s.current.prof, L = [];
      L.push({ t: tg && isNum(tg.gapPp) ? (tg.met ? 'المستهدف 2026 متحقق (يتجاوزه بـ ' + fmt(Math.abs(tg.gapPp)) + ' نقطة)' : 'الفجوة عن 2026: ' + fmt(tg.gapPp) + ' نقطة') : 'الفجوة عن 2026: ' + NAV, bold: true, fill: tg && tg.met ? C.school : C.gapDark });
      L.push({ t: v30 != null && isNum(cur) ? (cur >= v30 ? 'المستهدف 2030 متحقق (يتجاوزه بـ ' + fmt(r1(cur - v30)) + ' نقطة)' : 'الفجوة عن 2030: ' + fmt(r1(v30 - cur)) + ' نقطة') : 'الفجوة عن 2030: ' + NAV, bold: true, fill: v30 != null && isNum(cur) && cur >= v30 ? C.school : C.gapDark });
      if (['2026', '2030'].some((y) => s.targets && s.targets[y] && s.targets[y].status === 'review')) L.push({ t: '* تحتاج إلى مراجعة', fill: C.mute });
      return L;
    });
    const tgtChart = barsChart({ id: 'B-targets', title: 'نسبة الإتقان الحالية مقابل المستهدفات الرسمية (2026 و2030) والفجوة بالنقاط المئوية', cats: ps.map((s) => s.ar), series: [
      { key: 'cur', name: 'الحالي ' + latest, color: C.school, values: ps.map((s) => s.current.prof) },
      { key: 't26', name: 'المستهدف الرسمي 2026', color: C.t26, values: ps.map((s) => tv(s, '2026')) },
      { key: 't30', name: 'المستهدف الرسمي 2030', color: C.t30, values: ps.map((s) => tv(s, '2030')) }], max: 100, labW: 80, sideW: 128, side: sideT,
      mark: (i, j) => { const s = ps[i], y = j === 1 ? '2026' : j === 2 ? '2030' : null; return y && s.targets && s.targets[y] && s.targets[y].status === 'review' ? '*' : ''; },
      cap: 'الفجوة = المستهدف − الحالي (بالنقاط المئوية). ' + (anyRev ? '* مستهدف يحتاج إلى مراجعة مع البطاقة الأصلية. ' : '') + 'المستهدفات الرسمية مأخوذة من البطاقة كما وردت؛ لا يُعرض هنا أي مستهدف مقترح، والمستهدف غير المتاح يُكتب «غير متاح». ' + tag('src') + ' ' + tag('calc') });
    const ovLine = lineChart({ id: 'C-overall', title: 'نسبة الإتقان في ' + A.overall.label + ' عبر الأعوام (المدرسة)', years: yrs, series: [{ key: 'school', name: 'المدرسة', color: C.school, values: yrs.map((y) => ov[y]) }], cap: 'كل عام فوج مختلف من الطلبة؛ المقارنة بين الأعوام ليست تتبعًا لنفس الطلبة.' });
    const partC = partChart(P, 'المشاركة في اختبار ' + latest + ': المختبرون وغير المختبرين من إجمالي المسجلين', 'D-participation');
    add('c-gen', 'النتائج العامة والمشاركة', '<h2>النتائج العامة والمشاركة</h2><div class="two"><div><h3>المشاركة</h3>' + table('t', ['المؤشر', 'القيمة', 'المصدر'], partRows) + '<p class="note">' + esc(P.note) + '</p></div><div><h3>الإتقان في ' + esc(A.overall.label) + '</h3>' + table('t', ['العام', 'النسبة', 'المصدر'], ovRows) +
      (A.overall.bounds ? '<p class="note">' + esc(A.overall.bounds.note) + ' النطاق الحدّي لعام ' + esc(latest) + ': من ' + pc(A.overall.bounds.low) + ' إلى ' + pc(A.overall.bounds.high) + ' ' + tag('calc') + '</p>' : '') + '</div></div>' + partC + ovLine + subjCmp + tgtChart, {});
    stats.charts += 4; stats.tables += 2;

    // ── 3) تحليل المواد ─────────────────────────────────────
    const hyp = (A.hypotheses || []);
    ps.forEach((s) => {
      const yrsS = yrs.filter((y) => s.series.school.prof && (y in s.series.school.prof));
      const rowsT = yrs.map((y) => [esc(y)].concat(SER.map((e) => pc(s.series[e[0]] && s.series[e[0]].prof ? s.series[e[0]].prof[y] : null))).concat(SER.map((e) => nm(s.series[e[0]] && s.series[e[0]].avg ? s.series[e[0]].avg[y] : null, 2))));
      const trend = lineChart({ id: 'C-' + s.id, title: s.ar + ': نسبة الإتقان عبر الأعوام', years: yrs, series: SER.map((e) => ({ key: e[0], name: e[1], color: e[2], values: yrs.map((y) => (s.series[e[0]] && s.series[e[0]].prof ? s.series[e[0]].prof[y] : null)) })) });
      const lv = stackedChart({ id: 'L-' + s.id, title: s.ar + ': توزيع طلبة المدرسة على مستويات الأداء ' + latest, pcts: s.levels ? s.levels.pcts : {}, cap: s.levels && s.levels.sum ? 'مجموع النسب المنشورة ' + fmt(s.levels.sum) + '% (فرق التقريب في البطاقة).' : '' });
      const subs = s.subs || [];
      const subChart = subs.length ? barsChart({ id: 'F-' + s.id, title: s.ar + ': نسبة الإتقان في المجالات الفرعية ' + latest, cats: subs.map((x) => x.name), series: SER.map((e) => ({ key: e[0], name: e[1], color: e[2], values: subs.map((x) => x[e[0]]) })), labW: 170, cap: 'القيم من بطاقة نافس؛ محور النسب يبدأ من الصفر.' }) : '';
      const gapSubs = subs.filter((x) => isNum(x.gapBench)).sort((a, b) => b.gapBench - a.gapBench);
      const gapC = gapSubs.length > 1 ? divChart({ id: 'G-' + s.id, title: s.ar + ': فرق المدرسة عن المرجع الأعلى (إدارة التعليم أو المملكة) في كل مجال فرعي', cats: gapSubs.map((x) => x.name), values: gapSubs.map((x) => x.gapBench), posName: 'أعلى من المرجع الأعلى', negName: 'دون المرجع الأعلى', xTitle: 'الفرق بالنقاط المئوية (المدرسة − أعلى المرجعين)', cap: 'الإشارة مكتوبة مع كل قيمة. الأعمدة المرتبة من الأقوى إلى الأضعف؛ تفاصيلها في الجدول التالي. ' + tag('calc') }) : '';
      const strong = subs.filter((x) => isNum(x.gapBench) && x.gapBench > 0).sort((a, b) => b.gapBench - a.gapBench);
      const weak = subs.filter((x) => isNum(x.gapBench) && x.gapBench <= 0).sort((a, b) => a.gapBench - b.gapBench);
      const pri = (A.priority || []).filter((p) => p.subject === s.id).slice(0, 3);
      const cnt = s.levels && s.levels.counts;
      add('c-' + s.id, 'تحليل مادة ' + s.ar, '<h2>' + s.icon + ' ' + esc(s.ar) + '</h2><div class="kpis k4">' +
        kpi('نسبة الإتقان ' + esc(latest), pc(s.current.prof), 'متوسط الدرجة ' + nm(s.current.avg, 2)) +
        kpi('مقارنة بإدارة التعليم', sgn(s.vs.profAdmin, 1, ' نقطة'), tag('calc')) + kpi('مقارنة بالمملكة', sgn(s.vs.profKingdom, 1, ' نقطة'), tag('calc')) +
        kpi('الفجوة عن المستهدف الرسمي', s.targetGap && isNum(s.targetGap.gapPp) ? (s.targetGap.met ? 'متحقق' : nm(s.targetGap.gapPp) + ' نقطة') : NAV, s.targetGap && isNum(s.targetGap.target) ? 'المستهدف ' + pc(s.targetGap.target, 0) + ' ' + tag('src') : '', s.targetGap && s.targetGap.met ? 'ok' : 'bad') + '</div>' +
        '<h3>الإتقان ومتوسط الدرجة عبر الأعوام</h3>' + table('t', ['العام', 'إتقان المدرسة', 'إتقان الإدارة', 'إتقان المملكة', 'متوسط المدرسة', 'متوسط الإدارة', 'متوسط المملكة'], rowsT) + '<p class="note">المصدر: بطاقة نافس ' + tag('src') + ' · الإتقان نسبة مئوية والمتوسط درجة.</p>' + trend + lv +
        (cnt ? table('t', ['المستوى', 'النسبة', 'العدد التقديري'], LV.map((l) => [esc(l[1]), pc(s.levels.pcts[l[0]]), nm(cnt[l[0]], 0) + ' ' + tag('calc')])) + '<p class="note">' + esc(s.levels.countsNote) + '</p>' : '') +
        (subs.length ? '<h3>المجالات الفرعية</h3>' + subChart + gapC + table('t', ['المجال الفرعي', 'المدرسة', 'الإدارة', 'المملكة', 'الفرق عن المرجع الأعلى'], subs.map((x) => [esc(x.name), pc(x.school), pc(x.admin), pc(x.kingdom), sgn(x.gapBench, 1, ' نقطة') + ' ' + tag('calc')])) : '<p class="na">لا تتوفر بيانات المجالات الفرعية لهذه المادة في البطاقة.</p>') +
        '<div class="two"><div class="box ok"><h4>نقاط القوة ' + tag('ana') + '</h4>' + (strong.length ? ul(strong.map((x) => x.name + ': ' + fmt(x.school) + '% (أعلى من المرجع الأعلى بـ ' + fmt(x.gapBench) + ' نقطة)')) : '<p>لا مجال فرعي يتجاوز المرجعين معًا.</p>') + '</div>' +
        '<div class="box bad"><h4>نقاط الضعف والفجوات ' + tag('ana') + '</h4>' + (weak.length ? ul(weak.map((x) => x.name + ': ' + fmt(x.school) + '% (دون المرجع الأعلى بـ ' + fmt(Math.abs(x.gapBench)) + ' نقطة)')) : '<p>لا مجال فرعي دون المرجعين.</p>') + '</div></div>' +
        (pri.length ? '<h3>فجوات الأولوية في المادة</h3>' + table('t', ['المجال الفرعي', 'الشدة', 'الدرجة', 'الفرق عن المرجع الأعلى'], pri.map((p) => [esc(p.subdomain), esc(p.severityAr), '<bdi class="n">' + p.score + '</bdi> / 12 ' + tag('calc'), sgn(p.gapBench, 1, ' نقطة')])) + '<p class="note">الأدلة الكاملة لكل فجوة في فصل «ترتيب الأولويات».</p>' : '') +
        '<div class="two rd"><div><h3>قراءة تحليلية</h3>' + ul(s.interpretation, 'ana') + '</div><div><h3>حدود هذه القراءة</h3>' + ul(s.limits) + '</div></div>');
      stats.charts += 3 + (subs.length ? 1 : 0) + (gapC ? 1 : 0); stats.tables += 3;
    });

    // ── 4) الفرضيات والأسباب المحتملة ───────────────────────────
    const groups = [['confirmed', 'مؤكَّد بالأدلة المتاحة (وصف لما تُظهره الأرقام)'], ['hypothesis', 'فرضيات محتملة تحتاج إلى تحقق من سجلات المدرسة'], ['unknown', 'غير معروف ولا تُجيب عنه البطاقة']];
    add('c-why', 'قراءة الأسباب المحتملة', '<h2>قراءة الأسباب المحتملة</h2>' + callout('info', 'تنبيه منهجي', 'تُظهر البطاقة «ما حدث» ولا تُفسّر «لماذا حدث». الأسباب أدناه فرضيات للنقاش ولا يجوز اعتمادها كحقائق قبل التحقق منها من سجلات المدرسة وملاحظات الصفوف.') +
      groups.map((g) => { const rows = hyp.filter((h) => h.cls === g[0]); return rows.length ? '<h3>' + esc(g[1]) + '</h3>' + table('t', ['البند', 'الدليل / ما يلزم للتحقق', 'الوسم'], rows.map((h) => [esc(h.title), esc(h.evidence || h.verify || '—') + (h.verify && h.evidence ? '<br><span class="mute">للتحقق: ' + esc(h.verify) + '</span>' : ''), tag(h.tag || 'ana')])) : ''; }).join(''));
    stats.tables += 3;

    // ── 5) الأولويات ────────────────────────────────────────
    const prAll = (A.priority || []);
    const sevCol = (p) => (p.severity === 'high' ? C.sevHigh : p.severity === 'medium' ? C.sevMed : p.severity === 'low' ? C.sevLow : C.line);
    const prChart = prAll.length ? barsChart({ id: 'E-priority', title: 'ترتيب المجالات الفرعية حسب درجة شدة الفجوة (من 12)، الأعلى أولًا', cats: prAll.map((p) => p.subjectAr + ' — ' + p.subdomain), series: [{ key: 'sc', name: 'درجة الشدة', color: C.sevMed, values: prAll.map((p) => p.score) }], max: 12, labW: 190, xTitle: 'درجة الشدة (0–12)', unit: '', colorOf: (i) => sevCol(prAll[i]), labelOf: (i, j, v) => v + ' · ' + prAll[i].severityAr, marks: [{ v: 6, t: 'متوسطة من 6' }, { v: 9, t: 'مرتفعة من 9' }], legendItems: [['h', 'مرتفعة (9 فأكثر)', C.sevHigh], ['m', 'متوسطة (6–8)', C.sevMed], ['l', 'منخفضة (أقل من 6)', C.sevLow]], cap: 'الدرجة محسوبة بقاعدة معلنة (أدناه)، ودرجة الشدة مكتوبة بجانب كل عمود مع مستواها. ' + tag('calc') }) : '';
    add('c-pri', 'ترتيب الأولويات ومعاييره', '<h2>ترتيب الأولويات ومعاييره</h2>' + callout('info', esc(A.rule.title), esc(A.rule.text)) + prChart +
      (prAll.length ? table('t', ['#', 'المادة / المجال الفرعي', 'المدرسة', 'المرجع', 'الفرق', 'الدرجة', 'الشدة'], prAll.map((p, i) => [ar(i + 1), esc(p.subjectAr) + ' — ' + esc(p.subdomain), pc(p.current), esc(p.benchmarkText), sgn(p.gapBench, 1, ' نقطة'), '<bdi class="n">' + p.score + '</bdi>' + (p.complete ? '' : ' (غير مكتملة)'), esc(p.severityAr)])) + '<p class="note">' + tag('calc') + ' درجة الشدة وترتيبها محسوبان بقاعدة المنهجية أعلاه؛ «الأهمية/الأثر» لا تُحتسب تلقائيًا بل يحددها فريق المدرسة.</p>' : '<p class="na">لا تتوفر مجالات فرعية لترتيب الأولويات.</p>'));
    stats.charts += 1; stats.tables += 1;

    // ── 6) التوصيات ─────────────────────────────────────────
    add('c-rec', 'التوصيات', '<h2>التوصيات</h2>' + callout('warn', 'طبيعة التوصيات', 'التوصيات التالية مقترحات تحليلية مبنية على أرقام البطاقة، وليست قرارات رسمية. تعتمدها قيادة المدرسة بعد مواءمتها مع سجلاتها الداخلية وإمكاناتها. ' + tag('sug')) +
      ps.map((s) => '<h3>' + esc(s.icon + ' ' + s.ar) + '</h3>' + ul(s.steps, 'sug')).join('') +
      '<h3>توصيات على مستوى المدرسة</h3>' + ul((A.integrated || []).map((i) => i.title + ' — ' + i.description), 'sug'));

    // ── 7) خطة التحسين (جداول عريضة) ────────────────────────
    const planHead = ['#', 'الفجوة / المجال', 'الدليل من البطاقة', 'المستهدف المقترح', 'الإجراء', 'المسؤول', 'المدة', 'مؤشر الأداء', 'دليل التحقق', 'قياس الأثر', 'موعد المراجعة'];
    const planRow = (it, i, s) => {
      const p = s ? (A.priority || []).find((x) => x.subject === s.id && x.subdomain === it.subdomain) : null;
      const gapTxt = p ? p.subdomain + ' (' + fmt(p.current) + '% مقابل ' + fmt(Math.max(isNum(p.admin) ? p.admin : -1, isNum(p.kingdom) ? p.kingdom : -1)) + '%)' : (it.subdomain || (s ? 'المادة كلها' : 'مستوى المدرسة'));
      const ev = p ? p.evidence : (s && s.targetGap && isNum(s.targetGap.gapPp) ? 'نسبة الإتقان ' + fmt(s.current.prof) + '% والفجوة عن المستهدف الرسمي ' + fmt(s.targetGap.gapPp) + ' نقطة' : (it.risk ? 'خطر: ' + it.risk : '—'));
      const base = isNum(it.baseline) ? fmt(it.baseline) : null;
      const tg = isNum(it.target) ? '<bdi class="n">' + fmt(it.target) + (p ? '%' : '') + '</bdi> ' + tag('sug') : (p && isNum(p.interim) ? '<bdi class="n">' + fmt(p.interim) + '%</bdi> (مرحلي) ' + tag('sug') : 'يحدده فريق المدرسة ' + tag('sug'));
      return [ar(i + 1), esc(gapTxt) + (it.title ? '<br><span class="mute">' + esc(it.id || '') + '</span>' : ''), esc(ev), tg, '<b>' + esc(it.title) + '</b><br>' + esc(it.description), esc(it.owner) + (it.support ? '<br><span class="mute">بدعم: ' + esc(it.support) + '</span>' : ''), '<span style="white-space:nowrap">أسبوع <bdi class="n">' + it.startWeek + '–' + it.endWeek + '</bdi></span>', esc(it.kpi), esc(it.evidence), 'مقارنة «' + esc(it.kpi) + '» بخط الأساس (' + (base ? '<bdi class="n">' + esc(base) + '</bdi>' : 'يُقاس قبل التنفيذ') + ')', 'نهاية الأسبوع <bdi class="n">' + it.endWeek + '</bdi> ' + tag('sug')];
    };
    let planHtml = '<h2>خطة التحسين</h2>' + callout('warn', 'اقتراحات لا قرارات', 'كل ما في هذه الجداول من مسؤوليات ومدد ومستهدفات مرحلية ومؤشرات هو اقتراح مبني على أرقام البطاقة. المستهدفات الرسمية وحدها هي التي وردت في البطاقة؛ أما المستهدف المقترح للمدرسة فيحدده فريقها. المدد بالأسابيع نسبةً إلى تاريخ بدء التنفيذ الذي تحدده المدرسة، ولا تُقدَّم كتواريخ تقويمية. المستهدف المرحلي المقترح لكل مجال فرعي = نسبة المدرسة الحالية + ' + ((ps[0] && ps[0].subs && ps[0].subs[0] && ps[0].subs[0].interimStep) || 8) + ' نقاط مئوية، وهو اقتراح قابل للتعديل وليس مستهدفًا رسميًا.');
    (A.subjectPlans || []).forEach((sp) => { const s = ps.find((x) => x.id === sp.subject); planHtml += '<h3>' + esc(sp.icon + ' ' + sp.ar) + '</h3><p class="goal">' + esc(sp.goal) + ' ' + tag('sug') + '</p>' + table('t plan', planHead, sp.items.map((it, i) => planRow(it, i, s))); stats.tables += 1; });
    planHtml += '<h3>مبادرات على مستوى المدرسة</h3>' + table('t plan', planHead, (A.integrated || []).map((it, i) => planRow(it, i, null))); stats.tables += 1;
    add('c-plan', 'خطة التحسين', planHtml, { land: true });

    // ── 8) المتابعة وقياس الأثر ─────────────────────────────
    const tr = A.tracking || [];
    const trChart = barsChart({ id: 'T-follow', title: 'الإتقان الحالي مقابل المستهدف الرسمي 2026 (للمتابعة)', cats: tr.map((t) => t.ar), series: [{ key: 'b', name: 'خط الأساس ' + latest, color: C.school, values: tr.map((t) => t.baseline) }, { key: 'o', name: 'المستهدف الرسمي 2026', color: C.t26, values: tr.map((t) => (t.official ? t.official.value : null)) }], max: 100, labW: 90, mark: (i, j) => (j === 1 && tr[i].official && tr[i].official.status === 'review' ? '*' : ''), cap: 'تُضاف قياسات المتابعة الفعلية داخل البرنامج، فيظهر تقدم الإتقان نحو المستهدفين الرسمي والمقترح. ' + (tr.some((t) => t.official && t.official.status === 'review') ? '* مستهدف يحتاج إلى مراجعة. ' : '') }); // مصدر القيم: A.tracking
    add('c-follow', 'المتابعة وقياس الأثر', '<h2>المتابعة وقياس الأثر</h2><p>تقاس فاعلية الخطة بمقارنة نتائج القياسات الدورية الداخلية بخط الأساس المأخوذ من البطاقة، ثم بنتائج الجولة التالية من نافس. تغيّر الأفواج بين الأعوام يجعل المقارنة غير قاطعة، لذلك يُرجَّح الحكم بمجموع الأدلة لا بقياس واحد.</p>' + trChart +
      table('t', ['المادة', 'خط الأساس ' + esc(latest), 'المستهدف الرسمي 2026', 'المستهدف الرسمي 2030', 'المستهدف المقترح للمدرسة', 'الفجوة عن الرسمي', 'آخر قياس متابعة'], tr.map((t) => [esc(t.ar), pc(t.baseline) + ' ' + tag('src'), pc(t.official && t.official.value, 0) + (t.official && t.official.status === 'review' ? ' <span class="mute">(تحتاج مراجعة)</span>' : ''), pc(t.official2030 && t.official2030.value, 0) + (t.official2030 && t.official2030.status === 'review' ? ' <span class="mute">(تحتاج مراجعة)</span>' : ''), t.proposed && isNum(t.proposed.value) ? pc(t.proposed.value) + ' ' + tag('sug') : 'لم يحدده الفريق بعد ' + tag('sug'), sgn(t.gapOfficial, 1, ' نقطة'), t.last ? pc(t.last.value) + ' (' + esc(t.last.label || t.last.at || '') + ')' : 'لا قياس مُدخل بعد'])) +
      '<h3>الجدول الزمني المقترح (12 أسبوعًا)</h3>' + table('t', ['الأسبوع', 'محور العمل', 'المهام', 'المخرج', 'المسؤول'], (A.roadmap || []).map((r) => ['<bdi class="n">' + r.week + '</bdi>', esc(r.focus), esc(r.tasks), esc(r.deliverable), esc(r.owner)])) + '<p class="note">' + tag('sug') + ' الجدول مقترح للاسترشاد، وتُحدّد المدرسة تاريخ البدء والمراجعات الفعلية.</p>');
    stats.charts += 1; stats.tables += 2;

    // ── 9) الخاتمة والقرارات ────────────────────────────────
    const below = ps.filter((s) => s.targetGap && !s.targetGap.met && isNum(s.targetGap.gapPp)), above = ps.filter((s) => s.targetGap && s.targetGap.met);
    const dq = A.dataQuality, okChecks = (A.checks || []).filter((c) => c.ok).length;
    add('c-end', 'الخاتمة والقرارات المقترحة', '<h2>الخاتمة والقرارات المقترحة على القيادة</h2><p>سجّلت المدرسة ' + pc(ov[latest]) + ' في الإتقان المشترك للمواد الثلاث في ' + esc(latest) + '. ' + (below.length ? 'تقع ' + below.map((s) => s.ar).join(' و') + ' دون المستهدف الرسمي، ' : '') + (above.length ? 'بينما تتجاوز ' + above.map((s) => s.ar).join(' و') + ' مستهدفها الرسمي. ' : '') + 'ويتركز الجهد الأعلى أثرًا في ' + (topP.length ? '«' + esc(topP[0].subdomain) + '» في ' + esc(topP[0].subjectAr) + ' وما يليه من مجالات الأولوية.' : 'المجالات الأدنى إتقانًا.') + ' ' + tag('ana') + '</p>' +
      '<h3>قرارات مقترحة تحتاج اعتماد قيادة المدرسة</h3>' + ul([
        'اعتماد فريق بيانات نافس وتسمية قائد له وتحديد موعد شهري ثابت لمراجعة المؤشرات.',
        'تحديد مستهدفات المدرسة المقترحة لكل مادة بعد مطابقة المستهدفات الرسمية مع البطاقة الأصلية' + (reviewTargets ? ' (بعضها وُسم «تحتاج إلى مراجعة»)' : '') + '.',
        topP.length ? 'إطلاق التدخلات الخاصة بأعلى الفجوات: ' + topP.slice(0, 3).map((p) => p.subjectAr + ' — ' + p.subdomain).join('، ') + '.' : 'تحديد المجالات الأولى بالتدخل بعد استكمال بيانات المجالات الفرعية.',
        'تخصيص زمن علاجي أسبوعي ومسؤول عن كل تدخل، واعتماد قياس قبلي وبعدي داخلي.',
        P.untested > 0 ? 'معالجة أسباب غياب الطلبة غير المختبرين (' + P.untested + ' طالبًا) لتحسين تمثيل النتائج.' : null,
      ], 'sug') +
      '<h3>جودة البيانات ومحددات التقرير</h3>' + table('t', ['البند', 'النتيجة'], [['قيم البطاقة المقروءة', '<bdi class="n">' + dq.total + '</bdi> قيمة'], ['قيم موثّقة بالتحقق الآلي', '<bdi class="n">' + dq.verified + '</bdi>'], ['قيم تحتاج إلى مراجعة', '<bdi class="n">' + dq.review + '</bdi>'], ['قيم غير متاحة في المصدر', '<bdi class="n">' + dq.missing + '</bdi>'], ['قيم متعارضة', '<bdi class="n">' + dq.conflict + '</bdi>'], ['فحوص الاتساق الحسابي الناجحة', '<bdi class="n">' + okChecks + '</bdi> من <bdi class="n">' + (A.checks || []).length + '</bdi>']]) +
      '<h3>شرح وسوم المصادر</h3><div class="legend">' + ['src', 'calc', 'ana', 'sug', 'na'].map((k) => tag(k) + ' ' + ({ src: 'قيمة منقولة من بطاقة نافس كما وردت.', calc: 'محسوبة من قيم البطاقة بعملية معلنة.', ana: 'استنتاج تحليلي من القيم، وليس معلومة رسمية.', sug: 'اقتراح (مستهدف/إجراء/مسؤول) يحتاج اعتماد المدرسة، وليس رسميًا.', na: 'غير موجودة في البطاقة؛ لا تُعامل كصفر.' }[k])).join('<br>') + '</div>' +
      '<ul class="lim"><li>التقرير يعتمد على نتائج مجمّعة للمدرسة؛ لا يحدد طلابًا بعينهم ولا يصلح لتكوين مجموعات دعم فردية دون بيانات المدرسة الداخلية.</li><li>لا تتضمن البطاقة هامش خطأ أو دلالة إحصائية، فلا يُحكم بأن أي تغير جوهري.</li><li>الأسباب المذكورة فرضيات، والتوصيات والمستهدفات المقترحة اجتهادات تحليلية لا قرارات رسمية.</li></ul>');
    stats.tables += 2;

    // ── التجميع ─────────────────────────────────────────────
    const tocEntries = chapters.map((c) => ({ id: c.id, title: c.title }));
    const tp = opts.tocPages || null;
    const toc = '<section class="toc"><h2>الفهرس</h2><ol>' + tocEntries.map((e, i) => '<li><a href="#' + e.id + '"><span class="tt">' + esc(e.title) + '</span><span class="dots"></span><span class="pn">' + (tp && tp[i] ? '<bdi class="n">' + tp[i] + '</bdi>' : '') + '</span></a></li>').join('') + '</ol></section>';
    const body = cover + toc + chapters.map((c) => '<section class="ch' + (c.land ? ' land' : '') + '" id="' + c.id + '">' + c.html + '</section>').join('');
    const hdr = JSON.stringify('تقرير نافس التحليلي — ' + schoolName);
    const FONTS_NOW = FONTS || (typeof self !== 'undefined' ? self.NafsReportFonts : null); // الخطوط تُحمَّل عند الحاجة فقط (تصدير PDF) — NafsLoader.ensureFonts
    const fontCss = FONTS_NOW && opts.fonts !== false ? '@font-face{font-family:NafsTajawal;font-weight:400;src:url(data:font/ttf;base64,' + FONTS_NOW.regular + ') format("truetype")}@font-face{font-family:NafsTajawal;font-weight:700;src:url(data:font/ttf;base64,' + FONTS_NOW.bold + ') format("truetype")}' : '';
    const fam = '"NafsTajawal","Tajawal","Segoe UI","Arial",sans-serif';
    const mb = 'font:9pt ' + fam + ';color:#4A596C;direction:rtl';
    const css = fontCss + `
@page{size:A4;margin:18mm 14mm 17mm;@top-center{content:${hdr};${mb};border-bottom:1pt solid #0D9488;padding-bottom:3pt;width:100%}@bottom-center{content:"صفحة " counter(page);${mb}}}
@page cover{margin:0;@top-center{content:none;border:none}@bottom-center{content:none}}
@page land{size:A4 landscape;margin:16mm 12mm 15mm;@top-center{content:${hdr};${mb};border-bottom:1pt solid #0D9488;padding-bottom:3pt;width:100%}@bottom-center{content:"صفحة " counter(page);${mb}}}
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:${fam};font-size:10pt;line-height:1.6;color:${C.ink};direction:rtl}
bdi.n{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
.na{color:#8A1F17;font-style:normal}.mute{color:${C.mute};font-size:9pt}
section.cover{page:cover;height:297mm;position:relative;break-after:page;overflow:hidden;background:linear-gradient(180deg,#0B2A4A 0,#0B2A4A 46%,#fff 46%)}
.cv-band{position:absolute;inset:0 0 auto 0;height:12mm;background:#0D9488}
.cv-in{padding:42mm 22mm 0}.cv-kicker{color:#7FE3D6;font-size:12pt;font-weight:700}
.cv-in h1{color:#fff;font-size:30pt;line-height:1.35;margin:6mm 0 10mm}.cv-school{color:#fff;font-size:17pt;font-weight:700;padding:5mm 0;border-top:1.5pt solid #0D9488;margin-bottom:42mm}
table.cv-meta{border-collapse:collapse;width:100%;margin-top:6mm}.cv-meta th{width:34%;text-align:right;color:${C.second};font-weight:400;font-size:11pt;padding:3.2mm 0;border-bottom:.6pt solid ${C.line}}.cv-meta td{font-weight:700;font-size:11.5pt;color:${C.ink};padding:3.2mm 0;border-bottom:.6pt solid ${C.line}}
.cv-note{font-size:10pt;color:${C.second};margin-top:10mm;line-height:1.8}.cv-foot{position:absolute;bottom:14mm;right:22mm;left:22mm;font-size:10pt;color:${C.second}}
section.toc{break-after:page}section.toc h2{margin-top:0}.toc ol{list-style:none;padding:0;margin:8mm 0}.toc li{padding:2.6mm 0;border-bottom:.5pt dashed ${C.line}}.toc a{display:flex;gap:8px;color:${C.ink};text-decoration:none;font-size:12pt}.toc .dots{flex:1}.toc .pn{min-width:8mm;text-align:left;font-weight:700;color:#0D9488}
section.ch{break-before:page}section.land{page:land}
h2{font-size:19pt;color:${C.navy};margin:0 0 5mm;padding-bottom:2mm;border-bottom:2pt solid #0D9488;break-after:avoid}h3{font-size:12.5pt;color:#12406E;margin:5mm 0 2mm;break-after:avoid}h4{margin:0 0 2mm;font-size:11pt}
p{margin:0 0 3mm;orphans:3;widows:3}.note{font-size:8.8pt;color:${C.mute}}.goal{font-weight:700}
ul{margin:0 0 3mm;padding-inline-start:6mm}li{margin-bottom:1.4mm;break-inside:avoid}ul.lim{font-size:9pt;color:${C.mute}}
.tg{display:inline-block;font-size:8.5pt;font-weight:700;padding:0 4px;border-radius:3px;border:.7pt solid;vertical-align:middle;line-height:1.5;white-space:nowrap}
.tg.src{color:#05603A;border-color:#05603A;background:#E6F6EE}.tg.calc{color:#0A4B8F;border-color:#0A4B8F;background:#E8F1FB}.tg.ana{color:#5B2A86;border-color:#5B2A86;background:#F2EAF9}.tg.sug{color:#8A5100;border-color:#8A5100;background:#FDF0E1;border-style:dashed}.tg.na{color:#8A1F17;border-color:#8A1F17;background:#FDECEB}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-bottom:4mm}.kpis.k4{grid-template-columns:repeat(4,1fr)}.kpi{border:.8pt solid ${C.line};border-top:3pt solid ${C.school};border-radius:2mm;padding:2.6mm 3mm;break-inside:avoid;background:#fff}.kpi.ok{border-top-color:${C.school}}.kpi.bad{border-top-color:${C.gap}}
.kc4{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin-bottom:4mm}.kc{border:.8pt solid ${C.line};border-top:3pt solid ${C.navy};border-radius:2mm;padding:2.6mm 3mm;background:#fff;break-inside:avoid;display:flex;flex-direction:column;gap:.8mm;min-width:0}.kc.teal{border-top-color:${C.school}}.kc.amber{border-top-color:${C.gap}}.kc.gray{border-top-color:#94A3B8}.kc .kv{font-size:20pt}.kc .kvs{font-size:11.5pt;line-height:1.4;display:block}
.kst{margin:.4mm 0}.st{display:inline-block;font-size:8.4pt;font-weight:700;color:${C.navy}}.st.ok{color:#0A5C5B}.st.bad{color:${C.gapDark}}
.st.ok::before,.st.bad::before{content:"";display:inline-block;width:2.4mm;height:2.4mm;margin-inline-end:1.2mm;vertical-align:-.1mm;background:currentColor}.st.ok::before{border-radius:50%}.st.bad::before{clip-path:polygon(50% 0,100% 100%,0 100%)}
.chg{display:inline-flex;align-items:center;gap:1.2mm;font-size:8.4pt;font-weight:700;white-space:nowrap}.chg.up{color:#0A5C5B}.chg.dn{color:${C.gapDark}}.chg.eq{color:${C.mute}}
i.ar{display:inline-block;width:2.4mm;height:2.4mm;background:currentColor}i.ar.up{clip-path:polygon(50% 0,100% 100%,0 100%)}i.ar.dn{clip-path:polygon(0 0,100% 0,50% 100%)}i.ar.eq{height:.6mm}
.panel{border:.8pt solid ${C.line};border-radius:2mm;padding:3mm 3.4mm;margin:0 0 4mm;break-inside:avoid;background:#fff}.panel h3{margin:0 0 2mm;font-size:11pt}.panel.brk{break-inside:auto}.panel.brk h3,.trkleg,.grp{break-after:avoid}
.panel h3.hl{display:flex;justify-content:space-between;align-items:center;gap:3mm}.panel h3.hl .pleg{font-weight:400;margin:0}
.kc{padding:2mm 3mm}.kc .kv{font-size:17pt}.panel{padding:2.4mm 3.2mm;margin-bottom:3mm}.cr{padding:.7mm 0}.gp{padding:1mm 0 1.2mm}.gh{margin-bottom:.8mm}.grp{margin:1.4mm 0 .6mm}.trkleg{margin-bottom:1mm}.gn{margin-top:1mm}.kst{margin:0}.pstats{margin-bottom:1.6mm}
.pstats{display:grid;grid-template-columns:repeat(4,1fr);gap:2mm;margin-bottom:2.4mm}.pstats div{display:flex;flex-direction:column}.pstats span{font-size:8.5pt;color:${C.mute}}.pstats b{font-size:13pt;color:${C.navy};line-height:1.3}
.pbar{display:flex;height:4mm;background:#fff}.pbar i{display:block;height:100%;border-inline-end:.4mm solid #fff}.pbar .t{background:${C.school}}.pbar .u{background:${C.gap}}.pleg{display:flex;gap:4mm;font-size:8.4pt;color:${C.mute};margin-top:1.4mm;align-items:center}
i.sw{display:inline-block;width:2.6mm;height:2.6mm;margin-inline-end:1mm;vertical-align:-.3mm}i.sw.t{background:${C.school}}i.sw.u{background:${C.gap}}i.sw.s{background:${C.school}}i.sw.t26{background:${C.t26}}i.sw.t30{background:${C.t30}}
.cr{display:grid;grid-template-columns:34mm 30mm 1fr 30mm;gap:2mm;align-items:center;padding:1.3mm 0;border-bottom:.4pt solid #EEF2F6;font-size:8.6pt}.cr:last-of-type{border-bottom:0}.cn{font-weight:700;color:${C.navy};font-size:8.4pt}.cv{color:${C.ink};white-space:nowrap}
.dv{position:relative;display:block;height:3.4mm;direction:ltr}.dv .ax{position:absolute;left:50%;top:-.6mm;bottom:-.6mm;width:.4pt;background:${C.mute}}.dv .bb{position:absolute;top:.4mm;bottom:.4mm}.dv .bb.up{background:${C.school}}.dv .bb.dn{background:${C.gap}}
.trkleg{display:flex;flex-wrap:wrap;gap:1mm 4mm;font-size:8.5pt;margin-bottom:2mm;align-items:center}.grp{font-size:8.8pt;font-weight:700;margin:2.2mm 0 1.2mm;padding-bottom:.8mm;border-bottom:.6pt solid ${C.line}}.grp.bad{color:${C.gapDark}}.grp.ok{color:#0A5C5B}.grp.na{color:${C.mute}}
.gp{padding:1.6mm 0 2mm;break-inside:avoid}.gh{display:flex;justify-content:space-between;align-items:baseline;gap:3mm;margin-bottom:1.2mm}.gh b{font-size:10.4pt;color:${C.navy}}
.trk{position:relative;height:4.6mm;background:#EEF2F6}.trk .fill{position:absolute;right:0;top:0;bottom:0;background:${C.school}}.trk .tk{position:absolute;top:-1mm;bottom:-1mm;width:.9mm;margin-right:-.45mm}.trk .tk.a{background:${C.t26}}.trk .tk.b{background:${C.t30}}
.gn{display:flex;flex-wrap:wrap;gap:.6mm 5mm;font-size:8.6pt;margin-top:1.4mm;color:${C.ink}}.gn b{color:${C.navy}}.rv{color:${C.gapDark};font-size:8.5pt}
.kl{font-size:8.6pt;color:${C.mute}}.kv{font-size:19pt;font-weight:700;color:${C.navy};line-height:1.3}.ks{font-size:8.5pt;color:${C.mute}}
.two{display:grid;grid-template-columns:1fr 1fr;gap:5mm}.two>div{min-width:0}.rd{font-size:9.2pt}.rd h3{margin-top:2mm}
.box{border:.8pt solid ${C.line};border-radius:2mm;padding:3mm;break-inside:avoid}.box.ok{background:#F1FAF5}.box.bad{background:#FFF8EB}
.callout{border-radius:2mm;padding:3mm 4mm;margin:3mm 0 5mm;border:.8pt solid;break-inside:avoid;font-size:9.8pt}.callout b{display:block;margin-bottom:1mm}.callout.info{background:#EFF6FF;border-color:#9EC5F8}.callout.warn{background:#FFF8EB;border-color:#F0C27B}
.legend{line-height:2.2;font-size:9.5pt}
table.t{width:100%;border-collapse:collapse;margin:2mm 0 4mm;font-size:9.2pt;table-layout:auto}table.t th{background:#0B2A4A;color:#fff;padding:1.8mm 2mm;text-align:right;font-weight:700;border:.5pt solid #0B2A4A}table.t td{padding:1.6mm 2mm;border:.5pt solid ${C.line};vertical-align:top;overflow-wrap:anywhere}table.t tr{break-inside:avoid}table.t tbody tr:nth-child(even){background:#F5F8FB}thead{display:table-header-group}
table.plan{font-size:8.5pt}table.plan th{padding:1.4mm 1.2mm}table.plan td{padding:1.2mm}
figure.chart{margin:2mm 0 4mm;break-inside:avoid;break-after:auto;border:.6pt solid ${C.line};border-radius:2mm;padding:2.4mm 3mm;background:#fff}figcaption{break-after:avoid}figcaption{font-weight:700;font-size:10.5pt;color:${C.navy};margin-bottom:1mm}.cap{font-size:8.5pt;color:${C.mute}}svg{display:block;max-width:100%}
@media screen{body{background:#E9EDF2;padding:12px}section.toc,section.ch{background:#fff}section.cover,section.toc,section.ch{max-width:210mm;margin:0 auto 14px;box-shadow:0 1px 8px rgba(11,42,74,.18);border-radius:2px}section.toc,section.ch{padding:14mm}section.cover{height:297mm}section.land{max-width:297mm}section.ch{break-before:auto}}
`;
    const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + esc('التقرير التحليلي لنتائج نافس — ' + schoolName) + '</title><style>' + css + '</style></head><body>' + body + '</body></html>';
    stats.charts = (html.match(/<figure class="chart">/g) || []).length; stats.tables = (html.match(/<table class="t/g) || []).length;
    return { html, tocEntries, schoolName, stats };
  }

  return { build, _esc: esc };
});

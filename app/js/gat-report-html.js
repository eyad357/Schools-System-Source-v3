/* ════════════════════════════════════════════════════════════
   GatReportHtml — «تقرير تحليل بطاقة القدرات والتحصيلي»: صفحات A4 عربية RTL مهيّأة للطباعة إلى PDF (وللمعاينة)
   ────────────────────────────────────────────────────────────
   • المصدر الوحيد للأرقام: GatAnalysis.build (المبني من البطاقة). لا أرقام ثابتة ولا بيانات مدرسة بعينها.
   • الرسوم SVG مضمّنة (توزيع المستويات، المقارنة بالمرجعيات، المجالات الفرعية، الترتيب) بقيم مكتوبة ومحاور من الصفر.
   • القيمة المفقودة «غير متاح في المصدر» ولا تُرسم صفرًا. المقروء من الرسم يوسم «تقريبي».
   • نفس هوية تقرير نافس البصرية (ألوان، ترويسة، تذييل، خط مضمّن) دون استيراد أي كود منه.
   build(input, {fonts}) → { html, stats, schoolName }     input: { A, now }
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./gat-analysis.js'), (function () { try { return require('./nafs-report-fonts.js'); } catch (_) { return null; } })());
  else root.GatReportHtml = factory(root.GatAnalysis, root.NafsReportFonts);
})(typeof self !== 'undefined' ? self : this, function (GA, FONTS) {
  'use strict';

  const NAV = GA.NA;
  const C = { school: '#0E7C7B', admin: '#355C8C', kingdom: '#A3B0C0', gap: '#D9961F', gapDark: '#9A5B00', ink: '#1B2B3F', mute: '#4A596C', second: '#3A495E', navy: '#0B2A4A', line: '#CBD5E1', grid: '#E6EBF1', hair: '#EEF2F6' };
  const LVC = { high: '#0E7C7B', medium: '#7CC1BC', low: '#E7BB6A', veryLow: '#B8661A' };
  const LVT = { high: '#fff', medium: '#0B2A4A', low: '#0B2A4A', veryLow: '#fff' };
  const SERC = [['school', 'المدرسة', C.school], ['admin', 'إدارة التعليم', C.admin], ['kingdom', 'المملكة', C.kingdom]];
  const FONT = 'NafsTajawal, Tajawal, Arial, sans-serif';
  const isNum = GA.isNum;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const fmt = (v, d) => (isNum(v) ? String(Math.round(v * Math.pow(10, d == null ? 1 : d)) / Math.pow(10, d == null ? 1 : d)) : NAV);
  const pc = (v, d) => (isNum(v) ? '<bdi class="n">' + fmt(v, d) + '%</bdi>' : '<span class="na">' + NAV + '</span>');
  const nm = (v, d) => (isNum(v) ? '<bdi class="n">' + fmt(v, d == null ? 0 : d) + '</bdi>' : '<span class="na">' + NAV + '</span>');
  const sg = (v, d, u) => (isNum(v) ? '<bdi class="n">' + (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), d) + (u || '') + '</bdi>' : '<span class="na">' + NAV + '</span>');
  const TAGS = { src: 'من البطاقة', gr: 'تقريبي من الرسم', calc: 'محسوب', ana: 'تحليل', sug: 'توصية تحليلية', na: NAV };
  const tag = (k) => '<span class="tg ' + k + '">' + esc(TAGS[k]) + '</span>';
  const ST_AR = { verified: 'موثّق', review: 'يحتاج إلى مراجعة', missing: NAV };
  const dateAr = (iso) => { try { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { year: 'numeric', month: 'long', day: 'numeric' }); } catch (_) { return ''; } };

  // ═══ الرسوم ═══════════════════════════════════════════════
  // في RTL يُقاس text-anchor من جهة النص: end = اليمين، start = اليسار (نعكس القيم للمعنى الفيزيائي).
  const T = (x, y, t, o) => { o = o || {}; const a = o.anchor || 'middle', ltr = o.dir === 'ltr', an = ltr || a === 'middle' ? a : (a === 'end' ? 'start' : 'end'); return '<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 10) + '" fill="' + (o.fill || C.ink) + '" text-anchor="' + an + '"' + (o.bold ? ' font-weight="700"' : '') + ' direction="' + (ltr ? 'ltr' : 'rtl') + '">' + esc(t) + '</text>'; };
  const NT = (x, y, t, o) => T(x, y, t, Object.assign({}, o, { dir: 'ltr' }));
  function frame(W, H, title, inner, sub) {
    return '<figure class="chart"><figcaption>' + esc(title) + '</figcaption><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(title) + '" xmlns="http://www.w3.org/2000/svg" font-family="' + FONT + '">' + inner + '</svg>' + (sub ? '<div class="cap">' + sub + '</div>' : '') + '</figure>';
  }
  function legendRow(items, W, y) {
    let x = W - 6, out = '';
    items.forEach((s) => { const lw = String(s[1]).length * 5.6 + 4; out += '<rect x="' + (x - 11) + '" y="' + (y - 9) + '" width="11" height="11" rx="2" fill="' + s[2] + '"/>' + T(x - 16, y, s[1], { anchor: 'end', size: 9.5 }); x -= 16 + lw + 14; });
    return out;
  }

  /** توزيع طلبة المدرسة على مستويات الأداء: شريط مكدّس 100% (المرتفع على اليمين) + جدول القيم أسفله. */
  function chartLevels(t) {
    const W = 520, H = 118, x0 = W - 10, pw = W - 20, bh = 34, y = 40;
    const ls = t.levels.filter((l) => isNum(l.value));
    if (!ls.length) return '';
    const tot = ls.reduce((a, l) => a + l.value, 0) || 1;
    let g = legendRow(t.levels.map((l) => [l.id, l.ar, LVC[l.id]]), W, 14), x = x0;
    ls.forEach((l) => {
      const w = (l.value / tot) * pw; x -= w;
      g += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + bh + '" fill="' + LVC[l.id] + '" stroke="#fff" stroke-width="1.5"/>';
      if (w >= 34) g += NT(x + w / 2, y + bh / 2 + 4, fmt(l.value) + '%' + (l.status === 'review' ? '*' : ''), { size: 11, bold: true, fill: LVT[l.id] });
      else g += NT(x + w / 2, y - 6, fmt(l.value) + '%' + (l.status === 'review' ? '*' : ''), { size: 10, bold: true, fill: C.ink });
    });
    g += '<line x1="' + (x0 - pw) + '" y1="' + (y + bh + 8) + '" x2="' + x0 + '" y2="' + (y + bh + 8) + '" stroke="' + C.line + '"/>';
    [0, 25, 50, 75, 100].forEach((p) => { const px = x0 - (p / 100) * pw; g += '<line x1="' + px + '" y1="' + (y + bh + 8) + '" x2="' + px + '" y2="' + (y + bh + 12) + '" stroke="' + C.mute + '"/>' + NT(px, y + bh + 24, p + '%', { size: 8.5, fill: C.mute }); });
    g += T(x0 - pw / 2, H - 4, 'نسبة طلبة المدرسة المختبرين (%) — الشريط كله = 100%', { size: 9, fill: C.mute });
    const star = ls.some((l) => l.status === 'review') ? 'النسبة المعلَّمة بـ * غير مكتوبة في البطاقة فقُدّرت من عرض الشريحة في الرسم الأصلي.' : '';
    return frame(W, H, 'توزيع طلبة المدرسة على مستويات الأداء — ' + t.title, g, star);
  }

  /** مقارنة متوسط درجة المختبرين: المدرسة / إدارة التعليم / المملكة (محور 0–100 من الصفر). */
  function chartCompare(t) {
    const rows = SERC.map((s) => [s[0], s[1], s[2], t.cmp[s[0]]]).filter((r) => isNum(r[3]));
    if (rows.length < 2 || !isNum(t.cmp.school)) return '';
    const W = 520, labW = 100, left = 44, x0 = W - labW, pw = x0 - left, top = 30, rh = 34, H = top + rows.length * rh + 40;
    let g = '';
    [0, 20, 40, 60, 80, 100].forEach((p) => { const x = x0 - (p / 100) * pw; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.grid + '"/>' + NT(x, H - 22, p, { size: 8.5, fill: C.mute }); });
    g += T(x0 - pw / 2, H - 6, 'متوسط درجة المختبرين (%)' + (t.year ? ' — ' + t.year : ''), { size: 9, fill: C.mute });
    const th = t.thresholds || {};
    [th.high && th.high.min, th.medium && th.medium.min, th.low && th.low.min].filter(isNum).forEach((v) => { const x = x0 - (v / 100) * pw; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.mute + '" stroke-dasharray="3 3"/>' + NT(x, top - 6, v, { size: 8, fill: C.mute }); });
    rows.forEach((r, i) => {
      const by = top + i * rh + 6, w = Math.max(1.5, (r[3] / 100) * pw);
      g += T(x0 + labW - 6, by + 15, r[1], { anchor: 'end', size: 10, bold: true }) + '<rect x="' + (x0 - w) + '" y="' + by + '" width="' + w + '" height="20" fill="' + r[2] + '" rx="2"/>' + NT(x0 - w - 5, by + 14, fmt(r[3], 2) + '%', { anchor: 'end', size: 10, bold: true });
    });
    return frame(W, H, 'مقارنة المتوسط بالمرجعيات — ' + t.title, g, 'الخطوط المتقطعة تمثّل حدود مستويات الأداء المذكورة في البطاقة.' + (t.cmp.status === 'review' ? ' قيم الرسم تحتاج إلى مراجعة.' : ''));
  }

  /** المجالات الفرعية: أعمدة أفقية على خلفية 0–100 مع خط متوسط الاختبار. القيم تقريبية من الرسم. */
  function chartSub(t) {
    const rows = t.subSorted;
    if (!rows.length) return '';
    const W = 520, labW = 110, left = 44, x0 = W - labW, pw = x0 - left, top = 30, rh = 28, H = top + rows.length * rh + 42;
    let g = '';
    [0, 20, 40, 60, 80, 100].forEach((p) => { const x = x0 - (p / 100) * pw; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.grid + '"/>' + NT(x, H - 22, p, { size: 8.5, fill: C.mute }); });
    g += T(x0 - pw / 2, H - 6, 'متوسط المجال (%) — قيم تقريبية مقروءة من الرسم', { size: 9, fill: C.mute });
    rows.forEach((s, i) => {
      const by = top + i * rh + 4, w = Math.max(1.5, (s.value / 100) * pw), col = isNum(t.avg) && s.value < t.avg ? C.gap : C.school;
      g += T(x0 + labW - 6, by + 14, s.name, { anchor: 'end', size: 10, bold: true }) + '<rect x="' + (x0 - pw) + '" y="' + by + '" width="' + pw + '" height="18" fill="' + C.hair + '"/><rect x="' + (x0 - w) + '" y="' + by + '" width="' + w + '" height="18" fill="' + col + '"/>' + NT(x0 - w - 5, by + 13, '≈' + fmt(s.value) + '%', { anchor: 'end', size: 10, bold: true });
    });
    if (isNum(t.avg)) { const x = x0 - (t.avg / 100) * pw; g += '<line x1="' + x + '" y1="' + (top - 4) + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.navy + '" stroke-width="1.5" stroke-dasharray="4 3"/>' + NT(x, top - 8, 'متوسط الاختبار ' + fmt(t.avg), { size: 8.5, fill: C.navy, bold: true }); }
    return frame(W, H, 'المجالات الفرعية — ' + t.title, g, 'الكهرماني = أقل من متوسط الاختبار، التركواز = بمستوى المتوسط أو أعلى.');
  }

  /** الترتيب: شريط 0–100 للنسبة المئوية الترتيبية لكل مرجع. */
  function chartRank(t) {
    const rows = [['kingdom', 'على مستوى المملكة', C.school], ['admin', 'على مستوى إدارة التعليم', C.admin]].map((r) => [r[1], t.ranking[r[0]], r[2]]).filter((r) => r[1] && isNum(r[1].pct));
    if (!rows.length) return '';
    const W = 520, labW = 124, left = 44, x0 = W - labW, pw = x0 - left, top = 26, rh = 40, H = top + rows.length * rh + 40;
    let g = '';
    [0, 25, 50, 75, 100].forEach((p) => { const x = x0 - (p / 100) * pw; g += '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + (H - 34) + '" stroke="' + C.grid + '"/>' + NT(x, H - 22, p, { size: 8.5, fill: C.mute }); });
    g += T(x0 - pw / 2, H - 6, 'النسبة المئوية الترتيبية (100 = الأعلى)', { size: 9, fill: C.mute });
    rows.forEach((r, i) => {
      const by = top + i * rh + 6, w = Math.max(1.5, (r[1].pct / 100) * pw);
      g += T(x0 + labW - 6, by + 15, r[0], { anchor: 'end', size: 10, bold: true }) + '<rect x="' + (x0 - pw) + '" y="' + by + '" width="' + pw + '" height="22" fill="' + C.hair + '"/><rect x="' + (x0 - w) + '" y="' + by + '" width="' + w + '" height="22" fill="' + r[2] + '"/>' + NT(x0 - w - 5, by + 15, fmt(r[1].pct, 2) + '%', { anchor: 'end', size: 10, bold: true });
    });
    return frame(W, H, 'الترتيب النسبي للمدرسة — ' + t.title, g, 'النسبة المئوية الترتيبية = (عدد المدارس − الرتبة) ÷ (عدد المدارس − 1) × 100.');
  }

  // ═══ رسوم إضافية (كلها من قيم البطاقة أو مشتقاتها المحسوبة) ═══════════════
  const LVN = { high: 'مرتفع', medium: 'متوسط', low: 'منخفض', veryLow: 'منخفض جدًا' };
  const gridX = (x0, pw, top, bot, ticks, labelY) => ticks.map((p) => { const x = x0 - (p / 100) * pw; return '<line x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + bot + '" stroke="' + C.grid + '"/>' + NT(x, labelY, p, { size: 8.5, fill: C.mute }); }).join('');

  /** سلّم مستويات الأداء: أربع شرائح بحدود البطاقة + مؤشر متوسط المدرسة وعلامات المرجعيات. */
  function chartBands(t) {
    const D = t.derived; if (!D || !D.bands || !isNum(t.avg)) return '';
    const W = 520, H = 150, x0 = W - 10, pw = W - 20, y = 52, bh = 30, X = (v) => x0 - (v / 100) * pw;
    let g = legendRow([['school', 'متوسط المدرسة ' + fmt(t.avg), C.navy]].concat(isNum(t.cmp.admin) ? [['a', 'إدارة التعليم ' + fmt(t.cmp.admin, 2), C.admin]] : [], isNum(t.cmp.kingdom) ? [['k', 'المملكة ' + fmt(t.cmp.kingdom, 2), '#7C8DA3']] : []), W, 14);
    D.bands.forEach((b) => { const xa = X(b.to), w = X(b.from) - xa; g += '<rect x="' + xa + '" y="' + y + '" width="' + w + '" height="' + bh + '" fill="' + LVC[b.id] + '" stroke="#fff" stroke-width="1.5"/>' + T(xa + w / 2, y + bh / 2 + 4, LVN[b.id], { size: 10, bold: true, fill: LVT[b.id] }); });
    [0].concat(D.bands.map((b) => b.to)).forEach((v) => { g += '<line x1="' + X(v) + '" y1="' + (y + bh) + '" x2="' + X(v) + '" y2="' + (y + bh + 6) + '" stroke="' + C.mute + '"/>' + NT(X(v), y + bh + 18, v, { size: 9, fill: C.mute }); });
    const mk = (v, col, up) => (up ? '<path d="M' + (X(v) - 6) + ' ' + (y - 4) + 'L' + (X(v) + 6) + ' ' + (y - 4) + 'L' + X(v) + ' ' + (y + 6) + 'Z" fill="' + col + '"/><line x1="' + X(v) + '" y1="' + y + '" x2="' + X(v) + '" y2="' + (y + bh) + '" stroke="' + col + '" stroke-width="2"/>' : '<circle cx="' + X(v) + '" cy="' + (y + bh + 34) + '" r="4.5" fill="' + col + '" stroke="#fff"/>');
    if (isNum(t.cmp.admin)) g += mk(t.cmp.admin, C.admin, false);
    if (isNum(t.cmp.kingdom)) g += mk(t.cmp.kingdom, '#7C8DA3', false);
    g += mk(t.avg, C.navy, true) + NT(X(t.avg), y - 12, fmt(t.avg), { size: 11, bold: true, fill: C.navy });
    g += T(x0 - pw / 2, H - 6, 'متوسط الدرجات على مقياس 0–100 (الشرائح بحسب حدود البطاقة)', { size: 9, fill: C.mute });
    return frame(W, H, 'موقع المتوسط على سلّم مستويات الأداء — ' + t.title, g, 'الدوائر أسفل السلّم تمثّل متوسط إدارة التعليم والمملكة بحسب رسم المقارنة في البطاقة.');
  }

  /** حلقة توزيع المستويات مع العدد التقديري. */
  function chartDonut(t) {
    const D = t.derived; const ls = t.levels.filter((l) => isNum(l.value)); if (!ls.length || !D) return '';
    const W = 520, H = 190, cx = 400, cy = 96, R = 70, r = 42, tot = ls.reduce((a, l) => a + l.value, 0) || 1;
    let a0 = -Math.PI / 2, g = '';
    const pt = (rad, ang) => [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)];
    ls.forEach((l) => {
      const ang = (l.value / tot) * Math.PI * 2, a1 = a0 + Math.min(ang, Math.PI * 2 - 0.0001), large = ang > Math.PI ? 1 : 0;
      const p1 = pt(R, a0), p2 = pt(R, a1), p3 = pt(r, a1), p4 = pt(r, a0);
      g += '<path d="M' + p1[0] + ' ' + p1[1] + 'A' + R + ' ' + R + ' 0 ' + large + ' 1 ' + p2[0] + ' ' + p2[1] + 'L' + p3[0] + ' ' + p3[1] + 'A' + r + ' ' + r + ' 0 ' + large + ' 0 ' + p4[0] + ' ' + p4[1] + 'Z" fill="' + LVC[l.id] + '" stroke="#fff" stroke-width="1.5"/>';
      a0 += ang;
    });
    g += NT(cx, cy - 2, isNum(t.tested) ? String(t.tested) : '—', { size: 17, bold: true, fill: C.navy }) + T(cx, cy + 15, 'مختبرًا', { size: 9, fill: C.mute });
    t.levels.forEach((l, i) => {
      const yy = 46 + i * 34, c = D.counts.find((q) => q.id === l.id) || {};
      g += '<rect x="' + 244 + '" y="' + (yy - 11) + '" width="12" height="12" rx="2" fill="' + LVC[l.id] + '"/>' + T(240, yy, l.ar, { anchor: 'end', size: 11, bold: true }) + NT(150, yy, isNum(l.value) ? fmt(l.value) + '%' : '—', { size: 11, bold: true, anchor: 'end' }) + T(138, yy, isNum(c.count) ? '≈ ' + c.count + ' طالبًا' : '', { anchor: 'end', size: 10, fill: C.mute });
    });
    return frame(W, H, 'حصّة كل مستوى من المختبرين (حلقة) — ' + t.title, g, 'عدد الطلبة تقدير حسابي = النسبة × عدد المختبرين، ويُقرَّب لأقرب عدد صحيح.');
  }

  /** أعمدة رأسية: عدد الطلبة التقديري في كل مستوى. */
  function chartCounts(t) {
    const D = t.derived; if (!D) return ''; const cs = D.counts.filter((c) => isNum(c.count)); if (cs.length < 2) return '';
    const W = 520, H = 200, base = 150, top = 30, bw = 70, gap = 34, mx = Math.max.apply(null, cs.map((c) => c.count)) || 1;
    const n = cs.length, total = n * bw + (n - 1) * gap; let x = (W + total) / 2 - bw, g = '<line x1="30" y1="' + base + '" x2="' + (W - 30) + '" y2="' + base + '" stroke="' + C.line + '"/>';
    cs.forEach((c) => {
      const h = Math.max(2, (c.count / mx) * (base - top));
      g += '<rect x="' + x + '" y="' + (base - h) + '" width="' + bw + '" height="' + h + '" fill="' + LVC[c.id] + '" rx="3"/>' + NT(x + bw / 2, base - h - 6, String(c.count), { size: 12, bold: true, fill: C.navy }) + NT(x + bw / 2, base + 14, fmt(c.share) + '%', { size: 9.5, fill: C.mute }) + T(x + bw / 2, base + 30, c.ar, { size: 10, bold: true });
      x -= bw + gap;
    });
    return frame(W, H, 'عدد الطلبة التقديري في كل مستوى — ' + t.title, g, 'تقدير حسابي من نسب البطاقة وعدد المختبرين؛ ليس أعدادًا رسمية.');
  }

  /** أعمدة متباينة حول الصفر: القيم الموجبة جهة اليسار (اتجاه الزيادة في بقية الرسوم). */
  function chartDiverge(title, rows, unitLabel, sub, dec) {
    rows = rows.filter((r) => isNum(r.value)); if (!rows.length) return '';
    const W = 520, labW = 150, left = 30, x0 = W - labW, pw = x0 - left, top = 28, rh = 30, H = top + rows.length * rh + 36;
    const mx = Math.max(1, Math.ceil(Math.max.apply(null, rows.map((r) => Math.abs(r.value))) * 1.25)), zero = x0 - pw / 2, k = (pw / 2) / mx;
    let g = '<line x1="' + zero + '" y1="' + (top - 6) + '" x2="' + zero + '" y2="' + (H - 30) + '" stroke="' + C.mute + '"/>' + NT(zero, H - 18, '0', { size: 8.5, fill: C.mute }) + NT(zero - pw / 2, H - 18, '+' + mx, { size: 8.5, fill: C.mute }) + NT(zero + pw / 2, H - 18, '−' + mx, { size: 8.5, fill: C.mute });
    g += T(zero - pw / 2 + 2, top - 12, 'أعلى ◀', { anchor: 'end', size: 8.5, fill: C.school }) + T(zero + pw / 2 - 2, top - 12, '▶ أدنى', { anchor: 'start', size: 8.5, fill: C.gapDark });
    rows.forEach((r, i) => {
      const by = top + i * rh + 3, w = Math.max(1.5, Math.abs(r.value) * k), pos = r.value >= 0, col = pos ? C.school : C.gap;
      g += T(x0 + labW - 6, by + 14, r.label, { anchor: 'end', size: 10, bold: true }) + '<rect x="' + (pos ? zero - w : zero) + '" y="' + by + '" width="' + w + '" height="18" fill="' + col + '" rx="2"/>' + NT(pos ? zero - w - 5 : zero + w + 5, by + 13, (r.value > 0 ? '+' : r.value < 0 ? '−' : '') + fmt(Math.abs(r.value), dec == null ? 1 : dec), { size: 10, bold: true, anchor: pos ? 'end' : 'start' });
    });
    g += T(W / 2, H - 4, unitLabel, { size: 9, fill: C.mute });
    return frame(W, H, title, g, sub);
  }
  const chartGap = (t) => chartDiverge('فارق متوسط المدرسة عن المرجعيات — ' + t.title, [{ label: 'عن إدارة التعليم', value: t.gapAdmin }, { label: 'عن المملكة', value: t.gapKingdom }], 'الفارق بالنقاط المئوية (الأخضر = المدرسة أعلى، الكهرماني = أدنى)', 'الفارق = متوسط المدرسة − متوسط المرجع من رسم المقارنة في البطاقة.', 2);
  const chartSubDev = (t) => (t.derived && t.derived.subDev.length > 1 ? chartDiverge('انحراف المجالات الفرعية عن متوسطها — ' + t.title, t.derived.subDev.map((s) => ({ label: s.name, value: s.dev })), 'الانحراف بالنقاط عن المتوسط البسيط للمجالات (' + fmt(t.derived.subMean) + ')', 'القيم مقدّرة من الرسم؛ المقارنة بين المجالات نفسها.', 1) : '');

  // ── رسوم مقارنة الاختبارين ──
  function chartTestsCompare(A) {
    const ts = A.tests.filter((t) => isNum(t.cmp.school)); if (ts.length < 2) return '';
    const W = 520, H = 230, base = 170, top = 28, ph = base - top, gw = (W - 40) / ts.length, bw = Math.min(40, (gw - 30) / 3);
    let g = legendRow(SERC.map((s) => [s[0], s[1], s[2]]), W, 14);
    [0, 25, 50, 75, 100].forEach((p) => { const y = base - (p / 100) * ph; g += '<line x1="20" y1="' + y + '" x2="' + (W - 20) + '" y2="' + y + '" stroke="' + C.grid + '"/>' + NT(14, y + 3, p, { size: 8, fill: C.mute, anchor: 'end' }); });
    ts.forEach((t, i) => {
      const cx = W - 20 - gw * (i + 0.5); let x = cx + (3 * bw + 2 * 6) / 2 - bw;
      SERC.forEach((s) => { const v = t.cmp[s[0]]; if (isNum(v)) { const h = (v / 100) * ph; g += '<rect x="' + x + '" y="' + (base - h) + '" width="' + bw + '" height="' + h + '" fill="' + s[2] + '" rx="2"/>' + NT(x + bw / 2, base - h - 4, fmt(v, 1), { size: 9, bold: true }); } x -= bw + 6; });
      g += T(cx, base + 18, t.title, { size: 10, bold: true });
    });
    return frame(W, H, 'متوسط المدرسة مقابل إدارة التعليم والمملكة — الاختباران', g, 'متوسط درجة المختبرين (%) كما في رسم المقارنة بالبطاقة.');
  }
  function chartTestsLevels(A) {
    const ts = A.tests.filter((t) => t.levels.some((l) => isNum(l.value))); if (ts.length < 2) return '';
    const W = 520, labW = 124, left = 14, x0 = W - labW, pw = x0 - left, top = 34, rh = 44, H = top + ts.length * rh + 34;
    let g = legendRow(['high', 'medium', 'low', 'veryLow'].map((id) => [id, LVN[id], LVC[id]]), W, 14);
    ts.forEach((t, i) => {
      const y = top + i * rh, ls = t.levels.filter((l) => isNum(l.value)), tot = ls.reduce((a, l) => a + l.value, 0) || 1; let x = x0;
      g += T(x0 + labW - 6, y + 20, t.title, { anchor: 'end', size: 10, bold: true });
      ls.forEach((l) => { const w = (l.value / tot) * pw; x -= w; g += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="28" fill="' + LVC[l.id] + '" stroke="#fff" stroke-width="1.2"/>' + (w >= 28 ? NT(x + w / 2, y + 18, fmt(l.value) + '%', { size: 10, bold: true, fill: LVT[l.id] }) : ''); });
    });
    return frame(W, H, 'توزيع مستويات الأداء — مقارنة الاختبارين', g, 'كل شريط = 100% من طلبة الاختبار المعني.');
  }
  function chartTestsGap(A) {
    const rows = []; A.tests.forEach((t) => { rows.push({ label: t.title + ' — عن المملكة', value: t.gapKingdom }); rows.push({ label: t.title + ' — عن الإدارة', value: t.gapAdmin }); });
    return chartDiverge('فارق المدرسة عن المرجعيات — مقارنة الاختبارين', rows, 'الفارق بالنقاط المئوية (الأخضر = المدرسة أعلى)', 'الفوارق نسبية لكل اختبار مقابل مرجعه.', 2);
  }
  function chartTestsRank(A) {
    const rows = []; A.tests.forEach((t) => { [['kingdom', 'المملكة', C.school], ['admin', 'الإدارة', C.admin]].forEach((r) => { const q = t.ranking[r[0]]; if (q && isNum(q.pct)) rows.push([t.title + ' — ' + r[1], q.pct, r[2]]); }); });
    if (rows.length < 2) return '';
    const W = 520, labW = 160, left = 44, x0 = W - labW, pw = x0 - left, top = 26, rh = 30, H = top + rows.length * rh + 40;
    let g = gridX(x0, pw, top, H - 34, [0, 25, 50, 75, 100], H - 22) + T(x0 - pw / 2, H - 6, 'النسبة المئوية الترتيبية (100 = الأعلى)', { size: 9, fill: C.mute });
    rows.forEach((r, i) => { const by = top + i * rh + 4, w = Math.max(1.5, (r[1] / 100) * pw); g += T(x0 + labW - 6, by + 14, r[0], { anchor: 'end', size: 10, bold: true }) + '<rect x="' + (x0 - pw) + '" y="' + by + '" width="' + pw + '" height="18" fill="' + C.hair + '"/><rect x="' + (x0 - w) + '" y="' + by + '" width="' + w + '" height="18" fill="' + r[2] + '"/>' + NT(x0 - w - 5, by + 13, fmt(r[1], 2) + '%', { anchor: 'end', size: 10, bold: true }); });
    return frame(W, H, 'الترتيب النسبي — مقارنة الاختبارين', g, '');
  }

  // ═══ المحتوى ═════════════════════════════════════════════
  const kc = (label, val, sub, cls) => '<div class="kc ' + (cls || '') + '"><span class="kl">' + esc(label) + '</span><span class="kv">' + val + '</span>' + (sub ? '<span class="ks">' + sub + '</span>' : '') + '</div>';
  function changeBadge(v) { if (!isNum(v)) return '<span class="na">' + NAV + '</span>'; const c = v > 0 ? 'up' : v < 0 ? 'dn' : 'eq'; return '<span class="chg ' + c + '"><i class="ar ' + c + '"></i>' + sg(v, 2, '%') + '</span>'; }
  const bdiNums = (h) => h.replace(/([+−-]?\d+(?:\.\d+)?%?)/g, '<bdi class="n">$1</bdi>');
  const list = (arr, cls) => (arr.length ? '<ul class="' + (cls || '') + '">' + arr.map((x) => '<li>' + bdiNums(esc(x)) + '</li>').join('') + '</ul>' : '<p class="mute">لا توجد بنود مدعومة بالبيانات المتاحة.</p>');

  function kpiBlock(t) {
    const lvl = t.perfLevel ? GA.LV_AR[t.perfLevel] : null;
    return '<div class="kc4">' +
      kc('عدد المختبرين', nm(t.tested), tag('src'), 'navy') +
      kc('متوسط الدرجات', nm(t.avg, 1), tag('src') + (lvl ? ' ضمن مستوى «' + esc(lvl) + '» ' + tag('calc') : ''), 'teal') +
      kc('مقدار التغير', changeBadge(t.change), tag('src'), isNum(t.change) && t.change < 0 ? 'amber' : 'teal') +
      kc('الترتيب على المملكة', t.ranking.kingdom && isNum(t.ranking.kingdom.pct) ? pc(t.ranking.kingdom.pct, 2) : '<span class="na">' + NAV + '</span>', t.ranking.kingdom && isNum(t.ranking.kingdom.rank) ? 'المرتبة ' + nm(t.ranking.kingdom.rank) + ' من ' + nm(t.ranking.kingdom.total) : '', 'gray') +
      '</div>';
  }
  function tableLevels(t) {
    const th = t.thresholds || {};
    const rng = (id) => { const x = th[id]; if (!x) return NAV; return x.min != null && x.max != null ? 'من <bdi class="n">' + x.min + '</bdi> إلى أقل من <bdi class="n">' + x.max + '</bdi>' : x.min != null ? 'من <bdi class="n">' + x.min + '</bdi> فأكثر' : 'أقل من <bdi class="n">' + x.max + '</bdi>'; };
    return '<table class="t"><thead><tr><th>مستوى الأداء</th><th>نسبة الطلبة</th><th>العدد التقديري ' + tag('calc') + '</th><th>الحد من البطاقة</th><th>المصدر</th></tr></thead><tbody>' +
      t.levels.map((l) => '<tr><td><i class="sw" style="background:' + LVC[l.id] + '"></i>' + esc(l.ar) + '</td><td>' + pc(l.value) + '</td><td>' + (t.derived && t.derived.counts.find((c) => c.id === l.id) && isNum(t.derived.counts.find((c) => c.id === l.id).count) ? '≈ ' + nm(t.derived.counts.find((c) => c.id === l.id).count) : '<span class="na">' + NAV + '</span>') + '</td><td>' + rng(l.id) + '</td><td>' + (!isNum(l.value) ? tag('na') : l.source === 'graphic' ? tag('gr') : tag('src')) + '</td></tr>').join('') + '</tbody></table>';
  }
  function tableCompare(t) {
    const rows = SERC.map((s) => [s[1], t.cmp[s[0]], s[0]]);
    if (!rows.some((r) => isNum(r[1]))) return '';
    return '<table class="t"><thead><tr><th>الجهة</th><th>متوسط درجة المختبرين' + (t.year ? ' (' + esc(t.year) + ')' : '') + '</th><th>فارق المدرسة عنها (نقطة مئوية)</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + pc(r[1], 2) + '</td><td>' + (r[2] === 'school' ? '—' : sg(isNum(r[1]) && isNum(t.cmp.school) ? Math.round((t.cmp.school - r[1]) * 100) / 100 : null, 2)) + '</td></tr>').join('') + '</tbody></table>';
  }
  function tableSub(t) {
    if (!t.subSorted.length) return '';
    return '<table class="t"><thead><tr><th>المجال الفرعي</th><th>المتوسط التقريبي</th><th>الانحراف عن متوسط المجالات ' + tag('calc') + '</th><th>المصدر</th></tr></thead><tbody>' +
      t.subSorted.map((s) => '<tr><td>' + esc(s.name) + '</td><td>' + pc(s.value) + '</td><td>' + (t.derived && isNum(t.derived.subMean) ? sg(Math.round((s.value - t.derived.subMean) * 10) / 10, 1) : NAV) + '</td><td>' + tag('gr') + '</td></tr>').join('') + '</tbody></table>';
  }
  function tableRank(t) {
    const rows = [['كل المملكة', t.ranking.kingdom], ['إدارة التعليم', t.ranking.admin]].filter((r) => r[1] && isNum(r[1].pct));
    if (!rows.length) return '';
    return '<table class="t"><thead><tr><th>النطاق</th><th>النسبة المئوية الترتيبية</th><th>الرتبة</th><th>عدد المدارس</th><th>ضمن أعلى (%) ' + tag('calc') + '</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + pc(r[1].pct, 2) + (r[1].status === 'review' ? ' ' + tag('na').replace(NAV, 'مراجعة') : '') + '</td><td>' + nm(r[1].rank) + '</td><td>' + nm(r[1].total) + '</td><td>' + (isNum(r[1].rank) && isNum(r[1].total) && r[1].total > 0 ? pc(Math.round(r[1].rank / r[1].total * 1000) / 10, 1) : '<span class="na">' + NAV + '</span>') + '</td></tr>').join('') + '</tbody></table>';
  }

  function testChapter(t, i) {
    const id = 'ch-' + t.id;
    let h = '<h2>' + esc(t.kind) + (t.track ? ' — ' + esc(t.track) : '') + '</h2>' + kpiBlock(t);
    h += '<div class="panel"><h3>ملخص الاختبار</h3><p>' + summaryLine(t) + '</p></div>';
    const D = t.derived || { sentences: [] };
    if (D.sentences.length) h += '<div class="panel"><h3>قراءات مشتقة من الأرقام ' + tag('calc') + '</h3>' + list(D.sentences) + '</div>';
    h += '<h3>١. موقع المتوسط على سلّم مستويات الأداء</h3>' + (chartBands(t) || '<p class="na-box">لا تتوفر حدود المستويات أو المتوسط لرسم السلّم.</p>');
    h += '<h3>٢. توزيع الطلبة على مستويات الأداء</h3>' + (chartLevels(t) || '<p class="na-box">' + NAV + '</p>') + chartDonut(t) + chartCounts(t) + tableLevels(t);
    h += '<h3>٣. المقارنة بإدارة التعليم والمملكة</h3>' + (chartCompare(t) || '<p class="na-box">لا تتوفر في البطاقة قيم كافية للمقارنة.</p>') + chartGap(t) + tableCompare(t);
    h += '<h3>٤. المجالات الفرعية</h3>' + (chartSub(t) || '<p class="na-box">لا تتضمن البطاقة تفصيلًا للمجالات الفرعية لهذا الاختبار.</p>') + chartSubDev(t) + tableSub(t) + (D.subNote ? '<p class="note">' + esc(D.subNote) + '</p>' : '');
    h += '<h3>٥. الترتيب النسبي</h3>' + (chartRank(t) || '<p class="na-box">لا تتضمن البطاقة بيانات ترتيب لهذا الاختبار.</p>') + tableRank(t);
    h += '<div class="two"><div class="box ok"><h4>نقاط القوة ' + tag('ana') + '</h4>' + list(t.strengths) + '</div><div class="box bad"><h4>فرص التحسين ' + tag('ana') + '</h4>' + list(t.improvements) + '</div></div>';
    h += '<h3>التوصيات ' + tag('sug') + '</h3>' + (t.recommendations.length ? '<table class="t"><thead><tr><th style="width:6%">#</th><th>التوصية</th><th style="width:30%">مبنية على</th></tr></thead><tbody>' + t.recommendations.map((r, k) => '<tr><td><bdi class="n">' + (k + 1) + '</bdi></td><td>' + esc(r.text) + '</td><td>' + esc(r.basis) + '</td></tr>').join('') + '</tbody></table>' : '<p class="mute">لا توصيات مدعومة بالبيانات المتاحة.</p>');
    if (t.notes.length) h += '<p class="note">ملاحظات القراءة: ' + t.notes.map(esc).join(' ') + '</p>';
    return { id, title: t.title, html: h };
  }
  function summaryLine(t) {
    const p = [];
    p.push('بلغ عدد المختبرين ' + nm(t.tested) + ' ومتوسط الدرجات ' + nm(t.avg, 1) + (t.perfLevel ? '، أي ضمن مستوى الأداء «' + esc(GA.LV_AR[t.perfLevel]) + '» وفق حدود البطاقة' : '') + '.');
    if (isNum(t.gapAdmin) || isNum(t.gapKingdom)) p.push('قياسًا بمتوسطات الرسم' + (t.year ? ' لعام ' + esc(t.year) : '') + ': فارق المدرسة عن إدارة التعليم ' + sg(t.gapAdmin, 2) + ' وعن المملكة ' + sg(t.gapKingdom, 2) + ' نقطة مئوية.');
    if (t.levelsComplete) p.push('نسبة المستوى المرتفع ' + pc(t.highShare) + ' مقابل ' + pc(t.lowShare) + ' في المستويين المنخفض والمنخفض جدًا.');
    return p.join(' ');
  }

  function overviewChapter(A) {
    const tests = A.tests;
    let h = '<h2>الملخص التنفيذي</h2>';
    h += '<p>يعرض هذا التقرير تحليل ' + (tests.length > 1 ? 'نتائج ' + A.overall.kinds.map((k) => '«' + esc(k) + '»').join(' و') + ' كلٍّ على حدة' : 'نتائج «' + esc(tests[0].kind) + '»') + ' كما وردت في بطاقة القدرات والتحصيلي للمدرسة، مع حساب الفوارق والمؤشرات المشتقة وتحديد نقاط القوة وفرص التحسين.</p>';
    h += '<table class="t"><thead><tr><th>الاختبار</th><th>المختبرون</th><th>المتوسط</th><th>التغير</th><th>المرتفع</th><th>منخفض + منخفض جدًا</th><th>فارق عن المملكة</th><th>الترتيب على المملكة</th></tr></thead><tbody>' +
      tests.map((t) => '<tr><td><b>' + esc(t.title) + '</b></td><td>' + nm(t.tested) + '</td><td>' + nm(t.avg, 1) + '</td><td>' + changeBadge(t.change) + '</td><td>' + pc(t.highShare) + '</td><td>' + pc(t.lowShare) + '</td><td>' + sg(t.gapKingdom, 2) + '</td><td>' + (t.ranking.kingdom && isNum(t.ranking.kingdom.pct) ? pc(t.ranking.kingdom.pct, 2) : NAV) + '</td></tr>').join('') + '</tbody></table>';
    if (A.overall.testedTotalNote) h += '<p class="note">' + esc(A.overall.testedTotalNote) + ' كما أن مقياسي الاختبارين مختلفان، فيُعرضان جنبًا إلى جنب دون المفاضلة بينهما.</p>';
    if (A.compare) h += chartTestsCompare(A) + chartTestsLevels(A);
    tests.forEach((t) => { h += '<div class="two sum"><div class="box ok"><h4>أبرز نقاط القوة — ' + esc(t.kind) + '</h4>' + list(t.strengths.slice(0, 3)) + '</div><div class="box bad"><h4>أبرز فرص التحسين — ' + esc(t.kind) + '</h4>' + list(t.improvements.slice(0, 3)) + '</div></div>'; });
    h += '<div class="callout info"><b>تنبيه منهجي</b>نقاط القوة وفرص التحسين والتوصيات في هذا التقرير تحليل مبني على أرقام البطاقة، وليست نتائج رسمية صادرة عن منصة الاختبارات. القيم الموسومة «تقريبي من الرسم» لم تُكتب أرقامًا في البطاقة، بل قُدِّرت من هندسة الرسوم فيها.</div>';
    return { id: 'ch-sum', title: 'الملخص التنفيذي', html: h };
  }


  function compareChapter(A) {
    const c = A.compare; if (!c) return null;
    let h = '<h2>مقارنة الاختبارين</h2><p>تضع هذه الصفحات الاختبارين جنبًا إلى جنب: متوسط المدرسة مقابل المرجعيات، وتوزيع المستويات، والفوارق، والترتيب. تُقرأ المقارنة عبر مؤشرات نسبية لكل اختبار مقابل مرجعه.</p>';
    h += chartTestsCompare(A) + chartTestsLevels(A) + chartTestsGap(A) + chartTestsRank(A);
    h += '<table class="t"><thead><tr><th>المؤشر</th>' + c.rows.map((r) => '<th>' + esc(r.title) + '</th>').join('') + '</tr></thead><tbody>' + [
      ['متوسط المدرسة (رسم المقارنة)', (r) => pc(r.school, 2)], ['متوسط إدارة التعليم', (r) => pc(r.admin, 2)], ['متوسط المملكة', (r) => pc(r.kingdom, 2)],
      ['الفارق عن إدارة التعليم (نقطة)', (r) => sg(r.gapAdmin, 2)], ['الفارق عن المملكة (نقطة)', (r) => sg(r.gapKingdom, 2)],
      ['نسبة المستوى المرتفع', (r) => pc(r.high)], ['منخفض + منخفض جدًا', (r) => pc(r.low)],
      ['النسبة الترتيبية على المملكة', (r) => pc(r.rankK, 2)], ['النسبة الترتيبية على إدارة التعليم', (r) => pc(r.rankA, 2)], ['مقدار التغير', (r) => changeBadge(r.change)],
    ].map((m) => '<tr><td>' + esc(m[0]) + '</td>' + c.rows.map((r) => '<td>' + m[1](r) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    if (c.notes.length) h += '<div class="panel"><h3>ملاحظات المقارنة ' + tag('calc') + '</h3>' + list(c.notes) + '</div>';
    h += '<div class="callout info"><b>تنبيه</b>' + esc(c.caution) + '</div>';
    return { id: 'ch-cmp', title: 'مقارنة الاختبارين', html: h };
  }
  function prioritiesChapter(A) {
    const P = A.priorities || []; if (!P.length) return null;
    let h = '<h2>أولويات المتابعة</h2><p>بنود مرتّبة من الأرقام نفسها: الفجوات السلبية أولًا ثم اتجاه التغير ثم الفئات الدنيا ثم المجالات الأضعف ثم فرص الارتقاء. لكل بند مؤشر يُعاد قياسه في الدورة القادمة. ' + tag('sug') + '</p>';
    h += '<table class="t"><thead><tr><th style="width:5%">#</th><th>الاختبار</th><th>المحور</th><th>ما تُظهره الأرقام</th><th>مؤشر المتابعة</th><th>القيمة الحالية</th></tr></thead><tbody>' + P.map((x, i) => '<tr><td><bdi class="n">' + (i + 1) + '</bdi></td><td>' + esc(x.test) + '</td><td>' + esc(x.area) + '</td><td>' + bdiNums(esc(x.finding)) + '</td><td>' + esc(x.measure) + '</td><td><b>' + bdiNums(esc(x.value)) + '</b></td></tr>').join('') + '</tbody></table>';
    h += '<p class="note">الترتيب مبني على قواعد حسابية بسيطة وليس حكمًا تربويًا؛ تقدّر إدارة المدرسة الأولويات الفعلية في ضوء سياقها. يمكن لكل مؤشر أن يصبح هدفًا مقيسًا بعد تحديد قيمة مستهدفة من فريق المدرسة.</p>';
    return { id: 'ch-pri', title: 'أولويات المتابعة', html: h };
  }
  function tocChapter(list) {
    return '<section class="toc"><h2>محتويات التقرير</h2><ol>' + list.map((c) => '<li><a href="#' + c.id + '">' + esc(c.title) + '</a></li>').join('') + '</ol><p class="note">يمكن النقر على أي عنوان للانتقال إليه في ملف PDF.</p></section>';
  }

  function appendixChapter(A) {
    let h = '<h2>الملحق: جودة البيانات والمصادر</h2>';
    h += '<table class="t"><thead><tr><th>البند</th><th>القيمة</th><th>الصفحة</th><th>المصدر</th><th>الحالة</th></tr></thead><tbody>' +
      A.register.map((e) => '<tr><td>' + esc(e.label) + '</td><td>' + (e.value == null ? '<span class="na">' + NAV + '</span>' : '<bdi class="n">' + fmt(e.value, 2) + '</bdi> ' + esc(e.unit === '%' ? '%' : '')) + '</td><td>' + nm(e.page) + '</td><td>' + esc({ text: 'نص البطاقة', graphic: 'رسم (تقريبي)', calc: 'محسوب' }[e.source] || e.source) + '</td><td>' + esc(ST_AR[e.status] || e.status) + '</td></tr>').join('') + '</tbody></table>';
    h += '<h3>حدود مستويات الأداء في البطاقة</h3><table class="t"><thead><tr><th>الاختبار</th><th>مرتفع</th><th>متوسط</th><th>منخفض</th><th>منخفض جدًا</th></tr></thead><tbody>' + A.tests.map((t) => '<tr><td>' + esc(t.title) + '</td>' + ['high', 'medium', 'low', 'veryLow'].map((id) => '<td>' + esc(t.thresholds && t.thresholds[id] && t.thresholds[id].text ? ((m) => m)(t.thresholds[id].text) : NAV) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    h += '<h3>المصطلحات وطرق الحساب</h3><table class="t"><thead><tr><th style="width:28%">المصطلح</th><th>المعنى / طريقة الحساب</th></tr></thead><tbody>' + [
      ['متوسط الدرجات', 'متوسط درجات المختبرين كما يرد في بطاقة المدرسة.'],
      ['الفارق عن المرجع', 'متوسط المدرسة − متوسط إدارة التعليم أو المملكة (من رسم المقارنة) بالنقاط المئوية.'],
      ['الفارق النسبي', 'الفارق ÷ متوسط المرجع × 100.'],
      ['النسبة المئوية الترتيبية', '(عدد المدارس − الرتبة) ÷ (عدد المدارس − 1) × 100؛ وكلما اقتربت من 100 كان الترتيب أعلى.'],
      ['ضمن أعلى (%)', 'الرتبة ÷ عدد المدارس × 100.'],
      ['العدد التقديري للطلبة', 'نسبة المستوى × عدد المختبرين، مقرَّبًا لأقرب عدد صحيح؛ تقدير لا رقم رسمي.'],
      ['تقريبي من الرسم', 'قيمة لم تُكتب رقمًا في البطاقة وقُدِّرت من هندسة الرسم (طول العمود أو عرض الشريحة).'],
    ].map((r) => '<tr><td><b>' + esc(r[0]) + '</b></td><td>' + esc(r[1]) + '</td></tr>').join('') + '</tbody></table>';
    const q = A.quality;
    if (q.issues.length) h += '<div class="callout warn"><b>تنبيهات اتساق</b>' + q.issues.map(esc).join('<br>') + '</div>';
    if (q.review.length) h += '<div class="callout warn"><b>قيم تحتاج مراجعة</b>' + q.review.map((r) => esc(r.label) + (r.note ? ' — ' + esc(r.note) : '')).join('<br>') + '</div>';
    if (q.missing.length) h += '<p class="note">بنود غير متاحة في المصدر (' + nm(q.missing.length) + '): لم تُعرض ولم تُقدَّر.</p>';
    h += '<p class="note">طريقة الاستخراج: قراءة نص ملف PDF وإحداثيات عناصره وألوان رسومه؛ تُوسَم كل قيمة بمصدرها وصفحتها. فحوص الاتساق: مجموع المستويات ≈ 100%، تطابق متوسط الرسم مع المتوسط المكتوب، وتطابق النسبة الترتيبية مع الرتبة وعدد المدارس.</p>';
    return { id: 'ch-app', title: 'الملحق: جودة البيانات والمصادر', html: h };
  }

  function build(input, opts) {
    opts = opts || {};
    const A = input && input.A;
    if (!A || !A.ok) throw new Error('GatReportHtml: لا يوجد تحليل صالح');
    const S = A.school || {};
    const txt = (k) => (S[k] && S[k].text ? clean(S[k].text) : '');
    const schoolName = clean(input.schoolName) || txt('name') || 'اسم المدرسة غير متوفر';
    const dateTxt = dateAr(input.now) || '';
    const chapters = [overviewChapter(A), compareChapter(A)].concat(A.tests.map(testChapter), [prioritiesChapter(A), appendixChapter(A)]).filter(Boolean);
    const metaRows = [['المرحلة الدراسية', txt('stage')], ['جنس المدرسة', txt('gender')], ['المنطقة', txt('region')], ['إدارة التعليم', txt('admin')], ['الرقم الوزاري', txt('code')], ['الاختبارات', A.tests.map((t) => t.title).join('، ')], ['السنة المرجعية', A.tests.map((t) => t.year).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('، ')], ['تاريخ طباعة البطاقة', S.printedAt || '']].filter((r) => r[1]);
    const cover = '<section class="cover"><div class="cv-band"></div><div class="cv-in"><div class="cv-kicker">منصة تحليل الأداء المدرسي</div><h1>تقرير تحليل بطاقة القدرات والتحصيلي</h1><div class="cv-school">' + esc(schoolName) + '</div><table class="cv-meta">' + metaRows.map((r) => '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>').join('') + '</table><p class="cv-note">أُعدّ هذا التقرير آليًا من بطاقة القدرات والتحصيلي المرفوعة. الأرقام الواردة من البطاقة موسومة بمصدرها، والتحليل والتوصيات اجتهاد تحليلي وليست نتائج رسمية.</p></div><div class="cv-foot">' + (dateTxt ? 'تاريخ إعداد التقرير: ' + esc(dateTxt) : '') + '</div></section>';
    const body = cover + tocChapter(chapters) + chapters.map((c) => '<section class="ch" id="' + c.id + '">' + c.html + '</section>').join('');
    const FN = FONTS || (typeof self !== 'undefined' ? self.NafsReportFonts : null);
    const fontCss = FN && opts.fonts !== false ? '@font-face{font-family:NafsTajawal;font-weight:400;src:url(data:font/ttf;base64,' + FN.regular + ') format("truetype")}@font-face{font-family:NafsTajawal;font-weight:700;src:url(data:font/ttf;base64,' + FN.bold + ') format("truetype")}' : '';
    const fam = '"NafsTajawal","Tajawal","Segoe UI","Arial",sans-serif';
    const hdr = JSON.stringify('تقرير القدرات والتحصيلي — ' + schoolName);
    const mb = 'font:9pt ' + fam + ';color:#4A596C;direction:rtl';
    const css = fontCss + `
@page{size:A4;margin:18mm 14mm 17mm;@top-center{content:${hdr};${mb};border-bottom:1pt solid #0D9488;padding-bottom:3pt;width:100%}@bottom-center{content:"صفحة " counter(page);${mb}}}
@page cover{margin:0;@top-center{content:none;border:none}@bottom-center{content:none}}
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:${fam};font-size:10pt;line-height:1.6;color:${C.ink};direction:rtl}
bdi.n{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}.na{color:#8A1F17}.mute{color:${C.mute};font-size:9pt}
.na-box{border:.8pt dashed ${C.line};border-radius:2mm;padding:3mm;color:${C.mute};font-size:9.5pt}
section.cover{page:cover;height:297mm;position:relative;break-after:page;overflow:hidden;background:linear-gradient(180deg,#0B2A4A 0,#0B2A4A 46%,#fff 46%)}
.cv-band{position:absolute;inset:0 0 auto 0;height:12mm;background:#0D9488}.cv-in{padding:42mm 22mm 0}.cv-kicker{color:#7FE3D6;font-size:12pt;font-weight:700}
.cv-in h1{color:#fff;font-size:30pt;line-height:1.35;margin:6mm 0 10mm}.cv-school{color:#fff;font-size:17pt;font-weight:700;padding:5mm 0;border-top:1.5pt solid #0D9488;margin-bottom:36mm}
table.cv-meta{border-collapse:collapse;width:100%;margin-top:6mm}.cv-meta th{width:34%;text-align:right;color:${C.second};font-weight:400;font-size:11pt;padding:3mm 0;border-bottom:.6pt solid ${C.line}}.cv-meta td{font-weight:700;font-size:11pt;color:${C.ink};padding:3mm 0;border-bottom:.6pt solid ${C.line}}
.cv-note{font-size:10pt;color:${C.second};margin-top:10mm;line-height:1.8}.cv-foot{position:absolute;bottom:14mm;right:22mm;left:22mm;font-size:10pt;color:${C.second}}
section.ch{break-before:page}section.toc{break-before:page}.toc ol{font-size:12.5pt;line-height:2.2;padding-inline-start:9mm}.toc a{color:#12406E;text-decoration:none}
h2{font-size:19pt;color:${C.navy};margin:0 0 5mm;padding-bottom:2mm;border-bottom:2pt solid #0D9488;break-after:avoid}h3{font-size:12.5pt;color:#12406E;margin:5mm 0 2mm;break-after:avoid}h4{margin:0 0 2mm;font-size:11pt}
p{margin:0 0 3mm;orphans:3;widows:3}.note{font-size:8.8pt;color:${C.mute}}
ul{margin:0 0 3mm;padding-inline-start:6mm}li{margin-bottom:1.4mm;break-inside:avoid}
.tg{display:inline-block;font-size:8.2pt;font-weight:700;padding:0 4px;border-radius:3px;border:.7pt solid;vertical-align:middle;line-height:1.5;white-space:nowrap}
.tg.src{color:#05603A;border-color:#05603A;background:#E6F6EE}.tg.gr{color:#8A5100;border-color:#8A5100;background:#FDF0E1}.tg.calc{color:#0A4B8F;border-color:#0A4B8F;background:#E8F1FB}.tg.ana{color:#5B2A86;border-color:#5B2A86;background:#F2EAF9}.tg.sug{color:#8A5100;border-color:#8A5100;background:#FDF0E1;border-style:dashed}.tg.na{color:#8A1F17;border-color:#8A1F17;background:#FDECEB}
.kc4{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin-bottom:4mm}.kc{border:.8pt solid ${C.line};border-top:3pt solid ${C.navy};border-radius:2mm;padding:2.4mm 3mm;background:#fff;break-inside:avoid;display:flex;flex-direction:column;gap:.8mm;min-width:0}.kc.teal{border-top-color:${C.school}}.kc.amber{border-top-color:${C.gap}}.kc.gray{border-top-color:#94A3B8}
.kl{font-size:8.8pt;color:${C.mute}}.kv{font-size:18pt;font-weight:700;color:${C.navy};line-height:1.3}.ks{font-size:8.5pt;color:${C.mute}}
.chg{display:inline-flex;align-items:center;gap:1.2mm;font-weight:700;white-space:nowrap}.chg.up{color:#0A5C5B}.chg.dn{color:${C.gapDark}}.chg.eq{color:${C.mute}}
i.ar{display:inline-block;width:2.6mm;height:2.6mm;background:currentColor}i.ar.up{clip-path:polygon(50% 0,100% 100%,0 100%)}i.ar.dn{clip-path:polygon(0 0,100% 0,50% 100%)}i.ar.eq{height:.6mm}
i.sw{display:inline-block;width:3mm;height:3mm;margin-inline-end:1.4mm;vertical-align:-.4mm}
.panel{border:.8pt solid ${C.line};border-radius:2mm;padding:2.6mm 3.4mm;margin:0 0 4mm;break-inside:avoid;background:#fff}.panel h3{margin:0 0 1.4mm;font-size:11pt}
.two{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin:3mm 0}.two>div{min-width:0}.box{border:.8pt solid ${C.line};border-radius:2mm;padding:3mm;break-inside:avoid;font-size:9.4pt}.box.ok{background:#F1FAF5}.box.bad{background:#FFF8EB}
.callout{border-radius:2mm;padding:3mm 4mm;margin:3mm 0 4mm;border:.8pt solid;break-inside:avoid;font-size:9.6pt}.callout b{display:block;margin-bottom:1mm}.callout.info{background:#EFF6FF;border-color:#9EC5F8}.callout.warn{background:#FFF8EB;border-color:#F0C27B}
table.t{width:100%;border-collapse:collapse;margin:2mm 0 4mm;font-size:9.2pt}table.t th{background:#0B2A4A;color:#fff;padding:1.8mm 2mm;text-align:right;font-weight:700;border:.5pt solid #0B2A4A}table.t td{padding:1.6mm 2mm;border:.5pt solid ${C.line};vertical-align:top;overflow-wrap:anywhere}table.t tr{break-inside:avoid}table.t tbody tr:nth-child(even){background:#F5F8FB}thead{display:table-header-group}
figure.chart{margin:2mm 0 3mm;break-inside:avoid;border:.6pt solid ${C.line};border-radius:2mm;padding:2.4mm 3mm;background:#fff}figcaption{break-after:avoid;font-weight:700;font-size:10.5pt;color:${C.navy};margin-bottom:1mm}.cap{font-size:8.5pt;color:${C.mute}}svg{display:block;max-width:100%}
@media screen{body{background:#E9EDF2;padding:12px}section.toc{max-width:210mm;margin:0 auto 14px;background:#fff;padding:14mm}section.cover,section.ch{max-width:210mm;margin:0 auto 14px;box-shadow:0 1px 8px rgba(11,42,74,.18);border-radius:2px}section.ch{background:#fff;padding:14mm;break-before:auto}section.cover{height:297mm}}
`;
    const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + esc('تقرير القدرات والتحصيلي — ' + schoolName) + '</title><style>' + css + '</style></head><body>' + body + '</body></html>';
    return { html, schoolName, stats: { charts: (html.match(/<figure class="chart">/g) || []).length, tables: (html.match(/<table class="t"/g) || []).length, tests: A.tests.length } };
  }

  return { build, _esc: esc };
});

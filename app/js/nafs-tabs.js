/* ════════════════════════════════════════════════════════════
   NafsTabs — عرض تبويبات «تحليل نافس» (HTML نصي + رسوم SVG) من كائن التحليل NafsAnalysis.build فقط.
   دوال نقية: تستقبل ctx = { A, st (الحالة المحفوظة), ui (مرشحات الواجهة), files } وتُرجع نص HTML.
   كل رقم من A؛ لا قيم ثابتة هنا. القيمة المفقودة تظهر «غير متاح في المصدر» لا صفرًا.
   ════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nafs-analysis.js'), require('./nafs-extract.js'));
  else root.NafsTabs = factory(root.NafsAnalysis, root.NafsExtract);
})(typeof self !== 'undefined' ? self : this, function (NA, NE) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = NA.num, signed = NA.signed, NAV = NA.NA;
  const pc = (v, d) => (v == null ? `<span class="nf-na">${NAV}</span>` : num(v, d) + '%');
  const pcT = (v) => (v == null ? NAV : num(v) + '%');
  const C = { school: '#0d9488', admin: '#1570EF', kingdom: '#8a97a8', target: '#d97706', high: '#079455', medium: '#1570EF', low: '#DC6803', veryLow: '#D92D20' };
  const SER = [['school', 'المدرسة'], ['admin', 'إدارة التعليم'], ['kingdom', 'المملكة']];
  const STAT = NE.ST_AR;
  const stChip = (s) => `<span class="nf-st ${esc(s)}">${esc(STAT[s] || s)}</span>`;
  const tag = (k) => `<span class="nf-tag">${esc(NA.TAG_AR[k] || k)}</span>`;
  const dlt = (v, d) => (v == null ? `<span class="nf-d eq">${NAV}</span>` : `<span class="nf-d ${v > 0 ? 'up' : v < 0 ? 'dn' : 'eq'}" dir="ltr">${signed(v, d)}</span>`);
  const legend = (items) => `<div class="nf-legend">${items.map(([c, t]) => `<span><i style="background:${c}"></i>${esc(t)}</span>`).join('')}</div>`;
  const tbl = (head, rows, o = {}) => `<div class="nf-tbl-wrap"><table class="nf-tbl ${o.cls || ''}"><thead><tr>${head.map((h) => `<th${h && h.n ? ' class="n"' : ''}>${h && h.t != null ? h.t : h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;

  // ── الرسوم (SVG بلا مكتبات) ────────────────────────────────
  /** أعمدة مجمّعة: cats [{label}] · series [{name,color,values[]}] · target: قيم لكل فئة (خط متقطع) */
  function barsSvg(cats, series, o = {}) {
    const W = 640, H = 250, L = 34, R = 10, T = 18, B = 46, max = o.max || 100;
    const pw = W - L - R, ph = H - T - B, gw = pw / cats.length, bw = Math.min(30, (gw - 14) / series.length);
    const y = (v) => T + ph - (Math.max(0, Math.min(max, v)) / max) * ph;
    let g = '';
    [0, 25, 50, 75, 100].forEach((t) => { const v = max * t / 100; g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e4eaf3"/><text x="${L - 5}" y="${y(v) + 3}" font-size="9" fill="#6b7a90" text-anchor="end">${Math.round(v)}</text>`; });
    const order = cats.map((c, i) => i).reverse(); // الفئة الأولى في أقصى اليمين (RTL)
    order.forEach((ci, pos) => {
      const cx = L + gw * pos + gw / 2, x0 = cx - (bw * series.length) / 2;
      series.forEach((s, si) => {
        const v = s.values[ci]; const x = x0 + si * bw;
        if (v == null) { g += `<text x="${x + bw / 2}" y="${y(0) - 4}" font-size="8" fill="#8a1f17" text-anchor="middle">لا يوجد</text>`; return; }
        g += `<rect x="${x}" y="${y(v)}" width="${bw - 2}" height="${y(0) - y(v)}" rx="3" fill="${s.color}"><title>${esc(cats[ci].label)} — ${esc(s.name)}: ${num(v)}</title></rect><text x="${x + bw / 2 - 1}" y="${y(v) - 3}" font-size="9" font-weight="700" fill="#1b2b3f" text-anchor="middle">${num(v)}</text>`;
      });
      const tv = o.target && o.target[ci];
      if (tv != null) g += `<line x1="${cx - gw / 2 + 6}" x2="${cx + gw / 2 - 6}" y1="${y(tv)}" y2="${y(tv)}" stroke="${C.target}" stroke-width="2" stroke-dasharray="5 3"/><text x="${cx + gw / 2 - 7}" y="${y(tv) - 3}" font-size="8.5" fill="${C.target}" text-anchor="end" font-weight="700">مستهدف ${num(tv)}</text>`;
      g += `<text x="${cx}" y="${H - 28}" font-size="10.5" font-weight="700" fill="#1b2b3f" text-anchor="middle">${esc(cats[ci].label)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || 'مخطط أعمدة')}">${g}</svg>`;
  }
  /** خطوط عبر الأعوام (متسلسلة زمنيًا من اليسار إلى اليمين بتسميات صريحة) */
  function lineSvg(years, series, o = {}) {
    const W = 640, H = 240, L = 36, R = 24, T = 18, B = 34, max = o.max || 100, min = o.min || 0;
    const pw = W - L - R, ph = H - T - B;
    const x = (i) => L + (years.length === 1 ? pw / 2 : (pw * i) / (years.length - 1));
    const y = (v) => T + ph - ((v - min) / (max - min)) * ph;
    let g = '';
    for (let t = 0; t <= 4; t++) { const v = min + ((max - min) * t) / 4; g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e4eaf3"/><text x="${L - 5}" y="${y(v) + 3}" font-size="9" fill="#6b7a90" text-anchor="end">${Math.round(v)}</text>`; }
    years.forEach((yr, i) => { g += `<text x="${x(i)}" y="${H - 12}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#1b2b3f">${esc(yr)}</text>`; });
    series.forEach((s, si) => {
      const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v), v]));
      let seg = [];
      const flush = () => { if (seg.length > 1) g += `<polyline points="${seg.map((p) => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2.4" ${s.dash ? 'stroke-dasharray="6 4"' : ''}/>`; seg = []; };
      pts.forEach((p) => { if (p) seg.push(p); else flush(); }); flush();
      pts.forEach((p) => { if (p) g += `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${s.color}"><title>${esc(s.name)}: ${num(p[2])}</title></circle><text x="${p[0]}" y="${p[1] - 8 - (si % 2) * 0}" font-size="9" font-weight="700" fill="${s.color}" text-anchor="middle">${num(p[2])}</text>`; });
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || 'مخطط خطي')}">${g}</svg>`;
  }
  /** أشرطة مكدّسة 100% للمستويات */
  function stackedSvg(rows) {
    const W = 640, rh = 40, H = rows.length * rh + 14, L = 70, R = 10, pw = W - L - R;
    let g = '';
    rows.forEach((r, i) => {
      const yy = 8 + i * rh; let x = W - R; // يبدأ من اليمين
      g += `<text x="${W - 0}" y="${yy + 20}" font-size="0"></text>`;
      NE.LEVELS.forEach((l) => {
        const v = r.pcts[l.id]; if (v == null) return;
        const w = pw * v / 100; x -= w;
        g += `<rect x="${x}" y="${yy}" width="${w}" height="26" fill="${C[l.id]}"><title>${esc(r.label)} — ${esc(l.ar)}: ${num(v)}%</title></rect>`;
        if (w > 30) g += `<text x="${x + w / 2}" y="${yy + 17}" font-size="10" font-weight="800" fill="#fff" text-anchor="middle">${num(v)}%</text>`;
      });
      g += `<text x="${L - 6}" y="${yy + 17}" font-size="11" font-weight="800" fill="#1b2b3f" text-anchor="end">${esc(r.label)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="توزيع مستويات الأداء">${g}</svg>`;
  }
  /** هدف مقابل الحالي: شريط الحالي مع علامة المستهدف الرسمي والمقترح */
  function targetSvg(rows) {
    const W = 640, rh = 44, H = rows.length * rh + 20, L = 80, R = 12, pw = W - L - R;
    const x = (v) => W - R - (pw * Math.max(0, Math.min(100, v))) / 100;
    let g = '';
    [0, 25, 50, 75, 100].forEach((t) => { g += `<line x1="${x(t)}" x2="${x(t)}" y1="6" y2="${H - 14}" stroke="#e4eaf3"/><text x="${x(t)}" y="${H - 3}" font-size="9" fill="#6b7a90" text-anchor="middle">${t}</text>`; });
    rows.forEach((r, i) => {
      const yy = 10 + i * rh;
      g += `<text x="${L - 8}" y="${yy + 15}" font-size="11" font-weight="800" fill="#1b2b3f" text-anchor="end">${esc(r.label)}</text>`;
      if (r.current != null) g += `<rect x="${x(r.current)}" y="${yy}" width="${W - R - x(r.current)}" height="20" rx="4" fill="${C.school}"><title>الحالي ${num(r.current)}%</title></rect><text x="${x(r.current) + 4}" y="${yy + 14}" font-size="10" font-weight="800" fill="#fff">${num(r.current)}%</text>`;
      if (r.official != null) g += `<line x1="${x(r.official)}" x2="${x(r.official)}" y1="${yy - 4}" y2="${yy + 24}" stroke="${C.target}" stroke-width="3"/><text x="${x(r.official)}" y="${yy + 36}" font-size="9" font-weight="700" fill="${C.target}" text-anchor="middle">رسمي ${num(r.official)}</text>`;
      if (r.proposed != null) g += `<line x1="${x(r.proposed)}" x2="${x(r.proposed)}" y1="${yy - 4}" y2="${yy + 24}" stroke="#7c3aed" stroke-width="3" stroke-dasharray="3 2"/><text x="${x(r.proposed) + 28}" y="${yy + 36}" font-size="9" font-weight="700" fill="#7c3aed" text-anchor="middle">مقترح ${num(r.proposed)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="الحالي مقابل المستهدف">${g}</svg>`;
  }
  const chartBox = (title, svg, leg) => `<div class="nf-chart"><h4>${esc(title)}</h4>${svg}${leg || ''}</div>`;
  const sjName = (A, id) => (A.subjects.find((s) => s.id === id) || {}).ar || id;
  const present = (A) => A.subjects.filter((s) => s.present);

  // ── التبويبات ─────────────────────────────────────────────
  const TABS = [
    ['entry', '📷 إدخال القيم من الصورة'], ['summary', 'ملخص تنفيذي'], ['register', 'سجل المؤشرات والتحقق'], ['participation', 'المشاركة وسياق المدرسة'], ['math', 'الرياضيات'], ['reading', 'القراءة'], ['science', 'العلوم'],
    ['levels', 'مستويات الأداء'], ['compare', 'التاريخ والمقارنات'], ['causes', 'فرضيات الأسباب'], ['priority', 'مصفوفة الأولويات'], ['plans', 'الخطط وخارطة الطريق'], ['targets', 'المستهدفات والمتابعة'], ['export', 'التصدير'],
  ];

  function summary(ctx) {
    const A = ctx.A, L = A.latest, P = A.participation;
    const kpi = (label, big, sub) => `<div class="nf-kpi"><span>${label}</span><b>${big}</b><small>${sub || ''}</small></div>`;
    const ps = present(A);
    let h = `<div class="nf-kpis">`;
    h += kpi('نسبة الإتقان في ' + A.overall.label + ' ' + L, pc(A.overall.prof[L]), `${dlt(A.overall.change.d2526)} نقطة عن ${A.years[1]} · ${dlt(A.overall.change.d2326)} عن ${A.years[0]}`);
    ps.forEach((s) => h += kpi(`${s.icon} ${s.ar}`, pc(s.current.prof), `${dlt(s.trend.prof.school.d2526)} نقطة عن ${A.years[1]}<br>${s.targetGap.gapPp == null ? 'لا مستهدف متاح' : s.targetGap.met ? '✔ يتجاوز المستهدف الرسمي ' + num(s.targetGap.target) + '%' : 'دون المستهدف الرسمي بـ ' + num(s.targetGap.gapPp) + ' نقطة'}`));
    h += kpi('المشاركة في الاختبار', P.valid ? num(P.rate) + '%' : NAV, P.valid ? `${P.tested} مختبرًا من ${P.enrolled} مسجلًا (غياب ${P.untested})` : P.note);
    h += kpi('أولويات مرتفعة الشدة', A.priority.filter((p) => p.severity === 'high').length, `من ${A.priority.length} مجالًا فرعيًا`);
    h += kpi('جودة البيانات', `${A.dataQuality.verified}/${A.dataQuality.total}`, `موثّق · ${A.dataQuality.review} يحتاج مراجعة · ${A.dataQuality.conflict} تعارض`);
    h += '</div>';
    const cats = ps.map((s) => ({ label: s.ar }));
    h += `<div class="nf-grid2">` + chartBox(`نسبة الإتقان ${L}: المدرسة مقابل المرجعيات والمستهدف الرسمي`, barsSvg(cats, SER.map(([k, n]) => ({ name: n, color: C[k], values: ps.map((s) => s.series[k].prof[L]) })), { target: ps.map((s) => s.targets['2026'].value), title: 'مقارنة نسبة الإتقان' }), legend([[C.school, 'المدرسة'], [C.admin, 'إدارة التعليم'], [C.kingdom, 'المملكة'], [C.target, 'المستهدف الرسمي ' + L]]))
      + chartBox('اتجاه نسبة الإتقان للمدرسة عبر الأعوام', lineSvg(A.years, ps.map((s, i) => ({ name: s.ar, color: ['#0d9488', '#7c3aed', '#d97706'][i % 3], values: A.years.map((y) => s.series.school.prof[y]) })).concat([{ name: A.overall.label, color: '#1b2b3f', dash: true, values: A.years.map((y) => A.overall.prof[y]) }]), { title: 'اتجاه نسبة الإتقان' }), legend(ps.map((s, i) => [['#0d9488', '#7c3aed', '#d97706'][i % 3], s.ar]).concat([['#1b2b3f', 'المجالات الثلاثة معًا']]))) + '</div>';
    h += `<div class="nf-sec"><h3>الخلاصة ${tag('ana')}</h3><ul>${A.executive.map((t) => `<li>${esc(t)}</li>`).join('')}</ul><p class="nf-lead">الأرقام من بطاقة نافس الرسمية وحدها. كل عام فوج مختلف من الطلبة، ولا تُنسب التغيرات إلى سبب ولا يُحكم بدلالتها الإحصائية.</p></div>`;
    h += `<div class="nf-sec"><h3>أعلى ثلاث أولويات ${tag('calc')}</h3>${tbl(['#', 'المادة', 'المجال الفرعي', { t: 'الإتقان', n: 1 }, 'الشدة'], A.priority.slice(0, 3).map((p) => `<tr><td class="n">${p.rank}</td><td>${esc(p.subjectAr)}</td><td>${esc(p.subdomain)}</td><td class="n">${pc(p.current)}</td><td><span class="nf-sev ${p.severity || ''}">${esc(p.severityAr)}</span></td></tr>`))}</div>`;
    return h;
  }

  function benchTxt(A, e) {
    if (!e.subject || e.series !== 'school') return '—';
    const m = A.subjects.find((s) => s.id === e.subject); if (!m || !m.present) return '—';
    if (e.metric === 'prof' || e.metric === 'avg') { const k = e.metric; const a = m.series.admin[k][e.year], g = m.series.kingdom[k][e.year]; return `إدارة ${a == null ? NAV : num(a, k === 'avg' ? 2 : 1)} · مملكة ${g == null ? NAV : num(g, k === 'avg' ? 2 : 1)}`; }
    if (e.metric === 'sub') { const o = m.subs.find((x) => x.name === e.sub); return o ? `إدارة ${num(o.admin)} · مملكة ${num(o.kingdom)}` : '—'; }
    if (e.metric === 'tgt') return 'مستهدف رسمي';
    return '—';
  }
  function register(ctx) {
    const A = ctx.A, f = ctx.ui.reg;
    let rows = A.register.slice();
    if (f.status) rows = rows.filter((e) => e.status === f.status);
    if (f.subject) rows = rows.filter((e) => (e.subject || 'overall') === f.subject);
    if (f.q) { const q = f.q.trim(); rows = rows.filter((e) => (e.id + ' ' + e.label).includes(q)); }
    const subjectAr = (e) => (e.subject ? sjName(A, e.subject) : A.overall.label.replace(' معًا', ''));
    const sub = (e) => e.sub || (e.metric === 'lvl' ? 'مستوى الأداء' : '—');
    const body = rows.map((e) => {
      const needs = e.status === 'review' || e.status === 'conflict' || e.status === 'missing';
      const open = ctx.ui.revOpen === e.id;
      let r = `<tr><td dir="ltr" style="text-align:left">${esc(e.id)}</td><td>${esc(e.label)}</td><td>${esc(subjectAr(e))}</td><td>${esc(sub(e))}</td><td class="n">${esc(e.year || '—')}</td><td class="n"><b>${e.value == null ? NAV : esc(num(e.value, e.unit === 'درجة' ? 2 : 1))}</b>${e.correctedFrom != null ? `<br><small>كانت ${esc(e.correctedFrom)}</small>` : ''}</td><td>${esc(e.unit || '')}</td><td>بطاقة نافس${e.page ? ' — ص' + e.page : ''}</td><td>${esc(benchTxt(A, e))}</td><td>${stChip(e.status)}${e.reviewed ? ' <small>(راجعه المستخدم)</small>' : ''}${e.corroborated ? ' <small>✓ طابق المرجعي</small>' : ''}</td><td>${(e.notes || []).map(esc).join('<br>') || '—'}${e.reviewNote ? '<br><em>' + esc(e.reviewNote) + '</em>' : ''}</td><td>${needs || e.reviewed ? `<button class="an-btn sm ghost" data-act="rev-open" data-id="${esc(e.id)}">${open ? 'إغلاق' : 'مراجعة'}</button>` : ''}</td></tr>`;
      if (open) r += `<tr><td colspan="12"><div class="nf-pending"><b>مراجعة «${esc(e.label)}» (${esc(e.id)})</b><br>القيمة المقروءة من الملف: <b>${esc(e.readValue)}</b>. افتح البطاقة في العارض وتأكد من الرقم ثم اختر:<div class="nf-inline" style="margin-top:6px"><button class="an-btn sm" data-act="rev-confirm" data-id="${esc(e.id)}">تأكيد القيمة المقروءة</button><span>أو صحّح:</span><input type="number" step="0.01" id="nf-rev-val" placeholder="القيمة الصحيحة"><input type="text" id="nf-rev-note" placeholder="ملاحظة (اختياري)" size="26"><button class="an-btn sm" data-act="rev-correct" data-id="${esc(e.id)}">حفظ التصحيح</button>${e.reviewed ? `<button class="an-btn sm danger" data-act="rev-clear" data-id="${esc(e.id)}">إلغاء المراجعة</button>` : ''}<button class="an-btn sm ghost" data-act="view-card">👁 عرض البطاقة</button></div></div></td></tr>`;
      return r;
    });
    const D = A.dataQuality;
    let h = `<div class="nf-sec"><h3>سجل المؤشرات المستخرجة والتحقق منها</h3><p class="nf-lead">${D.total} مؤشرًا مقروءًا من بطاقة نافس الرسمية: <b>${D.verified}</b> موثّق · <b>${D.review}</b> يحتاج إلى مراجعة · <b>${D.missing}</b> غير متاح في المصدر · <b>${D.conflict}</b> متعارض · ${D.reviewed} راجعها المستخدم. القيمة غير المتاحة لا تُحسب صفرًا أبدًا.</p>`;
    h += `<div class="nf-filters"><input type="search" id="nf-reg-q" placeholder="🔎 بحث في المؤشرات" value="${esc(f.q)}"><select id="nf-reg-status"><option value="">كل الحالات</option>${Object.keys(STAT).map((k) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${STAT[k]}</option>`).join('')}</select><select id="nf-reg-subject"><option value="">كل المواد</option><option value="overall"${f.subject === 'overall' ? ' selected' : ''}>المجالات الثلاثة</option>${present(A).map((s) => `<option value="${s.id}"${f.subject === s.id ? ' selected' : ''}>${s.ar}</option>`).join('')}</select><span class="nf-lead" style="margin:0">${rows.length} صفًا</span></div>`;
    h += tbl(['الرمز', 'المؤشر', 'المادة', 'المجال الفرعي/المستوى', { t: 'السنة', n: 1 }, { t: 'القيمة', n: 1 }, 'الوحدة', 'المصدر والصفحة', 'المرجعية', 'الحالة', 'ملاحظات الحساب والغموض', ''], body.length ? body : [`<tr><td colspan="12" class="nf-empty">لا توجد نتائج مطابقة.</td></tr>`]) + '</div>';
    h += `<div class="nf-sec"><h3>فحوص الاتساق الداخلي ${tag('calc')}</h3>${A.checks.map((c) => `<div class="nf-check ${c.ok ? 'ok' : 'bad'}">${esc(c.text)}</div>`).join('') || '<p>لا فحوص.</p>'}</div>`;
    return h;
  }

  function participation(ctx) {
    const A = ctx.A, P = A.participation, S = A.school;
    const idv = (k, l) => `<div><span>${l}</span><b>${S[k] && (S[k].text || S[k].value) ? esc(S[k].text || S[k].value) : NAV}</b></div>`;
    let h = `<div class="nf-sec"><h3>سياق المدرسة ${tag('src')}</h3><div class="nf-kpis">${[['name', 'المدرسة'], ['code', 'الرقم الوزاري'], ['gender', 'الجنس'], ['stage', 'المرحلة'], ['grade', 'الصف'], ['year', 'العام الدراسي'], ['admin', 'إدارة التعليم'], ['region', 'المنطقة']].map(([k, l]) => `<div class="nf-kpi"><span>${l}</span><b style="font-size:.95rem">${S[k] && (S[k].text || S[k].value) != null ? esc(S[k].text || S[k].value) : NAV}</b>${S[k] && S[k].status === 'review' ? '<small>يحتاج إلى مراجعة مع البطاقة الأصلية</small>' : ''}</div>`).join('')}<div class="nf-kpi"><span>تاريخ طباعة البطاقة</span><b style="font-size:.95rem">${esc(S.printedAt || NAV)}</b></div></div></div>`;
    h += `<div class="nf-sec"><h3>المشاركة ${tag('calc')}</h3>`;
    if (P.valid) {
      h += `<div class="nf-kpis"><div class="nf-kpi"><span>المسجلون</span><b>${P.enrolled}</b></div><div class="nf-kpi"><span>المختبرون</span><b>${P.tested}</b></div><div class="nf-kpi"><span>غير المختبرين</span><b>${P.untested}</b><small>${num(P.untestedRate)}% من المسجلين</small></div><div class="nf-kpi"><span>نسبة المشاركة</span><b>${num(P.rate)}%</b><small>= ${P.tested} ÷ ${P.enrolled} × 100</small></div></div>`;
      h += `<div class="nf-bar" aria-label="المشاركة"><i style="width:${P.rate}%;background:${C.school}"></i><i style="width:${100 - P.rate}%;background:#cbd5e1"></i></div><p class="nf-lead">${esc(P.note)}</p>`;
      h += '<h4>النطاق الحدّي لنسبة الإتقان بين المسجلين</h4><p class="nf-lead">ليس تقديرًا للنتيجة الفعلية؛ هو أدنى وأعلى قيمة ممكنة حسابيًا إن لم يبلغ أحد من غير المختبرين الإتقان، أو بلغوه جميعًا.</p>';
      h += tbl(['المجال', { t: 'المعلنة للمختبرين', n: 1 }, { t: 'الحد الأدنى', n: 1 }, { t: 'الحد الأعلى', n: 1 }], [`<tr><td>${A.overall.label}</td><td class="n">${pc(A.overall.prof[A.latest])}</td><td class="n">${A.overall.bounds ? num(A.overall.bounds.low) + '%' : NAV}</td><td class="n">${A.overall.bounds ? num(A.overall.bounds.high) + '%' : NAV}</td></tr>`].concat(present(A).map((s) => `<tr><td>${s.ar}</td><td class="n">${pc(s.current.prof)}</td><td class="n">${s.bounds ? num(s.bounds.low) + '%' : NAV}</td><td class="n">${s.bounds ? num(s.bounds.high) + '%' : NAV}</td></tr>`)));
    } else h += `<p class="nf-msg err">${esc(P.note)}</p>`;
    return h + '</div>';
  }

  function trendRows(s, kind, A) {
    const dec = kind === 'avg' ? 2 : 1;
    return SER.map(([k, n]) => { const t = s.trend[kind][k], v = s.series[k][kind]; return `<tr><td><span style="color:${C[k]}">●</span> ${n}</td>${A.years.map((y) => `<td class="n">${v[y] == null ? NAV : num(v[y], dec)}</td>`).join('')}<td class="n">${dlt(t.d2325, dec)}</td><td class="n">${dlt(t.d2526, dec)}</td><td class="n">${dlt(t.d2326, dec)}</td><td class="n">${t.rel2526 == null ? NAV : signed(t.rel2526) + '%'}</td></tr>`; }).join('');
  }
  function subject(ctx, id) {
    const A = ctx.A, s = A.subjects.find((x) => x.id === id);
    if (!s || !s.present) return `<div class="nf-sec nf-empty">لم تُوجد بيانات «${esc(sjName(A, id))}» في البطاقة (غير متاح في المصدر).</div>`;
    const L = A.latest, tg = s.targetGap;
    let h = `<div class="nf-kpis"><div class="nf-kpi"><span>نسبة الإتقان ${L}</span><b>${pc(s.current.prof)}</b><small>${dlt(s.trend.prof.school.d2526)} نقطة عن ${A.years[1]}</small></div><div class="nf-kpi"><span>متوسط الدرجة ${L}</span><b>${s.current.avg == null ? NAV : num(s.current.avg, 2)}</b><small>${dlt(s.trend.avg.school.d2526, 2)} عن ${A.years[1]}</small></div><div class="nf-kpi"><span>المستهدف الرسمي ${L}</span><b>${pc(tg.target)}</b><small>${tg.gapPp == null ? 'غير متاح' : tg.met ? '✔ متجاوز بـ ' + num(-tg.gapPp) + ' نقطة' : 'الفجوة ' + num(tg.gapPp) + ' نقطة' + (s.studentsToTarget != null ? ' ≈ ' + s.studentsToTarget + ' طالبًا' : '')}</small></div><div class="nf-kpi"><span>الفرق عن إدارة التعليم / المملكة</span><b style="font-size:1.05rem">${dlt(s.vs.profAdmin)} / ${dlt(s.vs.profKingdom)}</b><small>نقطة مئوية في نسبة الإتقان</small></div>${stChip(s.status) ? `<div class="nf-kpi"><span>حالة بيانات المادة</span><b style="font-size:.95rem">${stChip(s.status)}</b><small>صفحة البطاقة ${s.page || NAV}</small></div>` : ''}</div>`;
    h += `<div class="nf-grid2">` + chartBox('نسبة الإتقان عبر الأعوام', lineSvg(A.years, SER.map(([k, n]) => ({ name: n, color: C[k], values: A.years.map((y) => s.series[k].prof[y]) })), { title: 'اتجاه ' + s.ar }), legend(SER.map(([k, n]) => [C[k], n])))
      + chartBox('المجالات الفرعية ' + L, barsSvg(s.subs.map((o) => ({ label: o.name })), SER.map(([k, n]) => ({ name: n, color: C[k], values: s.subs.map((o) => o[k]) })), { title: 'المجالات الفرعية' }), legend(SER.map(([k, n]) => [C[k], n]))) + '</div>';
    h += `<div class="nf-sec"><h3>نسبة الإتقان ${tag('src')}${tag('calc')}</h3>` + tbl(['السلسلة', ...A.years.map((y) => ({ t: y, n: 1 })), { t: `تغير ${A.years[0]}→${A.years[1]}`, n: 1 }, { t: `تغير ${A.years[1]}→${A.years[2]}`, n: 1 }, { t: `تغير ${A.years[0]}→${A.years[2]}`, n: 1 }, { t: 'تغير نسبي ' + A.years[1] + '→' + A.years[2], n: 1 }], [trendRows(s, 'prof', A)]) + `<p class="nf-lead">التغير بالنقاط المئوية (فرق مباشر)، والتغير النسبي = الفرق ÷ القيمة السابقة × 100. التغير المعلن في البطاقة لإتقان المدرسة: ${s.reportedChange.prof == null ? NAV : signed(s.reportedChange.prof)}.</p>`;
    h += `<h4>متوسط الدرجة ${tag('src')}</h4>` + tbl(['السلسلة', ...A.years.map((y) => ({ t: y, n: 1 })), { t: `${A.years[0]}→${A.years[1]}`, n: 1 }, { t: `${A.years[1]}→${A.years[2]}`, n: 1 }, { t: `${A.years[0]}→${A.years[2]}`, n: 1 }, { t: 'نسبي', n: 1 }], [trendRows(s, 'avg', A)]) + '</div>';
    h += `<div class="nf-sec"><h3>المجالات الفرعية (متاحة لعام ${L} فقط) ${tag('src')}</h3>` + tbl(['المجال الفرعي', { t: 'المدرسة', n: 1 }, { t: 'إدارة التعليم', n: 1 }, { t: 'المملكة', n: 1 }, { t: 'الفرق عن الإدارة', n: 1 }, { t: 'الفرق عن المملكة', n: 1 }, { t: 'هدف مرحلي مقترح', n: 1 }, 'الحالة'], s.subs.map((o) => `<tr><td>${esc(o.name)}${o.name === s.weakestSub ? ' <span class="nf-sev high">الأدنى</span>' : ''}</td><td class="n"><b>${pc(o.school)}</b></td><td class="n">${pc(o.admin)}</td><td class="n">${pc(o.kingdom)}</td><td class="n">${dlt(o.gapAdmin)}</td><td class="n">${dlt(o.gapKingdom)}</td><td class="n">${o.interim == null ? NAV : num(o.interim) + '%'} ${tag('sug')}</td><td>${stChip(o.status)}</td></tr>`)) + `<p class="nf-lead">الهدف المرحلي المقترح = نسبة المدرسة + ${s.subs[0] ? s.subs[0].interimStep : 8} نقاط مئوية، وهو اقتراح قابل للتعديل وليس مستهدفًا رسميًا.</p></div>`;
    h += `<div class="nf-sec"><h3>التفسير ${tag('ana')}</h3><ul>${s.interpretation.map((t) => `<li>${esc(t)}</li>`).join('')}</ul><h4>الخطوات المقترحة ${tag('sug')}</h4><ul>${s.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ul><h4>حدود التحليل</h4><ul>${s.limits.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    return h;
  }

  function levels(ctx) {
    const A = ctx.A, ps = present(A);
    let h = `<div class="nf-sec"><h3>توزيع طلبة المدرسة على مستويات الأداء ${A.latest} ${tag('src')}</h3><p class="nf-lead">النسب من البطاقة. الأعداد تقديرية = النسبة × عدد المختبرين (${A.participation.valid ? A.participation.tested : NAV}) لأن النسب مقرّبة، وتُعرض فقط عند توفر عدد المختبرين.</p>` + chartBox('التوزيع', stackedSvg(ps.map((s) => ({ label: s.ar, pcts: s.levels.pcts }))), legend(NE.LEVELS.map((l) => [C[l.id], l.ar]))) + '</div>';
    h += `<div class="nf-sec">` + tbl(['المادة', ...NE.LEVELS.map((l) => ({ t: l.ar, n: 1 })), { t: 'المجموع', n: 1 }, { t: 'منخفض + منخفض جدًا', n: 1 }, 'الأعداد التقديرية (مرتفع/متوسط/منخفض/منخفض جدًا)', 'مطابقة أعداد المرجعي'], ps.map((s) => `<tr><td>${s.ar}</td>${NE.LEVELS.map((l) => `<td class="n">${pc(s.levels.pcts[l.id])}</td>`).join('')}<td class="n">${s.levels.sum == null ? NAV : num(s.levels.sum) + '%'}</td><td class="n"><b>${pc(s.levels.lowShare)}</b></td><td>${s.levels.counts ? NE.LEVELS.map((l) => s.levels.counts[l.id]).join(' / ') + ' ' + tag('calc') : NAV}</td><td>${s.levels.countsMatchRef == null ? 'لا يوجد مرجعي' : s.levels.countsMatchRef ? '✔ مطابقة (±1)' : '⚠ اختلاف'}</td></tr>`)) + '</div>';
    h += '<div class="nf-sec"><h3>قراءة النتائج ' + tag('ana') + '</h3><ul>' + ps.map((s) => `<li>${esc(s.ar)}: مستوى «منخفض» (الأقرب إلى حد الإتقان) ${pcT(s.levels.pcts.low)}${s.levels.counts ? ' ≈ ' + s.levels.counts.low + ' طالبًا' : ''}؛ و«منخفض جدًا» ${pcT(s.levels.pcts.veryLow)}${s.levels.counts ? ' ≈ ' + s.levels.counts.veryLow + ' طالبًا' : ''}.</li>`).join('') + '</ul><p class="nf-lead">لا يُفترض أن الطلبة غير المختبرين يشبهون المختبرين، ولا تُوزَّع نسبهم على المستويات.</p></div>';
    return h;
  }

  function compare(ctx) {
    const A = ctx.A, ps = present(A), L = A.latest;
    let h = '<div class="nf-sec"><h3>التغير التاريخي لنسبة إتقان المدرسة ' + tag('calc') + '</h3><p class="nf-lead">الأعوام المتاحة في البطاقة: ' + A.years.join('، ') + ' (لا يوجد عام 2024). كل عام فوج مختلف؛ لا يُحكم بدلالة إحصائية ولا بسبب.</p>';
    h += tbl(['المادة', ...A.years.map((y) => ({ t: y, n: 1 })), { t: 'نقاط مئوية ' + A.years[0] + '→' + A.years[1], n: 1 }, { t: 'نقاط مئوية ' + A.years[1] + '→' + A.years[2], n: 1 }, { t: 'نسبي ' + A.years[1] + '→' + A.years[2], n: 1 }, { t: 'متوسط الدرجة ' + A.years[1] + '→' + A.years[2], n: 1 }], [`<tr><td><b>${A.overall.label}</b></td>${A.years.map((y) => `<td class="n">${pc(A.overall.prof[y])}</td>`).join('')}<td class="n">${NAV}</td><td class="n">${dlt(A.overall.change.d2526)}</td><td class="n">${A.overall.prof[A.years[1]] ? signed((A.overall.prof[L] - A.overall.prof[A.years[1]]) / A.overall.prof[A.years[1]] * 100) + '%' : NAV}</td><td class="n">${NAV}</td></tr>`].concat(ps.map((s) => `<tr><td>${s.ar}</td>${A.years.map((y) => `<td class="n">${pc(s.series.school.prof[y])}</td>`).join('')}<td class="n">${dlt(s.trend.prof.school.d2325)}</td><td class="n">${dlt(s.trend.prof.school.d2526)}</td><td class="n">${s.trend.prof.school.rel2526 == null ? NAV : signed(s.trend.prof.school.rel2526) + '%'}</td><td class="n">${dlt(s.trend.avg.school.d2526, 2)}</td></tr>`))) + '</div>';
    h += '<div class="nf-sec"><h3>الفرق عن الإدارة والمملكة والمستهدف ' + L + ' ' + tag('calc') + '</h3>' + tbl(['المادة', { t: 'نسبة الإتقان', n: 1 }, { t: 'عن الإدارة', n: 1 }, { t: 'عن المملكة', n: 1 }, { t: 'متوسط الدرجة عن الإدارة', n: 1 }, { t: 'متوسط الدرجة عن المملكة', n: 1 }, { t: 'المستهدف الرسمي', n: 1 }, { t: 'الفجوة عن المستهدف', n: 1 }], ps.map((s) => `<tr><td>${s.ar}</td><td class="n">${pc(s.current.prof)}</td><td class="n">${dlt(s.vs.profAdmin)}</td><td class="n">${dlt(s.vs.profKingdom)}</td><td class="n">${dlt(s.vs.avgAdmin, 2)}</td><td class="n">${dlt(s.vs.avgKingdom, 2)}</td><td class="n">${pc(s.targetGap.target)}</td><td class="n">${s.targetGap.gapPp == null ? NAV : s.targetGap.met ? '✔ +' + num(-s.targetGap.gapPp) : '−' + num(s.targetGap.gapPp)}</td></tr>`)) + '</div>';
    const rowsH = [];
    ps.forEach((s) => s.subs.forEach((o) => rowsH.push({ s, o })));
    const cell = (v) => (v == null ? `<td class="h zero">${NAV}</td>` : `<td class="h ${v > 0.5 ? 'pos' : v < -0.5 ? 'neg' : 'zero'}" dir="ltr">${signed(v)}</td>`);
    h += '<div class="nf-sec"><h3>خريطة حرارية: فرق المجالات الفرعية عن المرجعيات (نقطة مئوية) ' + tag('calc') + '</h3><p class="nf-lead">الأخضر أعلى من المرجعية، والأحمر أدنى منها؛ الرقم مكتوب في كل خلية فلا يُعتمد على اللون وحده.</p>' + tbl(['المادة', 'المجال الفرعي', { t: 'المدرسة', n: 1 }, { t: 'عن الإدارة', n: 1 }, { t: 'عن المملكة', n: 1 }, { t: 'عن المرجع الأعلى', n: 1 }], rowsH.map(({ s, o }) => `<tr class="nf-heat"><td>${s.ar}</td><td>${esc(o.name)}</td><td class="n">${pc(o.school)}</td>${cell(o.gapAdmin)}${cell(o.gapKingdom)}${cell(o.gapBench)}</tr>`), { cls: 'nf-heat' }) + '</div>';
    return h;
  }

  function causes(ctx) {
    const A = ctx.A;
    const grp = (k) => A.hypotheses.filter((x) => x.cls === k);
    let h = '<div class="nf-sec"><h3>تصنيف الفرضيات</h3><p class="nf-lead">لا تُنسب الأسباب إلى عامل بعينه ما لم تدعمها البيانات. «مؤكّد» يعني أن الرقم نفسه ثابت في البطاقة؛ «فرضية» تحتاج إلى بيانات داخلية للتحقق؛ «غير قابل للتحديد» لا تجيب عنه البطاقة.</p></div>';
    ['confirmed', 'hypothesis', 'unknown'].forEach((k) => {
      h += `<div class="nf-sec"><h3><span class="nf-cls ${k}">${esc(NA.CLASS_AR[k])}</span> (${grp(k).length})</h3>` + tbl(['العبارة', 'الدليل المتاح', 'كيف يُتحقق/ما المطلوب'], grp(k).map((x) => `<tr><td>${esc(x.title)}</td><td>${esc(x.evidence)}</td><td>${esc(x.verify || '—')}</td></tr>`)) + '</div>';
    });
    return h;
  }

  function priority(ctx) {
    const A = ctx.A;
    const rows = A.priority.map((p) => `<tr><td class="n"><b>${p.rank}</b></td><td>${esc(p.subjectAr)}</td><td>${esc(p.subdomain)}</td><td class="n">${pc(p.current)}</td><td>${esc(p.benchmarkText)}</td><td class="n">${dlt(p.gapBench)}</td><td><span class="nf-sev ${p.severity || ''}">${esc(p.severityAr)}</span><br><small>درجة ${p.score == null ? NAV : p.score}/12</small></td><td><select data-act="importance" data-key="${esc(p.key)}" aria-label="الأهمية"><option value="">يحدده فريق المدرسة</option>${['high', 'medium', 'low'].map((k) => `<option value="${k}"${p.importance === k ? ' selected' : ''}>${NA.SEV_AR[k]}</option>`).join('')}</select></td><td>${esc(p.intervention)} ${tag('sug')}</td><td>${esc(p.timeline)}</td><td>${esc(p.role)}</td><td>${esc(p.evidence)}</td><td>${esc(p.kpi)}</td></tr>`);
    return `<div class="nf-sec"><h3>مصفوفة الأولويات ${tag('calc')}</h3><div class="nf-msg info"><b>${esc(A.rule.title)}:</b> ${esc(A.rule.text)}</div>` + tbl(['الترتيب', 'المادة', 'المجال الفرعي', { t: 'النتيجة الحالية', n: 1 }, 'المرجعية', { t: 'الفجوة', n: 1 }, 'الشدة', 'الأهمية/الأثر (تقدير الفريق)', 'التدخل المقترح', 'الجدول الزمني', 'الدور', 'الدليل', 'مؤشر القياس'], rows) + '</div>';
  }

  const statusSel = (id, cur) => `<select data-act="init-status" data-id="${esc(id)}" aria-label="حالة المبادرة">${Object.keys(NA.INIT_STATUS).map((k) => `<option value="${k}"${cur === k ? ' selected' : ''}>${NA.INIT_STATUS[k]}</option>`).join('')}</select>`;
  function initTable(items) {
    return tbl(['#', 'المبادرة', 'الوصف والمبرر', 'المجال الفرعي', 'المسؤول', 'الفترة', 'مؤشر النجاح', { t: 'الأساس', n: 1 }, { t: 'المستهدف المقترح', n: 1 }, 'وسيلة التحقق', 'المخاطر', 'الحالة'], items.map((i) => `<tr><td>${esc(i.id)}</td><td><b>${esc(i.title)}</b>${i.severity ? ` <span class="nf-sev ${i.severity}">${NA.SEV_AR[i.severity]}</span>` : ''}</td><td>${esc(i.description)}</td><td>${esc(i.subdomain || '—')}</td><td>${esc(i.ownerOverride || i.owner || 'يحدده فريق المدرسة')}</td><td>${i.startWeek ? `الأسبوع ${i.startWeek}–${i.endWeek}` : 'يحدده فريق المدرسة'}</td><td>${esc(i.kpi)}</td><td class="n">${i.baseline == null ? NAV : num(i.baseline)}</td><td class="n">${i.target == null ? 'يحدده الفريق' : num(i.target)}</td><td>${esc(i.evidence)}</td><td>${esc(i.risk)}</td><td>${statusSel(i.id, i.status)}</td></tr>`));
  }
  function plans(ctx) {
    const A = ctx.A, cur = ctx.ui.plan;
    const subs = [...A.subjectPlans.map((p) => [p.subject, p.icon + ' ' + p.ar]), ['integrated', 'الخطة المتكاملة للمدرسة'], ['roadmap', 'خارطة 12 أسبوعًا']];
    let h = `<div class="nf-sub-tabs">${subs.map(([k, n]) => `<button class="nf-tab${cur === k ? ' on' : ''}" data-act="plan-tab" data-k="${k}">${esc(n)}</button>`).join('')}</div>`;
    const ip = A.initProgress;
    h += `<div class="nf-msg info">كل المبادرات والمسؤوليات والمدد <b>مقترحة</b> وقابلة للتعديل ولم تبدأ ما لم تغيّر حالتها. تقدّم الخطة: ${ip.completionRate == null ? NAV : num(ip.completionRate) + '%'} مكتمل (${ip.counts.done} من ${ip.total}) · قيد التنفيذ ${ip.counts.doing} · متأخر ${ip.counts.late} · لم يبدأ ${ip.counts.todo}.</div>`;
    const sp = A.subjectPlans.find((p) => p.subject === cur);
    if (sp) h += `<div class="nf-sec"><h3>خطة ${esc(sp.ar)} ${tag('sug')}</h3><p><b>الهدف:</b> ${esc(sp.goal)}.</p>${initTable(sp.items)}<h4>خطوات عامة للمادة</h4><ul>${sp.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    else if (cur === 'integrated') h += `<div class="nf-sec"><h3>الخطة المتكاملة على مستوى المدرسة ${tag('sug')}</h3>${initTable(A.integrated)}</div>`;
    else h += `<div class="nf-sec"><h3>خارطة الطريق لـ12 أسبوعًا ${tag('sug')}</h3><p class="nf-lead">أسابيع نسبية من لحظة البدء؛ لا تواريخ فعلية لأن المدرسة لم تحدد تاريخ الانطلاق.</p>` + tbl(['الأسبوع', 'المحور', 'المهام', 'المخرج', 'المسؤول'], A.roadmap.map((w) => `<tr><td class="n"><b>${w.week}</b></td><td>${esc(w.focus)}</td><td>${esc(w.tasks)}</td><td>${esc(w.deliverable)}</td><td>${esc(w.owner)}</td></tr>`)) + '</div>';
    return h;
  }

  function targets(ctx) {
    const A = ctx.A, T = A.tracking;
    let h = `<div class="nf-sec"><h3>الحالي مقابل المستهدف ${A.latest}</h3>` + chartBox('نسبة الإتقان %', targetSvg(T.map((t) => ({ label: t.ar, current: t.baseline, official: t.official.value, proposed: t.proposed.value }))), legend([[C.school, 'الحالي ' + A.latest], [C.target, 'المستهدف الرسمي'], ['#7c3aed', 'مستهدف المدرسة المقترح (غير رسمي)']])) + '</div>';
    T.forEach((t) => {
      h += `<div class="nf-sec"><h3>${esc(t.ar)}</h3><div class="nf-kpis"><div class="nf-kpi"><span>الحالي (${A.latest})</span><b>${pc(t.baseline)}</b></div><div class="nf-kpi"><span>${esc(t.official.label)} ${A.latest}</span><b>${pc(t.official.value)}</b><small>${stChip(t.official.status)}<br>فجوة: ${t.gapOfficial == null ? NAV : (t.gapOfficial > 0 ? num(t.gapOfficial) + ' نقطة' : '✔ محقق')}</small></div><div class="nf-kpi"><span>المستهدف الرسمي 2030</span><b>${pc(t.official2030.value)}</b><small>${stChip(t.official2030.status)}</small></div><div class="nf-kpi"><span>${esc(t.proposed.label)}</span><div class="nf-inline"><input type="number" min="0" max="100" step="0.1" id="nf-prop-${esc(t.subject)}" value="${t.proposed.value == null ? '' : t.proposed.value}" placeholder="مثال: ${t.baseline == null ? '' : Math.min(100, Math.round(t.baseline + 5))}" aria-label="مستهدف المدرسة المقترح لـ${esc(t.ar)}"><button class="an-btn sm" data-act="save-prop" data-s="${esc(t.subject)}">حفظ</button></div><small>الفجوة: ${t.proposed.gapPp == null ? 'لم يُحدد' : signed(t.proposed.gapPp) + ' نقطة'}</small></div></div>`;
      h += `<h4>قياسات المتابعة (نسبة الإتقان %)</h4>` + (t.followups.length ? tbl(['القياس', { t: 'القيمة', n: 1 }, { t: 'التحسن المطلق (نقطة)', n: 1 }, { t: 'التحسن النسبي', n: 1 }, { t: 'نسبة الإنجاز نحو الرسمي', n: 1 }, { t: 'نسبة الإنجاز نحو المقترح', n: 1 }, ''], t.followups.map((f) => { const c = NA.trackingCalc(t.baseline, t.official.value, f.value), c2 = NA.trackingCalc(t.baseline, t.proposed.value, f.value); return `<tr><td>${esc(f.label || '—')}${f.at ? ' <small>' + esc(f.at) + '</small>' : ''}</td><td class="n"><b>${num(f.value)}%</b></td><td class="n">${dlt(c.absImprovement)}</td><td class="n">${c.relImprovement == null ? NAV : signed(c.relImprovement) + '%'}</td><td class="n">${c.completion == null ? NAV : num(c.completion) + '%'}</td><td class="n">${c2.completion == null ? NAV : num(c2.completion) + '%'}</td><td><button class="an-btn sm danger" data-act="del-follow" data-s="${esc(t.subject)}" data-id="${esc(f.id)}">حذف</button></td></tr>`; })) : '<p class="nf-lead">لا توجد قياسات متابعة بعد. أضف قياسًا بعد كل اختبار تكويني/بعدي بنمط نافس.</p>');
      h += `<div class="nf-inline" style="margin-top:8px"><input type="text" id="nf-fl-${esc(t.subject)}" placeholder="اسم القياس (مثال: قياس الأسبوع 6)" size="28"><input type="text" id="nf-fa-${esc(t.subject)}" placeholder="التاريخ (اختياري)" size="14"><input type="number" min="0" max="100" step="0.1" id="nf-fv-${esc(t.subject)}" placeholder="النسبة %"><button class="an-btn sm" data-act="add-follow" data-s="${esc(t.subject)}">+ إضافة قياس</button></div></div>`;
    });
    h += `<div class="nf-sec"><h3>صيغ الحساب</h3><ul><li>الفجوة بالنقاط المئوية = المستهدف − الحالي.</li><li>التحسن المطلق = قياس المتابعة − الحالي (نقطة مئوية).</li><li>التحسن النسبي = التحسن المطلق ÷ الحالي × 100.</li><li>نسبة الإنجاز = (قياس المتابعة − الحالي) ÷ (المستهدف − الحالي) × 100 (تظهر فقط إن كان المستهدف أعلى من الحالي).</li><li>المستهدف الرسمي من البطاقة وحدها؛ ومستهدف المدرسة المقترح يدخله فريق المدرسة ولا يُعرض رسميًا في أي موضع.</li><li>البطاقة لا تتضمن مستهدفًا لمتوسط الدرجة؛ تُعرض فوارقه عن الإدارة والمملكة فقط.</li></ul></div>`;
    return h;
  }

  function exportTab(ctx) {
    const A = ctx.A, st = ctx.st, blocked = ctx.exportBlock;
    const hist = (st.exportsHistory || []).slice().reverse();
    return `<div class="nf-sec"><h3>تقرير نافس التحليلي وخطة التحسين</h3><p class="nf-lead">يُبنى التقرير من التحليل المحفوظ نفسه (النسخة ${st.revision}): PDF احترافي بالرسوم البيانية والجداول وخطة التحسين، ونسخة Word قابلة للتحرير. الأرقام واحدة في الاثنين لأنها من بطاقة نافس وحدها.</p>
      ${blocked ? `<div class="nf-msg err">${esc(blocked)}</div>` : ''}
      <div class="nf-inline"><button class="an-btn primary" id="nf-exp-word" data-act="export-docx" ${ctx.exporting || blocked ? 'disabled' : ''}>📄 تحميل Word</button><button class="an-btn primary" id="nf-exp-pdf" data-act="export-pdf" ${ctx.exporting || blocked ? 'disabled' : ''}>📑 تحميل PDF</button><span class="an-exp-status" id="nf-exp-status" data-expstatus role="status" aria-live="polite">${esc(ctx.exportMsg || '')}</span></div>
      <h4>سجل التصدير</h4>${hist.length ? `<ul class="nf-hist">${hist.map((e) => `<li>${e.kind === 'pdf' ? 'PDF' : 'Word'} — ${esc(e.filename)} (${Math.round(e.size / 1024)} ك.ب${e.pages ? '، ' + e.pages + ' صفحة' : ''}) — النسخة ${e.revision} — ${esc(new Date(e.at).toLocaleString('ar-SA-u-nu-latn'))}</li>`).join('')}</ul>` : '<p class="nf-lead">لم يُصدَّر أي ملف بعد.</p>'}</div>`;
  }

  function render(id, ctx) {
    if (id === 'summary') return summary(ctx);
    if (id === 'register') return register(ctx);
    if (id === 'participation') return participation(ctx);
    if (id === 'math' || id === 'reading' || id === 'science') return subject(ctx, id);
    if (id === 'levels') return levels(ctx);
    if (id === 'compare') return compare(ctx);
    if (id === 'causes') return causes(ctx);
    if (id === 'priority') return priority(ctx);
    if (id === 'plans') return plans(ctx);
    if (id === 'targets') return targets(ctx);
    if (id === 'export') return exportTab(ctx);
    if (id === 'entry') return typeof NafsImage !== 'undefined' ? NafsImage.entryTab(ctx) : '';
    return '';
  }
  return { TABS, render, barsSvg, lineSvg, stackedSvg, targetSvg, esc };
});

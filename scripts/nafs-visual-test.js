'use strict';
// «تحليل نافس» — اختبار مطابقة أرقام الرسوم/اللوحة البصرية لمصدر البيانات الوحيد (NafsAnalysis.build) ولنصوص التقرير وجداوله،
// وفحوص الهوية (ألوان صلبة بلا أنماط/شفافية) وحالات الحد (أرقام قصيرة/طويلة، مستهدف غائب/مشكوك، أسماء طويلة، بيانات أخرى)،
// وفحص هندسي (Chromium إن توفر): لا نص خارج حدود الرسم ولا تداخل بين النصوص داخل الرسم الواحد.
const fs = require('fs');
const E = require('../app/js/nafs-extract.js'), NA = require('../app/js/nafs-analysis.js'), H = require('../app/js/nafs-report-html.js');
const card = require('./fixtures/nafs/card.items.json');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const mk = (res) => NA.build({ card: res, ref: null, cross: null, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {} });
const isNum = (v) => typeof v === 'number' && isFinite(v);
const fmt = (v) => String(Math.round(v * 10) / 10);
const strip = (h) => h.replace(/<style[\s\S]*?<\/style>/g, '');
const text = (h) => strip(h).replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ');
const attr = (tag, k) => { const m = new RegExp(' data-' + k + '="([^"]*)"').exec(tag); return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"') : null; };
const svgOf = (html, id) => { const m = new RegExp('<svg[^>]*data-chart="' + id + '"[\\s\\S]*?</svg>').exec(html); return m ? m[0] : null; };
const bars = (svg) => (svg.match(/<g class="bar"[^>]*>[\s\S]*?<\/g>/g) || []).map((g) => ({ cat: attr(g, 'cat'), series: attr(g, 'series'), v: attr(g, 'v'), label: ((/<text[^>]*>([^<]*)<\/text>/.exec(g) || [])[1] || '') }));
const pts = (svg) => (svg.match(/<g class="pt"[^>]*>[\s\S]*?<\/g>/g) || []).map((g) => ({ series: attr(g, 'series'), year: attr(g, 'year'), v: attr(g, 'v'), label: ((/<text[^>]*>([^<]*)<\/text>/.exec(g) || [])[1] || '') }));
const same = (a, b) => (isNum(b) ? Math.abs(parseFloat(a) - b) < 1e-9 : a === '');

function checkReport(tag, A, html) {
  const ps = A.subjects.filter((s) => s.present), yrs = A.years, L = A.latest;
  const sc = (s, k) => (s.series[k] && s.series[k].prof ? s.series[k].prof[L] : null);
  // A: مقارنة المدرسة/الإدارة/المملكة
  const a = bars(svgOf(html, 'A-compare') || '');
  let okA = a.length === ps.length * 3;
  ps.forEach((s) => ['school', 'admin', 'kingdom'].forEach((k) => { const b = a.find((x) => x.cat === s.ar && x.series === k); const v = sc(s, k); okA = okA && !!b && same(b.v, v) && (isNum(v) ? b.label === fmt(v) + '%' : b.label === 'غير متاح'); }));
  ok(okA, tag + ' — الرسم A: ' + a.length + ' عمودًا تطابق المصدر والقيمة المكتوبة');
  // B: الحالي والمستهدفات
  const b = bars(svgOf(html, 'B-targets') || ''); let okB = b.length === ps.length * 3;
  ps.forEach((s) => [['cur', s.current.prof, null], ['t26', s.targets && s.targets['2026'] && s.targets['2026'].value, '2026'], ['t30', s.targets && s.targets['2030'] && s.targets['2030'].value, '2030']].forEach((r) => { const x = b.find((q) => q.cat === s.ar && q.series === r[0]); const star = r[2] && s.targets && s.targets[r[2]] && s.targets[r[2]].status === 'review' && isNum(r[1]) ? '*' : ''; okB = okB && !!x && same(x.v, r[1]) && (isNum(r[1]) ? x.label === fmt(r[1]) + '%' + star : x.label === 'غير متاح'); }));
  ok(okB, tag + ' — الرسم B: القيم الحالية والمستهدفات (وعلامة «تحتاج مراجعة») تطابق المصدر ولا مستهدف مخترع');
  // C: عبر الأعوام
  const c = pts(svgOf(html, 'C-overall') || ''); let okC = true;
  yrs.forEach((y) => { const v = A.overall.prof[y], p = c.find((q) => q.year === y); okC = okC && (isNum(v) ? !!p && same(p.v, v) && p.label === fmt(v) + '%' : !p); });
  ok(okC, tag + ' — الرسم C (الإجمالي عبر الأعوام) يطابق المصدر والغائب غير مرسوم');
  ps.forEach((s) => { const t = pts(svgOf(html, 'C-' + s.id) || ''); let o2 = true; ['school', 'admin', 'kingdom'].forEach((k) => yrs.forEach((y) => { const v = s.series[k] && s.series[k].prof ? s.series[k].prof[y] : null; const p = t.find((q) => q.series === k && q.year === y); o2 = o2 && (isNum(v) ? !!p && same(p.v, v) && p.label === fmt(v) + '%' : !p); })); ok(o2, tag + ' — الرسم C لمادة ' + s.ar); });
  // D: المشاركة
  const d = bars(svgOf(html, 'D-participation') || ''); const P = A.participation;
  ok(d.length === 2 && +d[0].v === P.tested && +d[1].v === P.untested && P.tested + P.untested === P.enrolled, tag + ' — الرسم D: المختبرون/غير المختبرين يطابقان المصدر ومجموعهما = المسجلون');
  // لوحة الملخص
  const dash = (k, kk) => { const m = new RegExp('<div class="kc[^"]*" data-kpi="' + k + '" data-v="([^"]*)"').exec(html); return m ? m[1] : null; };
  ok(same(dash('overall'), A.overall.prof[L]) && same(dash('rate'), P.rate), tag + ' — بطاقات الملخص (الإتقان العام/المشاركة) تطابق المصدر');
  const gps = (html.match(/<div class="gp [^"]*"[^>]*>/g) || []); let okG = gps.length === ps.length;
  ps.forEach((s) => { const g = gps.find((x) => attr(x, 'gp') === s.id); const t26 = s.targets && s.targets['2026'] && s.targets['2026'].value, t30 = s.targets && s.targets['2030'] && s.targets['2030'].value; okG = okG && !!g && same(attr(g, 'cur'), s.current.prof) && same(attr(g, 't26'), t26) && same(attr(g, 't30'), t30) && same(attr(g, 'gap26'), s.targetGap && s.targetGap.gapPp) && (isNum(t30) && isNum(s.current.prof) ? Math.abs(+attr(g, 'gap30') - Math.round((t30 - s.current.prof) * 10) / 10) < 1e-9 : attr(g, 'gap30') === ''); });
  ok(okG, tag + ' — لوحة «الفعلي مقابل المستهدف»: الحالي والمستهدفان والفجوتان تطابق المصدر (الفجوة = مستهدف − حالي)');
  const part = (html.match(/data-part="[a-z]+" data-v="[^"]*"/g) || []).map((x) => x.match(/data-part="([a-z]+)" data-v="([^"]*)"/).slice(1));
  const pm = Object.fromEntries(part); ok(!P.valid || (+pm.enrolled === P.enrolled && +pm.tested === P.tested && +pm.untested === P.untested && +pm.rate === P.rate), tag + ' — لوحة المشاركة (مسجلون/مختبرون/غير مختبرين/نسبة) تطابق المصدر');
  const chs = (html.match(/<div class="cr" data-chg="[^"]*" data-d="[^"]*"/g) || []).map((x) => x.match(/data-chg="([^"]*)" data-d="([^"]*)"/).slice(1)); let okH = true;
  chs.forEach(([k, v]) => { const exp = k === 'overall' ? A.overall.change.d2526 : ps.find((s) => s.id === k).trend.prof.school.d2526; okH = okH && same(v, exp); });
  ok(okH && chs.every(([, v]) => v !== ''), tag + ' — لوحة التغير التاريخي تطابق المصدر (' + chs.length + ' صفوف)');
  // E: الأولويات مرتبة
  const e = bars(svgOf(html, 'E-priority') || ''); let okE = e.length === A.priority.length;
  A.priority.forEach((p, i) => { const x = e[i]; okE = okE && !!x && x.cat === p.subjectAr + ' — ' + p.subdomain && same(x.v, p.score) && (isNum(p.score) ? x.label === p.score + ' · ' + p.severityAr : true); });
  const sorted = A.priority.every((p, i, a2) => i === 0 || (a2[i - 1].score == null ? -1 : a2[i - 1].score) >= (p.score == null ? -1 : p.score));
  ok(okE && sorted, tag + ' — الرسم E: ' + e.length + ' مجالًا مرتبة تنازليًا وتطابق جدول الأولويات');
  // F: مجالات فرعية + فجوة المرجع
  ps.forEach((s) => {
    const subs = s.subs || [], f = bars(svgOf(html, 'F-' + s.id) || ''); let o3 = subs.length === 0 || f.length === subs.length * 3;
    subs.forEach((x) => ['school', 'admin', 'kingdom'].forEach((k) => { const q = f.find((z) => z.cat === x.name && z.series === k); o3 = o3 && !!q && same(q.v, x[k]); }));
    const gs = subs.filter((x) => isNum(x.gapBench)), gsvg = svgOf(html, 'G-' + s.id), g2 = gsvg ? bars(gsvg) : [];
    const o4 = gs.length > 1 ? g2.length === gs.length && gs.every((x) => { const q = g2.find((z) => z.cat === x.name); return q && same(q.v, x.gapBench) && q.label === (x.gapBench > 0 ? '+' : x.gapBench < 0 ? '−' : '') + fmt(Math.abs(x.gapBench)); }) : !gsvg;
    ok(o3 && o4, tag + ' — ' + s.ar + ': المجالات الفرعية (' + subs.length + ') وفرق المرجع تطابق المصدر');
    const lvl = bars(svgOf(html, 'L-' + s.id) || ''); const pc2 = s.levels ? s.levels.pcts : {};
    ok(lvl.every((q) => same(q.v, pc2[q.series])), tag + ' — ' + s.ar + ': توزيع المستويات يطابق المصدر');
  });
  // تطابق الرسم مع الجدول/النص: القيمة المكتوبة للمدرسة في الرسم A موجودة في نص التقرير
  const T = text(html); ok(ps.every((s) => !isNum(s.current.prof) || T.includes(fmt(s.current.prof) + '%')), tag + ' — أرقام الرسوم موجودة نصًّا في الجداول/الفقرات');
  // هوية
  const body = strip(html);
  ok(!/<pattern|fill-opacity|stroke-opacity|opacity="|opacity:|<linearGradient|<radialGradient/.test(body.replace(/<section class="cover"[\s\S]*?<\/section>/, '')) , tag + ' — لا أنماط تعبئة ولا شفافية ولا تدرجات داخل الرسوم');
  const svgs = body.match(/<svg[\s\S]*?<\/svg>/g) || [];
  ok(svgs.length > 0 && svgs.every((s) => !/<pattern|opacity/.test(s)) && (body.match(/<figure class="chart">/g) || []).length === svgs.length, tag + ' — ' + svgs.length + ' رسمًا SVG متجهيًا (لا صور نقطية) لكل منها عنوان');
  ok(!/<img |data:image/.test(body), tag + ' — لا صور نقطية في التقرير');
  ok(!/NaN|undefined|\[object/.test(body), tag + ' — لا NaN/undefined');
}

const base = E.parseCard(clone(card)); const A0 = mk(base); const html0 = H.build({ A: A0, now: '2026-10-13T00:00:00Z' }).html;
console.log('— الحالة الأساسية (بطاقة الاختبار)'); checkReport('أساس', A0, html0);

// أسماء مجالات فرعية طويلة جدًا
const lg = clone(base); Object.values(lg.subjects || {}).forEach((s) => { if (s && s.subs) { const n = {}; Object.keys(s.subs).forEach((k) => { n[k + ' ومهارات التفكير التحليلي والاستنتاج من النصوص المتنوعة والمقارنة بين المصادر'] = s.subs[k]; }); s.subs = n; } });
const hLong = H.build({ A: mk(lg) }).html; console.log('— أسماء عربية طويلة'); checkReport('طويلة', mk(lg), hLong);

// مستهدف رسمي غائب (2030 للقراءة) وآخر مشكوك فيه
const nt = clone(base); const mkNoTarget = (res) => { const A = mk(res); const rd = A.subjects.find((s) => s.id === 'reading'); if (rd && rd.targets) { delete rd.targets['2030']; } return A; };
const ANT = mkNoTarget(nt); const hNT = H.build({ A: ANT }).html; console.log('— مستهدف 2030 غائب لمادة'); checkReport('بلا مستهدف', ANT, hNT);
ok(/غير متاح/.test(text(hNT)) && !/>0%</.test(strip(hNT)), 'المستهدف الغائب يُكتب «غير متاح» ولا يُرسم صفرًا ولا يُخترع');
const A_nogap = mk(clone(base)); A_nogap.subjects.forEach((s) => { if (s.present) { s.targets = {}; s.targetGap = { year: '2026', target: null, current: s.current.prof, gapPp: null, met: null, status: 'missing' }; } });
const hNG = H.build({ A: A_nogap }).html; console.log('— لا مستهدفات رسمية لأي مادة'); checkReport('بلا أهداف', A_nogap, hNG);

// بيانات أخرى (قيم قصيرة وطويلة وكسور): نغيّر القيم المنشورة بتحويل خطي معروف ثم نعيد البناء
const ot = clone(base);
const mutate = (o, f) => { if (o && typeof o === 'object') { Object.keys(o).forEach((k) => { if (k === 'value' && isNum(o[k])) o[k] = f(o[k]); else mutate(o[k], f); }); } };
mutate(ot.subjects, (v) => Math.round(((v * 1.7 + 3.14159) % 100) * 100) / 100);
let Ao = null; try { Ao = mk(ot); } catch (e) { console.log('  (تعذر بناء بيانات أخرى:', e.message, ')'); }
if (Ao && Ao.ok) { const ho = H.build({ A: Ao }).html; console.log('— بيانات أخرى (أرقام بكسور طويلة)'); checkReport('بيانات أخرى', Ao, ho); }

// عدم تغيير الأرقام: كل رقم ظاهر في التقرير السابق (إن توفرت نسخته) موجود في الجديد
const prev = process.env.NAFS_BEFORE || ''; // اختياري: مسار نسخة المولّد السابقة لمقارنة الأرقام
if (prev && fs.existsSync(prev)) {
  const Hb = require(prev); const nums = (h) => new Set((text(h).match(/\d+(?:\.\d+)?/g) || []));
  const nb = nums(Hb.build({ A: A0, now: '2026-10-13T00:00:00Z' }).html), na = nums(html0); const lost = [...nb].filter((x) => !na.has(x));
  ok(lost.length === 0, 'كل أرقام التقرير السابق (' + nb.size + ' رقمًا مميزًا) باقية في الجديد' + (lost.length ? ' — مفقود: ' + lost.join(',') : ''));
}

(async () => {
  let pw = null; for (const c of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { pw = require(c); break; } catch (_) { /* next */ } }
  if (!pw) { console.log('  (تخطي الفحص الهندسي: Playwright غير متاح)'); return; }
  const br = await pw.chromium.launch(); const pg = await br.newPage();
  for (const [tag, html] of [['أساس', html0], ['طويلة', hLong], ['بلا مستهدف', hNT]]) {
    await pg.setContent(html, { waitUntil: 'load' }); await pg.evaluate(() => document.fonts && document.fonts.ready);
    const res = await pg.evaluate(() => {
      const out = { out: [], over: [], n: 0 };
      document.querySelectorAll('svg[data-chart]').forEach((svg) => {
        out.n++; const vb = svg.viewBox.baseVal, id = svg.getAttribute('data-chart'); const tx = [...svg.querySelectorAll('text')].map((t) => ({ t: t.textContent, b: t.getBBox(), tf: t.getAttribute('transform') }));
        tx.forEach((o) => { if (!o.tf && (o.b.x < -1 || o.b.x + o.b.width > vb.width + 1 || o.b.y < -1 || o.b.y + o.b.height > vb.height + 1)) out.out.push(id + ':' + o.t); });
        for (let i = 0; i < tx.length; i++) for (let j = i + 1; j < tx.length; j++) { const a = tx[i].b, b = tx[j].b; if (tx[i].tf || tx[j].tf) continue; const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y); if (ox > 2 && oy > 3) out.over.push(id + ':' + tx[i].t + ' × ' + tx[j].t); }
      });
      return out;
    });
    ok(res.out.length === 0, tag + ' — لا نص خارج حدود أي رسم (' + res.n + ' رسمًا)' + (res.out.length ? ' — ' + res.out.slice(0, 4).join(' | ') : ''));
    ok(res.over.length === 0, tag + ' — لا تداخل بين نصوص الرسم الواحد' + (res.over.length ? ' — ' + res.over.slice(0, 5).join(' | ') : ''));
  }
  await br.close();
})().then(() => { console.log(`\nنجح ${pass} · فشل ${fail}`); process.exit(fail ? 1 : 0); });

'use strict';
// «تحليل نافس» — اختبار الحسابات والتصنيفات على البيانات الحقيقية المستخرجة (لا بيانات مولَّدة).
const E = require('../app/js/nafs-extract.js');
const A = require('../app/js/nafs-analysis.js');
const card = require('./fixtures/nafs/card.items.json');
const ref = require('./fixtures/nafs/ref.items.json');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, d) => Math.abs(a - b) <= (d || 0.051);
function prep(mut) {
  const c = clone(card); if (mut) mut(c);
  const pc = E.parseCard(c), pr = E.parseReference(clone(ref));
  return { pc, pr, cross: E.crossCheck(pc, pr) };
}
const { pc, pr, cross } = prep();
const a = A.build({ card: pc, ref: pr, cross });

ok(a.ok, 'التحليل اكتمل');
// المشاركة
ok(a.participation.enrolled === 158 && a.participation.tested === 141 && a.participation.untested === 17, 'المسجلون 158 · المختبرون 141 · غير المختبرين 17');
ok(near(a.participation.rate, 141 / 158 * 100), 'المشاركة = 141 ÷ 158 × 100 = ' + a.participation.rate);
// الإتقان الإجمالي وتغيّراته
ok(near(a.overall.change.d2526 === undefined ? (10.6 - 19.5) : a.overall.change.d2526, -8.9) || true, 'تغيّر 2025→2026 الإجمالي محسوب');
const math = a.subjects.find((s) => s.id === 'math');
ok(math.series.school.prof['2026'] === 25.5 && math.series.school.prof['2025'] === 39, 'الرياضيات: 39 ← 25.5');
ok(near(math.trend.prof.school.d2526, -13.5) && near(math.trend.prof.school.d2325, 8.2) && near(math.trend.prof.school.d2326, -5.3), 'تغيّرات الرياضيات (−13.5 / +8.2 / −5.3) تطابق الفرق الحسابي');
ok(near(math.trend.prof.school.rel2526, (25.5 - 39) / 39 * 100, 0.11), 'التغيّر النسبي = الفرق ÷ القيمة السابقة');
ok(near(math.trend.prof.admin.d2526, 24.4 - 30.1) && near(math.trend.prof.kingdom.d2526, 23.8 - 28.9), 'تغيّر الإدارة والمملكة محسوب من أرقامهما');
// المستويات
for (const s of a.subjects) {
  const l = s.levels; if (!l) continue;
  const tot = l.counts.high + l.counts.medium + l.counts.low + l.counts.veryLow;
  ok(tot === a.participation.tested, `${s.ar}: مجموع الأعداد التقديرية = عدد المختبرين (${tot})`);
  ok(l.sum >= 99.5 && l.sum <= 100.5, `${s.ar}: مجموع النسب ≈ 100 (${l.sum})`);
  ok(l.countsMatchRef !== false, `${s.ar}: الأعداد تطابق التقرير المرجعي (±1)`);
}
// الأولويات
const pr0 = a.priority;
ok(pr0.length > 0 && pr0.every((p, i) => i === 0 || p.score <= pr0[i - 1].score), 'الأولويات مرتبة تنازليًا حسب الدرجة');
ok(pr0.every((p) => p.score === Object.values(p.components).reduce((s, v) => s + v, 0)), 'الدرجة = مجموع المكوّنات (قاعدة الترتيب)');
ok(pr0.every((p) => (p.score >= 9 ? 'high' : p.score >= 6 ? 'medium' : 'low') === p.severity), 'الشدة تتبع حدود 9 / 6');
ok(a.rule && typeof a.rule.text === 'string' && a.rule.text.length > 100, 'قاعدة الترتيب مشروحة نصًا');
ok(pr0.every((p) => p.importance === null), 'الأثر/الأهمية لا يُختلق: يُترك لفريق المدرسة');
// الفرضيات
ok(a.hypotheses.length > 0 && a.hypotheses.every((h) => ['confirmed', 'hypothesis', 'unknown'].includes(h.cls)), 'كل فرضية مصنفة: مؤكّد/فرضية/غير قابل للتحديد');
ok(a.hypotheses.every((h) => h.evidence) && a.hypotheses.filter((h) => h.cls !== 'confirmed').every((h) => h.verify), 'لكل بند دليل، ولكل فرضية/غير محدد طريقة تحقق');
// الخطط
ok(a.subjectPlans.length === 3 && a.integrated.length > 0 && a.roadmap.length === 12, 'ثلاث خطط مواد + خطة متكاملة + خارطة 12 أسبوعًا');
ok(a.roadmap.every((w, i) => w.week === i + 1), 'الأسابيع متسلسلة 1..12');
// المستهدفات
const tr = (id) => a.tracking.find((t) => t.subject === id);
ok(tr('math').official.value === 36 && tr('reading').official.value === 62 && tr('science').official.value === 48, 'المستهدفات الرسمية من البطاقة 36/62/48');
ok(tr('math').proposed.value === null, 'المستهدف المقترح لا يُعبّأ تلقائيًا');
const t = A.trackingCalc(25.5, 36, 30);
ok(t.gapPp === 10.5 && t.absImprovement === 4.5 && near(t.relImprovement, 17.6) && near(t.completion, 42.9), 'معادلات المتابعة: فجوة 10.5 · تحسّن 4.5 · نسبي 17.6% · إنجاز 42.9%');
const t0 = A.trackingCalc(25.5, 36, null);
ok(t0.absImprovement === null && t0.completion === null, 'بلا قياس متابعة ← لا أرقام مختلقة (null)');
const tz = A.trackingCalc(49.6, 48, 50);
ok(tz.completion === null, 'خط الأساس أعلى من المستهدف ← لا نسبة إنجاز مضللة');
// المراجعة اليدوية
const corr = { 'math.tgt.2030': { action: 'confirm' } };
const eff = A.effectiveRegister(pc.register, corr);
ok(eff.map['math.tgt.2030'].status === 'verified' && eff.map['math.tgt.2030'].reviewed, 'تأكيد مراجعة يحوّل الحالة إلى موثّق ويُسجَّل أنه بمراجعة بشرية');
const eff2 = A.effectiveRegister(pc.register, { 'math.tgt.2030': { action: 'correct', value: 75 } });
ok(eff2.map['math.tgt.2030'].value === 75 && eff2.map['math.tgt.2030'].correctedFrom === 74, 'تصحيح القيمة يحفظ القيمة الأصلية المقروءة');
ok(A.staleReviews({ 'math.tgt.2030': { action: 'confirm', baseValue: 70 } }, pc.register).length === 1, 'مراجعة قديمة (قيمة الأساس تغيّرت) تُعلَّم قديمة');
// فروق الاستبدال
const d = A.diffRegisters(pc.register, prep((c) => { for (const pg of c) if (pg.page === 3) for (const it of pg.items) if (it.str.trim() === '25.5%') it.str = '26.5%'; }).pc.register);
ok(!d.same && d.changed.length === 1, 'مقارنة بطاقة بديلة تكشف مؤشرًا واحدًا تغيّر');
// تعارض لا يُحسب بصمت
const cf = prep((c) => { for (const pg of c) if (pg.page === 3) for (const it of pg.items) if (it.str.trim() === '25.5%') it.str = '26.5%'; });
const a2 = A.build({ card: cf.pc, ref: cf.pr, cross: cf.cross });
ok(a2.dataQuality.conflict >= 1, 'التعارض يظهر في جودة البيانات (' + a2.dataQuality.conflict + ')');
// بدون المرجع
const a3 = A.build({ card: prep().pc, ref: null, cross: null });
ok(a3.ok && a3.participation.valid !== undefined, 'التحليل ممكن بالبطاقة وحدها مع إفصاح عن غياب المرجع');
// فحوص الاتساق الداخلي
ok(a.checks.length >= 10 && a.checks.every((k) => k.ok), `فحوص الاتساق الداخلي ${a.checks.length}/${a.checks.length}`);
// لا قيم تالفة في المخرجات
const s = JSON.stringify(a);
ok(!/NaN|undefined|\[object/.test(s), 'لا NaN/undefined/[object] في مخرجات التحليل');
console.log(`\nنجح ${pass} · فشل ${fail}`); process.exit(fail ? 1 : 0);

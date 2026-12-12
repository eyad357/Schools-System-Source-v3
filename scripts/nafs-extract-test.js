'use strict';
// «تحليل نافس» — اختبار الاستخراج على مخرجات pdf.js الفعلية للملفين الحقيقيين (عناصر نصية مُفرَّغة في fixtures).
// لا يختبر pdf.js نفسه (يعمل في الواجهة)؛ اختبار القراءة داخل المتصفح في ui-nafs-e2e.js.
const E = require('../app/js/nafs-extract.js');
const card = require('./fixtures/nafs/card.items.json');
const ref = require('./fixtures/nafs/ref.items.json');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const get = (reg, id) => reg.find((e) => e.id === id);

const pc = E.parseCard(clone(card));
ok(pc.ok && pc.register.length === 111, 'البطاقة: 111 مؤشرًا مستخرجًا');
const st = {}; pc.register.forEach((e) => { st[e.status] = (st[e.status] || 0) + 1; });
ok(!st.conflict, 'البطاقة: لا تعارضات');
ok(get(pc.register, 'overall.prof.school.2026').value === 10.6 && get(pc.register, 'overall.prof.school.2025').value === 19.5 && get(pc.register, 'overall.prof.school.2023').value === 14.2, 'النسب الإجمالية للمدرسة 14.2/19.5/10.6');
ok(get(pc.register, 'math.tgt.2026').value === 36 && get(pc.register, 'science.tgt.2026').value === 48 && get(pc.register, 'reading.tgt.2026').value === 62, 'مستهدفات 2026 الرسمية 36/48/62');
ok(pc.register.filter((e) => /\.tgt\.2030$/.test(e.id)).every((e) => e.status === 'review'), 'مستهدفات 2030 المقصوصة تبقى «يحتاج إلى مراجعة»');

const pr = E.parseReference(clone(ref));
ok(pr.ok, 'التقرير المرجعي: قُرئ بنجاح');
const x = E.crossCheck(pc, pr);
ok(x.matched === 71 && x.conflicts.length === 0, 'المطابقة مع التقرير المرجعي: 71 مؤشرًا بلا تعارض');

ok(!E.parseCard(clone(ref)).ok && E.parseCard(clone(ref)).code === 'NOT_CARD', 'تقرير مرجعي في خانة البطاقة ← NOT_CARD');
ok(!E.parseReference(clone(card)).ok && E.parseReference(clone(card)).code === 'NOT_REFERENCE', 'بطاقة في خانة المرجع ← NOT_REFERENCE');
const empty = clone(card).map((p) => Object.assign(p, { items: [] }));
const re = E.parseCard(empty);
ok(!re.ok && re.code === 'NO_TEXT', 'ملف بلا نص (ممسوح ضوئيًا) ← NO_TEXT');
ok(!E.parseCard([]).ok, 'قائمة صفحات فارغة ← فشل صريح لا نجاح وهمي');

// تعارض مصطنع: تغيير «25.5%» إلى «26.5%» في نسخة من البطاقة (والمرجع يقول 25.5) يجب أن يظهر تعارضًا لا أن يُخفى
const c2 = clone(card); let changed = 0;
for (const pg of c2) for (const it of pg.items) { if (pg.page === 3 && it.str.trim() === '25.5%') { it.str = '26.5%'; changed++; } }
ok(changed === 1, 'جُهّزت بطاقة معدّلة بقيمة واحدة مختلفة');
const pc2 = E.parseCard(c2), x2 = E.crossCheck(pc2, E.parseReference(clone(ref)));
ok(x2.conflicts.length >= 1, 'القيمة المختلفة بين المصدرين تُسجَّل تعارضًا (' + x2.conflicts.length + ')');
const e2 = pc2.register.find((e) => e.id === 'math.prof.school.2026');
ok(e2 && e2.status === 'conflict', 'حالة المؤشر المتعارض = conflict ولا يُعتمد تلقائيًا');

ok(pc.register.every((e) => e.value == null || typeof e.value === 'number'), 'القيم أرقام أو null');
ok(!pc.register.some((e) => e.status === 'missing' && e.value === 0), 'القيمة المفقودة لا تتحول إلى صفر');
console.log(`\nنجح ${pass} · فشل ${fail}`); process.exit(fail ? 1 : 0);

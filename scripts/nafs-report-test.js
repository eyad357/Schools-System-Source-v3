'use strict';
// «تحليل نافس» — اختبار مُولّد التقرير التحليلي (NafsReportHtml) على بيانات البطاقة الحقيقية ومتغيرات مصطنعة.
// قواعد: البطاقة مصدر الأرقام الوحيد؛ لا تسرّب بين مدارس؛ المفقود ≠ 0؛ لا تقرير عند غياب البيانات الأساسية.
const E = require('../app/js/nafs-extract.js'), NA = require('../app/js/nafs-analysis.js'), H = require('../app/js/nafs-report-html.js');
const card = require('./fixtures/nafs/card.items.json');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔', m); } else { fail++; console.log('  ✘', m); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const mk = (res, extra) => NA.build(Object.assign({ card: res, ref: null, cross: null, reviews: {}, proposed: {}, importance: {}, followups: {}, initiatives: {} }, extra || {}));
const noCss = (h) => h.replace(/<style[\s\S]*?<\/style>/g, '');
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ');

const res = E.parseCard(clone(card)); const A = mk(res);
const b = H.build({ A, now: '2026-10-13T00:00:00Z' }); const t = text(b.html);
ok(b.html.startsWith('<!doctype html>') && /dir="rtl"/.test(b.html), 'HTML كامل بترميز واتجاه RTL');
['الملخص التنفيذي', 'النتائج العامة والمشاركة', 'تحليل مادة الرياضيات', 'تحليل مادة القراءة', 'تحليل مادة العلوم', 'قراءة الأسباب المحتملة', 'ترتيب الأولويات ومعاييره', 'التوصيات', 'خطة التحسين', 'المتابعة وقياس الأثر', 'الخاتمة والقرارات المقترحة'].forEach((h) => ok(t.includes(h), 'فصل: ' + h));
ok(b.stats.charts >= 14 && (b.html.match(/<svg/g) || []).length === b.stats.charts, 'الرسوم: ' + b.stats.charts + ' رسمًا (SVG) مع عناوين');
ok((b.html.match(/<figcaption>/g) || []).length === b.stats.charts, 'لكل رسم عنوان');
ok(/النسبة المئوية \(%\)/.test(b.html) && /عام التطبيق/.test(b.html), 'عناوين المحاور والوحدات موجودة');
ok(['25.5', '32.6', '49.6', '10.6', '89.2', '141', '158', '36%', '62%', '48%'].every((v) => t.includes(v)), 'الأرقام الأساسية من البطاقة حاضرة');
ok(!/التقرير المرجعي|undefined|NaN|\[object/.test(noCss(b.html)), 'لا ذكر للتقرير المرجعي ولا undefined/NaN');
ok(b.tocEntries.length === 11 && /href="#c-exec"/.test(b.html), 'فهرس بروابط داخلية للفصول');
ok(['من البطاقة', 'محسوب', 'تحليل', 'مقترح'].every((w) => b.html.includes('class="tg ' + ({ 'من البطاقة': 'src', 'محسوب': 'calc', 'تحليل': 'ana', 'مقترح': 'sug' }[w]))), 'وسوم المصدر الأربعة مستخدمة');
ok(/المستهدفات المقترحة|اقتراحات لا قرارات/.test(t) && /المستهدف المقترح للمدرسة/.test(t), 'المقترح منفصل عن الرسمي ومعلَن');
ok(/تحتاج إلى مراجعة/.test(t), 'المستهدفات الرسمية المقصوصة موسومة «تحتاج إلى مراجعة»');
ok(b.html.includes('@page') && b.html.includes('break-inside:avoid') && /table-header-group/.test(b.html), 'قواعد طباعة: صفحات وعدم تقطيع الجداول/الرسوم');
const bf = H.build({ A, now: '2026-10-13T00:00:00Z' }, { tocPages: b.tocEntries.map((_, i) => i + 3) });
ok(/<bdi class="n">3<\/bdi>/.test(bf.html), 'ترقيم الفهرس بعد معرفة الصفحات');
ok(/font-face/.test(b.html) && !/font-face/.test(H.build({ A }, { fonts: false }).html), 'الخط المضمّن اختياري (للمعاينة بلا خط data:)');

// مدرسة أخرى: لا تسرّب
const r2 = clone(res); r2.school.name = { raw: 'ثانوية الأمير سلطان', text: 'ثانوية الأمير سلطان', status: 'verified', page: 1 }; r2.school.code = { raw: 'S-99999', text: 'S-99999', status: 'verified', page: 1 }; r2.school.stage = { raw: 'x', text: 'المرحلة الثانوية', status: 'verified', page: 1 };
const t2 = text(H.build({ A: mk(r2), now: '2026-10-13T00:00:00Z' }).html);
ok(t2.includes('ثانوية الأمير سلطان') && t2.includes('S-99999') && !t2.includes('الملك سعود') && !t2.includes('S-10633'), 'مدرسة أخرى: بياناتها وحدها (لا تسرّب من مدرسة سابقة)');
ok(!/متوسطة/.test(text(H.build({ A: mk(r2) }).html).slice(0, 400)), 'لا اسم مدرسة مكتوب ثابتًا في القالب');

// قيمة مفقودة لا تتحول إلى صفر: حذف قيمة 2025 للقراءة
const r3 = clone(res); const rd = r3.subjects.reading; if (rd && rd.prof && rd.prof.school) delete rd.prof.school['2025'];
const A3 = mk(r3); const h3 = H.build({ A: A3 });
ok(/غير متاح/.test(text(h3.html)) && !/>0%</.test(h3.html.replace(/<style[\s\S]*?<\/style>/g, '')) , 'قيمة مفقودة ← «غير متاح» لا 0%');
ok(!/NaN|undefined/.test(noCss(h3.html)), 'مع قيمة مفقودة لا NaN/undefined');

// غياب مادة كاملة
const r4 = clone(res); r4.subjects.science = null; r4.register = r4.register.filter((e) => e.subject !== 'science');
let h4 = null, e4 = null; try { h4 = H.build({ A: mk(r4) }); } catch (e) { e4 = e; }
ok(h4 && !e4 && !/c-science/.test(h4.html) && !/NaN|undefined/.test(noCss(h4.html)), 'غياب مادة العلوم: لا فصل لها ولا قيم وهمية');

// بيانات أساسية غائبة
const empty = clone(card).map((p) => (p.page >= 2 ? Object.assign(p, { items: [] }) : p)); const pe = E.parseCard(empty);
ok(!pe.ok || !!E.essentialProblem(pe), 'غياب نتائج المواد الأساسية ← لا تقرير (رسالة: ' + (pe.ok ? E.essentialProblem(pe).slice(0, 40) : pe.error.slice(0, 40)) + '…)');
ok(E.essentialProblem(res) === '', 'البطاقة السليمة لا تُمنع');
let thr = false; try { H.build({ A: { ok: false } }); } catch (_) { thr = true; } ok(thr, 'تحليل غير صالح ← خطأ صريح لا تقرير شكلي');
console.log(`\nنجح ${pass} · فشل ${fail}`); process.exit(fail ? 1 : 0);

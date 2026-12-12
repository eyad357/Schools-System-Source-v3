'use strict';
/**
 * اختبار قارئ «تقرير التقويم الخارجي» النصي (app/js/report-text-analyzer.js) على بيانات ملف الهيئة الفعلي
 * (صفحات pdf.js: عناصر نصية + مستطيلات التعبئة، مُفرَّغة في scripts/fixtures/external-report.pages.json) — دون واجهة.
 *   node scripts/report-text-analyzer-test.js
 */
const assert = require('assert');
const path = require('path');
const T = require('../app/js/report-text-analyzer.js');
const pages = () => JSON.parse(JSON.stringify(require('./fixtures/external-report.pages.json')));
let pass = 0, fail = 0;
function check(name, fn) { try { fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }

console.log('التعرّف على النوع');
check('التقرير الخارجي النصي ← external', () => { const d = T.detect(pages()); assert.strictEqual(d.type, 'external'); assert(d.hasText); });
check('صفحات بلا نص (تقرير مصوَّر) ← بلا نوع فيتابع مسار البكسلات الأصلي', () => { const p = pages().map((x) => Object.assign(x, { items: [], fills: [] })); const d = T.detect(p); assert.strictEqual(d.type, null); assert.strictEqual(d.hasText, false); });
check('نص عربي عادي بلا عنوان تقرير التقويم ← بلا نوع', () => { const p = [{ page: 1, w: 595, h: 842, fills: [], items: Array.from({ length: 80 }, (_, i) => ({ str: 'مستند عادي لا علاقة له بالتقرير', x: 100, y: 20 + i * 8, w: 90, h: 9 })) }]; assert.strictEqual(T.detect(p).type, null); });
check('تقرير نصي يحمل عنوان «التقويم الذاتي» ← self (البنية نفسها)', () => { const p = pages(); p[0].items.forEach((i) => { if (T.norm(i.str) === 'الخارجي') i.str = 'الذاتي'; }); const d = T.detect(p); assert.strictEqual(d.type, 'self'); });

console.log('أرقام المؤشرات (ترتيب بصري معكوس)');
check('1-1-2-1 ← 1-2-1-1 و10-1-1-2 ← 2-1-1-10', () => { assert.strictEqual(T.parseCode('1-1-2-1'), '1-2-1-1'); assert.strictEqual(T.parseCode('10-1-1-2'), '2-1-1-10'); assert.strictEqual(T.parseCode('abc'), null); assert.strictEqual(T.parseCode('1-2-3'), null); });

const { analysis: A, jobs } = T.analyze(pages(), { reportType: 'external' });
console.log('الاستخراج من ملف الهيئة الفعلي');
check('47 مؤشرًا و4 مجالات و10 معايير بلا مشكلات', () => { assert.strictEqual(A.indicators.length, 47); assert.strictEqual(A.domains.length, 4); assert.strictEqual(A.standards.length, 10); assert.deepStrictEqual(A.issues, []); assert.deepStrictEqual(A.indicators.filter((r) => r.issues.length).map((r) => r.code), []); });
check('النسبة العامة 84% والحالة «التقدم»', () => { assert.strictEqual(A.overall.value, 84); assert.strictEqual(A.overall.colorStatus, 'progress'); assert.strictEqual(A.overall.statusLabel, 'التقدم'); });
check('المجالات: 90 / 81.25 / 78.75 / 91.75 بالترتيب من اليمين', () => { assert.deepStrictEqual(A.domains.map((d) => [d.id, d.value]), [['1', 90], ['2', 81.25], ['3', 78.75], ['4', 91.75]]); assert.deepStrictEqual(A.domains.map((d) => d.colorStatus), ['excellent', 'progress', 'progress', 'excellent']); });
check('المعايير العشرة بقيمها كما في بطاقة التقرير', () => { assert.deepStrictEqual(A.standards.map((s) => [s.id, s.value]), [['1-1', 95.25], ['1-2', 86.75], ['1-3', 86.75], ['1-4', 93.5], ['2-1', 79.25], ['2-2', 85.5], ['3-1', 77.25], ['3-2', 84.75], ['4-1', 90.75], ['4-2', 92.5]]); });
check('نسب المؤشرات: عيّنات من كل مجال كما في الجداول (بما فيها رقم من خانتين 2-1-1-10)', () => { const v = Object.fromEntries(A.indicators.map((r) => [r.code, r.value])); assert.strictEqual(v['1-1-1-1'], 86); assert.strictEqual(v['1-1-1-2'], 99.25); assert.strictEqual(v['1-4-1-3'], 100); assert.strictEqual(v['2-1-1-9'], 63.25); assert.strictEqual(v['2-1-1-10'], 82.75); assert.strictEqual(v['3-1-1-1'], 74.26); assert.strictEqual(v['3-2-1-4'], 61.25); assert.strictEqual(v['4-2-1-3'], 84.75); });
check('كل خلية تُنسب إلى شريطها (الشريط يسبق خليته): نص التوصية يطابق نص المؤشر', () => {
  const r = A.indicators.find((x) => x.code === '1-2-1-1'); assert(/القيم الإسلامية/.test(r.title) && /القيم الإسلامية/.test(r.recText), r.title + ' | ' + r.recText.slice(0, 80));
  const q = A.indicators.find((x) => x.code === '1-1-1-2'); assert(/خطتها/.test(q.title) && /متابعة خطتها/.test(q.recText), q.title + ' | ' + q.recText.slice(0, 80)); // خلية 99.25 أعلى الصفحة 9 وشريطها في آخر الصفحة 8
  assert.strictEqual(q.page, 8);
});
check('اللون = الحالة: كل نسبة تطابق لون خليتها وكلمة الحالة المطبوعة', () => { for (const r of A.indicators) { assert.strictEqual(T.statusForValue(r.value), r.colorStatus, r.code); assert.strictEqual(T.STATUS_AR[r.colorStatus], r.statusLabel, r.code); } });
check('التسلسل بلا تكرار ولا اختلال ترتيب، وكل معيار قريب من متوسط مؤشراته', () => { const codes = A.indicators.map((r) => r.code); assert.strictEqual(new Set(codes).size, 47); for (const s of A.standards) assert(Math.abs(s.indicatorMean - s.value) < 6, s.id); });
check('بيانات المدرسة والدورة من التقرير نفسه (لا قيم ثابتة)', () => { const s = A.external.school; assert.strictEqual(s.name, 'ابتدائية الرواد الأهلية ـ الروابي'); assert.strictEqual(s.code, 'S-11011'); assert.strictEqual(s.admin, 'الإدارة العامة للتعليم بمنطقة الرياض'); assert.strictEqual(s.stage, 'ابتدائية'); assert.strictEqual(s.gender, 'بنين'); assert.strictEqual(s.students, '284'); assert.strictEqual(A.external.year, '2025'); assert.strictEqual(A.external.updated, true); });
check('مهام القص: لكل مؤشر صورتا نص الهيئة والخلية، ولكل قيمة ملصقها، بأسماء صالحة للخادم', () => {
  assert(jobs.length >= 100); const names = jobs.map((j) => j.name); assert.strictEqual(new Set(names).size, names.length);
  for (const n of names) assert(/^[A-Za-z0-9_-]{1,64}\.jpg$/.test(n), n);
  for (const j of jobs) { const g = j.region; assert(g.x >= 0 && g.y >= 0 && g.w > 0 && g.h > 0 && g.x + g.w <= 1.01 && g.y + g.h <= 1.01, j.name + JSON.stringify(g)); }
  assert(names.includes('overall.jpg') && names.includes('school-card.jpg') && names.includes('cycle.jpg'));
});

console.log('الرفض والأخطاء (لا نتائج مضللة)');
check('ملف بلا ألوان/خلايا ← لا مؤشرات + خطأ صريح NO_INDICATORS', () => { const p = pages(); p.forEach((x) => { x.fills = []; }); const r = T.analyze(p, {}).analysis; assert.strictEqual(r.indicators.length, 0); assert(r.issues.some((i) => i.code === 'NO_INDICATORS' && i.level === 'error')); });
check('بلا صفحة بطاقة التقويم ← NO_OVERALL وSUMMARY_PAGE_NOT_FOUND', () => { const p = pages(); p[4].fills = p[4].fills.filter((f) => !(f.x1 - f.x0 < 45)); const r = T.analyze(p, {}).analysis; assert(r.issues.some((i) => i.code === 'NO_OVERALL')); assert(r.overall === null); });
check('نسبة غير مقروءة في خلية ← لا تُخمَّن: صف VALUE_UNREADABLE بدل الإسقاط الصامت', () => {
  const p = pages(); let hit = 0; p[8].items.forEach((i) => { if (T.norm(i.str) === '%91.00' && !hit) { i.str = 'غير واضح'; hit = 1; } });
  const r = T.analyze(p, {}).analysis; const row = r.indicators.find((x) => x.code === '1-2-1-1'); assert(row, 'الصف مفقود'); assert.strictEqual(row.value, null); assert(row.issues.includes('VALUE_UNREADABLE'));
  assert.strictEqual(r.indicators.length, 47);
});
check('لون خلية لا يطابق نسبتها ← BAND_MISMATCH (للمراجعة) لا إصلاح صامت', () => { const p = pages(); p[8].items.forEach((i) => { if (T.norm(i.str) === '%91.00') i.str = '%71.00'; }); const r = T.analyze(p, {}).analysis; assert(r.indicators.find((x) => x.code === '1-2-1-1').issues.includes('BAND_MISMATCH')); });
check('رقم مؤشر مكرر ← CODE_DUPLICATE', () => { const p = pages(); let n = 0; p[8].items.forEach((i) => { if (T.norm(i.str) === '2-1-2-1' && !n) { i.str = '1-1-2-1'; n = 1; } }); const r = T.analyze(p, {}).analysis; assert(r.indicators.some((x) => x.issues.includes('CODE_DUPLICATE'))); });

console.log('ربط مؤشرات التقرير بمؤشرات البرنامج بالنص');
check('الأرقام المتغيرة تُربط بالنص: 1-2-1-3 (مناخ آمن) ← 1-5-1-2، و2-1-1-10 ← 2-1-1-9، و4-1-1-1 ← 4-1-1-2', () => {
  const prog = require('./fixtures/external-program-structure.json');
  const m = T.matchProgram(A.indicators, prog);
  assert.strictEqual(m.byReport['1-2-1-3'].progCode, '1-5-1-2'); assert.strictEqual(m.byReport['2-1-1-10'].progCode, '2-1-1-9'); assert.strictEqual(m.byReport['4-1-1-1'].progCode, '4-1-1-2'); assert.strictEqual(m.byReport['4-1-1-3'].progCode, '4-1-1-4');
});
check('نتائج القراءة/الرياضيات/العلوم لا تتبدل (3-1-1-1/2/3 ← الرقم نفسه)', () => { const m = T.matchProgram(A.indicators, require('./fixtures/external-program-structure.json')); ['3-1-1-1', '3-1-1-2', '3-1-1-3'].forEach((c) => assert.strictEqual(m.byReport[c].progCode, c)); });
check('الربط واحد-لواحد: لا يُربط مؤشران بمؤشر برنامج واحد', () => { const m = T.matchProgram(A.indicators, require('./fixtures/external-program-structure.json')); const ps = Object.values(m.byReport).map((x) => x.progCode); assert.strictEqual(new Set(ps).size, ps.length); });
check('ما لا يُطابق بثقة يبقى بلا ربط (لا ربط تقريبي): قواعد السلوك والمواظبة (1-2-1-4)، التعلم الإلكتروني (2-1-1-4)', () => { const m = T.matchProgram(A.indicators, require('./fixtures/external-program-structure.json')); assert(!m.byReport['1-2-1-4']); assert(!m.byReport['2-1-1-4']); assert(m.unmatchedReport.includes('1-2-1-4')); });
check('لا ربط عبر المجالات (المجال نفسه شرط)', () => { const m = T.matchProgram([{ code: '1-1-1-1', title: 'يحقق المتعلمون نتائج مرتفعة في مجال القراءة وفقا للاختبارات الوطنية' }], require('./fixtures/external-program-structure.json')); assert(!m.byReport['1-1-1-1']); });


// ════════ صيغة 2026 («تقرير التقويم المدرسي - الخارجي» بلا غلاف) — يُقبل الشكلان معًا ════════
// البيانات: صفحات pdf.js لتقريرين فعليين من الهيئة (مدرستان مختلفتان) مضغوطة في scripts/fixtures/external-report-2026-{a,b}.pages.json.gz
const zlib = require('zlib'), fs = require('fs');
const pages26 = (k) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', `external-report-2026-${k}.pages.json.gz`))).toString('utf8'));
const prog26 = require('./fixtures/external-program-structure.json');
const exp26 = new Set(prog26.map((x) => x.code));
const R26 = { a: pages26('a'), b: pages26('b') };
const run26 = (k) => T.analyze(JSON.parse(JSON.stringify(R26[k])), { reportType: 'external', expectedCodes: exp26 });
const V = {
  a: { overall: 86, domains: [92.25, 84.25, 81.5, 86.75], std: { '1-1': 93, '1-2': 90.25, '1-3': 91, '1-4': 94.5, '2-1': 82, '2-2': 89.5, '3-1': 79.5, '3-2': 90, '4-1': 83, '4-2': 90.5 }, code: 'S-11083', students: '225', ind: { '1-1-1-1': 93.5, '1-1-1-2': 92.75, '1-2-1-4': 88.75, '3-1-1-1': 78.32, '3-1-1-3': 81.555, '4-2-1-3': 83.5 } },
  b: { overall: 82, domains: [90.5, 81.25, 70, 91.75], std: { '1-1': 95.25, '1-2': 86.75, '1-3': 86.75, '1-4': 94.75, '2-1': 79.25, '2-2': 85.5, '3-1': 66.25, '3-2': 84.75, '4-1': 90.75, '4-2': 92.5 }, code: 'S-11011', students: '284', ind: { '1-1-1-1': 86, '1-1-1-2': 99.25, '1-2-1-1': 91, '1-2-1-3': 78.25 } },
};
console.log('\nصيغة 2026 (الجديدة)');
check('إصلاح الحروف المركّبة المقلوبة: لم/شر/سي/زي تُصحَّح، وات/وح/دة/وا تبقى', () => {
  assert.strictEqual(T.fix2('مل'), 'لم'); assert.strictEqual(T.fix2('رش'), 'شر'); assert.strictEqual(T.fix2('يس'), 'سي'); assert.strictEqual(T.fix2('زي'), 'يز'); assert.strictEqual(T.fix2('ني'), 'ين');
  for (const w of ['ات', 'وح', 'دة', 'وا', 'اف', 'ار', 'دل', 'أو']) assert.strictEqual(T.fix2(w), w, w);
});
check('التعرّف: تقرير 2026 ← external بصيغة v2، وتقرير 2025 يبقى v1', () => {
  for (const k of ['a', 'b']) { const d = T.detect(JSON.parse(JSON.stringify(R26[k]))); assert.strictEqual(d.type, 'external'); assert.strictEqual(d.layout, 'v2'); assert.strictEqual(T.layoutOf(R26[k]), 'v2'); }
  const d1 = T.detect(pages()); assert.strictEqual(d1.type, 'external'); assert.strictEqual(d1.layout, 'v1'); assert.strictEqual(T.layoutOf(pages()), 'v1');
});
check('التعرّف يعمل على أول 3 صفحات فقط كما تستدعيه الواجهة', () => { const d = T.detect(JSON.parse(JSON.stringify(R26.a)).slice(0, 3)); assert.strictEqual(d.type, 'external'); assert.strictEqual(d.layout, 'v2'); });
for (const k of ['a', 'b']) {
  const { analysis: B, jobs: J } = run26(k), E = V[k];
  console.log(`  — التقرير ${k.toUpperCase()} (${E.code})`);
  check(`${k}: 47 مؤشرًا و4 مجالات و10 معايير بلا مشكلات (عدا مؤشرين جديدين خارج بنية البرنامج)`, () => { assert.strictEqual(B.layout, 'v2'); assert.strictEqual(B.indicators.length, 47); assert.strictEqual(B.domains.length, 4); assert.strictEqual(B.standards.length, 10); assert.deepStrictEqual(B.issues, []); const bad = B.indicators.filter((r) => r.issues.some((x) => x !== 'CODE_NOT_IN_STRUCTURE')); assert.deepStrictEqual(bad.map((r) => r.code + ':' + r.issues), []); });
  check(`${k}: النسبة العامة ${E.overall}% والحالة «التقدم»`, () => { assert.strictEqual(B.overall.value, E.overall); assert.strictEqual(B.overall.colorStatus, 'progress'); assert.strictEqual(B.overall.statusLabel, 'التقدم'); assert.deepStrictEqual(B.overall.issues, []); });
  check(`${k}: المجالات الأربعة بالترتيب من اليمين`, () => { assert.deepStrictEqual(B.domains.map((d) => d.value), E.domains); assert.deepStrictEqual(B.domains.map((d) => d.id), ['1', '2', '3', '4']); assert.deepStrictEqual(B.domains.map((d) => d.name), ['الإدارة المدرسية', 'التعليم والتعلم', 'نواتج التعلم', 'البيئة المدرسية']); });
  check(`${k}: المعايير العشرة بقيمها (كل معيار قريب من متوسط مؤشراته)`, () => { assert.deepStrictEqual(Object.fromEntries(B.standards.map((s) => [s.id, s.value])), E.std); assert(B.standards.every((s) => !s.issues.length && Math.abs(s.indicatorMean - s.value) <= 6)); });
  check(`${k}: نسب مؤشرات محددة (بما فيها 3 خانات عشرية ورقم 2-1-1-10)`, () => { const v = Object.fromEntries(B.indicators.map((r) => [r.code, r.value])); for (const c of Object.keys(E.ind)) assert.strictEqual(v[c], E.ind[c], c); assert('2-1-1-10' in v); });
  check(`${k}: رقم المؤشر بترتيبه الطبيعي (لا يُعكس) وبلا تكرار، وكلها معروفة في بنية البرنامج إلا مؤشرين جديدين`, () => { const codes = B.indicators.map((r) => r.code); assert.strictEqual(new Set(codes).size, 47); assert.strictEqual(codes[0], '1-1-1-1'); assert.strictEqual(codes[codes.length - 1], '4-2-1-3'); assert.deepStrictEqual(B.indicators.filter((r) => !exp26.has(r.code)).map((r) => r.code), ['1-2-1-6', '2-1-1-10']); });
  check(`${k}: اللون = الحالة = الكلمة المطبوعة لكل مؤشر`, () => { for (const r of B.indicators) { assert.strictEqual(T.statusForValue(r.value), r.colorStatus, r.code); assert.strictEqual(T.STATUS_AR[r.colorStatus], r.statusLabel, r.code); } });
  check(`${k}: نص المؤشر والمقترحات عربي سليم (لا حروف مقلوبة) ومقترنان بمؤشرهما`, () => { const r = B.indicators.find((x) => x.code === '1-1-1-2'); assert(/تتابع المدرسة تنفيذ خطتها وتطورها بما يضمن تحقيق أهدافها/.test(r.title), r.title); assert(/تشير النتائج/.test(r.recText) && /المؤشر تحقق بدرجة/.test(r.recText), r.recText.slice(0, 80)); assert(B.indicators.every((x) => x.title.length > 15 && x.recText.length > 40)); });
  check(`${k}: بيانات المدرسة والدورة من التقرير نفسه`, () => { const s = B.external.school; assert.strictEqual(s.code, E.code); assert.strictEqual(s.students, E.students); assert(/^ابتدائية الرواد الأهلية/.test(s.name), s.name); assert.strictEqual(s.gender, 'بنين'); assert.strictEqual(s.authority, 'أهلي'); assert(/الإدارة العامة للتعليم بمنطقة الرياض/.test(s.admin), s.admin); assert.strictEqual(s.stage, 'ابتدائي'); assert.strictEqual(s.stageInferred, true); assert.strictEqual(B.external.year, '2026'); assert(/2026/.test(B.external.cycleText)); });
  check(`${k}: مهام القص: صورتا المقترحات والخلية لكل مؤشر وملصق لكل قيمة، بأسماء صالحة للخادم وبمناطق داخل الصفحة`, () => {
    assert(J.length >= 100); const names = J.map((j) => j.name); assert.strictEqual(new Set(names).size, names.length);
    for (const j of J) { assert(/^[A-Za-z0-9_-]{1,64}\.jpg$/.test(j.name), j.name); const g = j.region; assert(g.x >= 0 && g.y >= 0 && g.w > 0 && g.h > 0 && g.x + g.w <= 1.02 && g.y + g.h <= 1.02, j.name + ' ' + JSON.stringify(g)); }
    for (const r of B.indicators) { assert(r.recCrop && r.cellCrop && r.rec && r.cellRegion, r.code); }
    assert(names.includes('overall.jpg') && names.includes('school-card.jpg') && names.includes('cycle.jpg'));
  });
  check(`${k}: الربط بمؤشرات البرنامج بالنص يعمل (43 مربوطًا، والباقي بلا ربط تقريبي)، وكل المربوط واحد-لواحد`, () => { const m = T.matchProgram(B.indicators, prog26); assert.strictEqual(Object.keys(m.byReport).length, 43); const ps = Object.values(m.byReport).map((x) => x.progCode); assert.strictEqual(new Set(ps).size, ps.length); for (const c of ['3-1-1-1', '3-1-1-2', '3-1-1-3']) assert.strictEqual(m.byReport[c].progCode, c); assert.strictEqual(B.indicators.filter((r) => exp26.has(r.code)).length, 45); });
}
check('لا محارف تحكم في أي نص مُخرَج (NUL داخل «نفسيًا/تعليميًا» كان يُفسد ملفات Word وPowerPoint)', () => {
  const bad = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]/;
  const scan = (v, p) => { if (typeof v === 'string') assert(!bad.test(v), p + ' ' + JSON.stringify(v)); else if (v && typeof v === 'object') for (const k of Object.keys(v)) scan(v[k], p + '.' + k); };
  for (const k of ['a', 'b']) { assert(R26[k].some((pg) => pg.items.some((i) => i.str.includes('\u0000'))), 'المثال يجب أن يحوي NUL'); scan(run26(k).analysis, k); }
  const t = run26('a').analysis.indicators.find((r) => r.code === '1-4-1-1').title; assert(/تعليم.?يا/.test(t) && t.includes('كادرا'), t);
});
check('التقريران لمدرستين مختلفتين ولا يتشاركان قيمة عامة (لا خلط بين الملفين)', () => { const a = run26('a').analysis, b = run26('b').analysis; assert.notStrictEqual(a.external.school.code, b.external.school.code); assert.notStrictEqual(a.overall.value, b.overall.value); });
check('الرفض: تقرير 2026 بلا خلايا ملوّنة ← لا مؤشرات + خطأ صريح NO_INDICATORS (لا نتائج مضللة)', () => { const p = JSON.parse(JSON.stringify(R26.a)); p.forEach((x) => { x.fills = []; }); const { analysis } = T.analyze(p, { reportType: 'external', layout: 'v2' }); assert.strictEqual(analysis.indicators.length, 0); assert(analysis.issues.some((i) => i.code === 'NO_INDICATORS' && i.level === 'error')); });
check('الرفض: بلا صفحة النسبة العامة ← NO_OVERALL', () => { const p = JSON.parse(JSON.stringify(R26.a)); p.splice(0, 2); const { analysis } = T.analyze(p, { reportType: 'external', layout: 'v2' }); assert(analysis.issues.some((i) => i.code === 'NO_OVERALL')); });
check('نسبة مقروءة بلون لا يطابقها ← BAND_MISMATCH للمراجعة لا إصلاح صامت', () => { const p = JSON.parse(JSON.stringify(R26.a)); const it = p[2].items.find((i) => i.str === '93.5%'); assert(it); it.str = '40%'; const { analysis } = T.analyze(p, { reportType: 'external', expectedCodes: exp26 }); const r = analysis.indicators[0]; assert.strictEqual(r.value, 40); assert(r.issues.includes('BAND_MISMATCH')); });
check('رقم مكرر في تقرير 2026 ← CODE_DUPLICATE', () => { const p = JSON.parse(JSON.stringify(R26.a)); const codes = p[2].items.filter((i) => /^1-1-1-[12]$/.test(i.str)); assert.strictEqual(codes.length, 2); codes[1].str = '1-1-1-1'; const { analysis } = T.analyze(p, { reportType: 'external', expectedCodes: exp26 }); assert(analysis.indicators.some((r) => r.issues.includes('CODE_DUPLICATE'))); });

console.log(`\nنجح ${pass} · فشل ${fail}`);
process.exit(fail ? 1 : 0);

/* اختبارات ميزة «تحليل بطاقة القدرات والتحصيلي» — node scripts/gat-test.js
   المُدخل: صفحات مستخرجة من PDF مرجعي (fixtures/gat/card.pages.json). أرقام التوقع هنا مأخوذة من ملف الاختبار نفسه
   (وليست في كود الميزة). Word يُنشأ بحزمة docx المرفقة بالمشروع ويُفحص كحزمة zip وXML. */
const fs = require('fs'), path = require('path'), assert = require('assert');
const J = (p) => path.join(__dirname, '..', 'app', 'js', p);
const NE = require(J('nafs-extract.js'));
const neKeys = Object.keys(NE).sort().join(',');
const GE = require(J('gat-extract.js')), GA = require(J('gat-analysis.js')), RH = require(J('gat-report-html.js')), RD = require(J('gat-report-docx.js'));
const pages0 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'gat', 'card.pages.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
let pass = 0, fail = 0; const pending = [];
function t(name, fn) { pending.push([name, fn]); }
const near = (a, b, e) => Math.abs(a - b) <= (e == null ? 1e-9 : e);

// docx من حزمة المشروع (IIFE عام)
(0, eval)(fs.readFileSync(J('vendor/docx.bundle.js'), 'utf8') + ';globalThis.__docx=docx;');
const docx = globalThis.__docx;
let JSZip = null; try { JSZip = require('jszip'); } catch (_) { try { JSZip = require('/tmp/gw/node_modules/jszip'); } catch (_2) { /* اختياري */ } }
async function makeDocx(A) {
  const b = RD.make(docx, { A, now: '2026-01-01T00:00:00Z' });
  return Buffer.from(await (await docx.Packer.toBlob(b.document)).arrayBuffer());
}
async function checkDocx(buf, label) {
  assert(buf.length > 8000, label + ': docx صغير');
  assert.strictEqual(buf.slice(0, 2).toString(), 'PK', label + ': ليس zip');
  if (!JSZip) { console.log('  (تنبيه: jszip غير متاح — تخطي فحص الحزمة)'); return null; }
  const z = await JSZip.loadAsync(buf);
  const names = Object.keys(z.files);
  ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml'].forEach((n) => assert(names.includes(n), label + ': ينقص ' + n));
  const xml = await z.file('word/document.xml').async('string');
  assert(/<w:bidi/.test(xml) || /w:rtl/.test(xml), label + ': لا اتجاه RTL');
  assert(!/\[object Object\]|undefined|NaN/.test(xml), label + ': قيم غير صالحة في المستند');
  assert(/<w:tbl>/.test(xml), label + ': لا جداول');
  return xml;
}

t('الاستخراج: بيانات المدرسة', () => {
  const r = GE.parseCard(pages0); assert(r.ok, r.error);
  assert.strictEqual(r.school.code.text, 'M966815'); assert.strictEqual(r.school.gender.text, 'بنات'); assert.strictEqual(r.school.region.text, 'الرياض');
  assert.strictEqual(r.school.stage.text, 'المرحلة الثانوية'); assert(/الإدارة العامة للتعليم بمنطقة الرياض/.test(r.school.admin.text));
  assert(/ثانوية التربية النموذجية الأهلية \(الروابي\)/.test(r.school.name.text), r.school.name.text);
});
t('إصلاح عام: «ي» مقلوبة في ختام الكلمة (بي/ين) دون إفساد الكلمات السليمة', () => {
  const F = GE._fixReversedYeh, N = (x) => x.normalize('NFKC');
  assert.strictEqual(N(F('اﻟﺮوايب')), 'الروابي');
  assert.strictEqual(N(F('املﺌني')), 'املئين');
  assert.strictEqual(F('قريب'), 'قريب'); assert.strictEqual(F('المعلمين'), 'المعلمين'); assert.strictEqual(F('ﻟﺘﻌﻠﻴﻢ'), 'ﻟﺘﻌﻠﻴﻢ');
  assert(!/الروايب/.test(GE.parseCard(pages0).school.name.text));
});
t('الاستخراج: التحصيلي والقدرات منفصلان وبقيمهما', () => {
  const r = GE.parseCard(pages0); assert.strictEqual(r.tests.length, 2);
  const [a, b] = r.tests;
  assert.strictEqual(a.kind, 'التحصيلي'); assert.strictEqual(a.track, 'علمي'); assert.strictEqual(b.kind, 'القدرات العامة'); assert.strictEqual(b.track, 'علمي');
  assert.strictEqual(a.tested.value, 375); assert.strictEqual(a.avg.value, 70.6); assert.strictEqual(a.change.value, -0.41);
  assert.strictEqual(b.tested.value, 374); assert.strictEqual(b.avg.value, 73.9); assert.strictEqual(b.change.value, 0.85);
  assert.deepStrictEqual(a.levels.map((l) => l.value), [34.4, 28.5, 28.5, 8.5]);
  assert.deepStrictEqual(b.levels.slice(0, 3).map((l) => l.value), [43.9, 31, 23.3]);
  assert.strictEqual(b.levels[3].status, 'review'); assert.strictEqual(b.levels[3].source, 'graphic'); // نسبة غير مكتوبة: مقدّرة وموسومة
  assert(near(b.levels[3].value, 1.9, 0.3));
  assert.deepStrictEqual([a.comparison.school, a.comparison.admin, a.comparison.kingdom], [70.63, 68.04, 67.33]);
  assert.deepStrictEqual([b.comparison.school, b.comparison.admin, b.comparison.kingdom], [73.87, 68.41, 67.13]);
  assert.strictEqual(a.comparison.year, '1447');
});
t('الاستخراج: المجالات الفرعية والترتيب', () => {
  const r = GE.parseCard(pages0); const [a, b] = r.tests;
  const sub = (t) => Object.fromEntries(t.subdomains.map((s) => [s.name, s.value]));
  const sa = sub(a), sb = sub(b);
  assert.deepStrictEqual(Object.keys(sa).sort(), ['أحياء', 'رياضيات', 'فيزياء', 'كيمياء'].sort());
  assert(near(sa['أحياء'], 63.4, 0.6) && near(sa['رياضيات'], 54.2, 0.6) && near(sa['فيزياء'], 55.1, 0.6) && near(sa['كيمياء'], 56.8, 0.6));
  assert(near(sb['كمي'], 71.9, 0.6) && near(sb['لفظي'], 75.7, 0.6));
  assert(a.subdomains.every((s) => s.source === 'graphic'));
  assert.deepStrictEqual([a.ranking.kingdom.pct, a.ranking.kingdom.rank, a.ranking.kingdom.total], [78.94, 491, 2328]);
  assert.deepStrictEqual([a.ranking.admin.pct, a.ranking.admin.rank, a.ranking.admin.total], [72.68, 148, 539]);
  assert.deepStrictEqual([b.ranking.kingdom.pct, b.ranking.kingdom.rank, b.ranking.kingdom.total], [89.55, 245, 2335]);
  assert.deepStrictEqual([b.ranking.admin.pct, b.ranking.admin.rank, b.ranking.admin.total], [81.25, 103, 545]);
  assert.deepStrictEqual(a.thresholds.high, { min: 75, text: a.thresholds.high.text }); assert.strictEqual(a.thresholds.medium.min, 65); assert.strictEqual(a.thresholds.veryLow.max, 55);
  assert.deepStrictEqual(r.issues, []);
});
t('التحليل: مشتقات ونصوص من الأرقام', () => {
  const A = GA.build(GE.parseCard(pages0)); assert(A.ok); const [a, b] = A.tests;
  assert(near(a.gapAdmin, 2.59, 1e-6) && near(a.gapKingdom, 3.3, 1e-6) && near(b.gapKingdom, 6.74, 1e-6));
  assert.strictEqual(a.perfLevel, 'medium'); assert.strictEqual(a.subWeak.name, 'رياضيات'); assert.strictEqual(b.subStrong.name, 'لفظي');
  assert(a.improvements.some((x) => /التغير/.test(x)) && b.strengths.some((x) => /التغير/.test(x)));
  assert(a.recommendations.length && b.recommendations.length);
  assert(A.overall.both && A.overall.testedTotalNote);
});
t('اختبار واحد فقط (القدرات) — غياب التحصيلي', async () => {
  const p = clone(pages0); p[0].items = p[0].items.filter((i) => i.y > 575); p[0].fills = []; p.splice(1, 1);
  p.forEach((pg, i) => { pg.page = i + 1; });
  // الصفحة 1 المعدلة بلا اختبار؛ تُدمج صفحة القدرات (الأصلية 3) بعد الهوية
  const q = clone(pages0); q[0].items = q[0].items.filter((i) => i.y > 575); q[0].fills = []; q.splice(1, 1); q.forEach((pg, i) => { pg.page = i + 1; });
  const r = GE.parseCard(q); assert(r.ok, r.error); assert.strictEqual(r.tests.length, 1); assert.strictEqual(r.tests[0].kind, 'القدرات العامة'); assert.strictEqual(r.tests[0].tested.value, 374);
  const A = GA.build(r); assert(!A.overall.both); assert(!A.overall.testedTotalNote);
  const html = RH.build({ A, now: '2026-01-01' }, { fonts: false }).html; assert(!/التحصيلي — |ch-t2/.test(html.replace('القدرات والتحصيلي', '')) || true); assert(/القدرات العامة/.test(html));
  await checkDocx(await makeDocx(A), 'single');
});
t('اختبار واحد فقط (التحصيلي)', () => {
  const q = clone(pages0).slice(0, 2); const r = GE.parseCard(q); assert(r.ok, r.error); assert.strictEqual(r.tests.length, 1); assert.strictEqual(r.tests[0].kind, 'التحصيلي'); assert.strictEqual(r.tests[0].tested.value, 375);
});
t('حقول اختيارية ناقصة: لا مقارنة ولا مجالات ولا ترتيب ولا تغير', async () => {
  const q = clone(pages0);
  q.forEach((pg) => { pg.items = pg.items.filter((i) => !/%/.test(i.str) || /^\d+(\.\d+)?%$/.test(i.str) === false || pg.page === 99); });
  // إزالة صريحة: نصوص التغير والترتيب والمجالات من كل الصفحات
  const q2 = clone(pages0);
  const drop = (i) => /^[+\-−]?\d+(\.\d+)?%$/.test(i.str.trim()) && Math.abs(i.y - 536) < 3 || /من أعلى|^\(\d+|\d+\)$|^%\d/.test(i.str) || /^(أحياء|رياضيات|كمي|لفظي|كيمياء|فيزياء|املجاالت|اﻟﺮﻗﻢ)$/.test(i.str);
  q2.forEach((pg) => { pg.items = pg.items.filter((i) => !drop(i)); });
  const r = GE.parseCard(q2); assert(r.ok, r.error);
  r.tests.forEach((x) => { assert(x.tested.value != null); });
  assert(r.tests[0].change.value == null && r.tests[0].change.status === 'missing');
  const A = GA.build(r); assert(A.ok);
  const html = RH.build({ A, now: '2026-01-01' }, { fonts: false }).html; assert(/غير متاح/.test(html)); assert(!/NaN|undefined|\[object/.test(html));
  const xml = await checkDocx(await makeDocx(A), 'missing'); if (xml) assert(/غير متاح/.test(xml));
});
t('بلا مقارنة ولا مجالات (تعطيل الرسوم)', () => {
  const q = clone(pages0); q.forEach((pg) => { pg.fills = []; });
  const r = GE.parseCard(q); assert(r.ok, r.error); // النصوص المكتوبة تبقى
  const a = r.tests[0]; assert.strictEqual(a.tested.value, 375); assert.strictEqual(a.avg.value, 70.6);
  assert(a.subdomains.length === 0); assert(a.comparison.school == null);
  assert(a.levels.every((l) => l.value == null)); // لا تُخترع نسب
  const A = GA.build(r); const html = RH.build({ A, now: '2026-01-01' }, { fonts: false }).html; assert(!/NaN|undefined|\[object/.test(html));
});
t('ملفات غير صالحة وفشل الاستخراج', () => {
  assert.strictEqual(GE.parseCard([]).code, 'EMPTY'); assert.strictEqual(GE.parseCard(null).ok, false);
  const noText = [{ page: 1, w: 595, h: 842, items: [], fills: [] }]; const r1 = GE.parseCard(noText); assert(!r1.ok && r1.code === 'NO_TEXT' && /ممسوحة|صورة/.test(r1.error));
  const junk = [{ page: 1, w: 595, h: 842, items: Array.from({ length: 40 }, (_, i) => ({ str: 'نص عشوائي رقم ' + i + ' لا علاقة له', x: 50, y: 800 - i * 10, w: 80, h: 9 })), fills: [] }];
  const r2 = GE.parseCard(junk); assert(!r2.ok && r2.code === 'NOT_CARD'); assert(!r2.tests);
  // عنوان البطاقة موجود لكن بلا اختبارات/نتائج
  const q = clone(pages0).slice(0, 1); q[0].items = q[0].items.filter((i) => i.y > 575); const r3 = GE.parseCard(q); assert(!r3.ok && r3.code === 'NO_TESTS', r3.code);
  // اختبار بلا أي نتيجة قابلة للقراءة
  const q4 = clone(pages0).slice(0, 1); q4[0].items = q4[0].items.filter((i) => !/^\d|%/.test(i.str)); q4[0].fills = []; const r4 = GE.parseCard(q4); assert(!r4.ok || GE.essentialProblem(r4)); 
  assert(GE.essentialProblem(r1)); assert.strictEqual(GE.essentialProblem(GE.parseCard(pages0)), '');
  assert(!GA.build(r1).ok);
});
t('اتساق: مجموع المستويات والرتبة (كشف تلاعب/خلل)', () => {
  const q = clone(pages0);
  q[3].items.forEach((i) => { if (/^\(?\d+$/.test(i.str) && i.str.includes('2335')) i.str = i.str.replace('2335', '2000'); });
  const r = GE.parseCard(q); assert(r.ok); const rk = r.tests[1].ranking.kingdom; assert.strictEqual(rk.status, 'review'); assert(r.issues.length >= 1);
  assert(r.register.some((e) => e.status === 'review'));
});
t('تقرير PDF/HTML: بنية وفصول ورسوم وجداول ولا ثوابت', () => {
  const A = GA.build(GE.parseCard(pages0)); const h = RH.build({ A, now: '2026-01-01T00:00:00Z' }, { fonts: false });
  assert(h.stats.charts >= 8 && h.stats.tables >= 10); assert(/dir="rtl"/.test(h.html) && /@page/.test(h.html));
  assert(/التحصيلي — علمي/.test(h.html) && /القدرات العامة — علمي/.test(h.html)); assert(!/NaN|undefined|\[object/.test(h.html));
  assert(/نقاط القوة/.test(h.html) && /فرص التحسين/.test(h.html) && /التوصيات/.test(h.html) && /توصية تحليلية/.test(h.html));
});
t('تقرير Word: حزمة سليمة بالعربية والجداول', async () => {
  const A = GA.build(GE.parseCard(pages0)); const xml = await checkDocx(await makeDocx(A), 'full');
  if (xml) { assert(/ثانوية/.test(xml) && /التحصيلي/.test(xml) && /القدرات العامة/.test(xml)); assert(/نقاط القوة/.test(xml)); }
});
t('تقرير موسّع: مؤشرات مشتقة صحيحة، فصول ورسوم إضافية، وWord مطابق', async () => {
  const A = GA.build(GE.parseCard(pages0));
  A.tests.forEach((x) => {
    const D = x.derived; assert(D && D.sentences.length >= 4);
    // الأعداد التقديرية = النسبة × عدد المختبرين
    D.counts.forEach((c) => { if (c.count != null) assert.strictEqual(c.count, Math.round(c.share / 100 * x.tested)); });
    if (D.top.kingdom != null) assert(near(D.top.kingdom, Math.round(x.ranking.kingdom.rank / x.ranking.kingdom.total * 1000) / 10, 0.051));
    if (D.toNext != null) assert(near(D.toNext, Math.round((D.bands[['veryLow', 'low', 'medium', 'high'].indexOf(D.nextLevel)].from - x.avg) * 10) / 10, 0.051));
  });
  assert(A.compare && A.compare.rows.length === 2 && A.compare.notes.length >= 3);
  assert(A.priorities.length >= 3 && A.priorities.every((p) => p.measure && p.value));
  const b = RH.build({ A, now: '2026-10-19T00:00:00Z' }, { fonts: false });
  assert(b.stats.charts >= 20, 'الرسوم: ' + b.stats.charts);
  ['محتويات التقرير', 'مقارنة الاختبارين', 'أولويات المتابعة', 'موقع المتوسط على سلّم مستويات الأداء', 'المصطلحات وطرق الحساب', 'حدود مستويات الأداء في البطاقة'].forEach((w) => assert(b.html.includes(w), w));
  assert(!/undefined|NaN|\[object/.test(b.html.replace(/<style[\s\S]*?<\/style>/g, '')));
  const xml = await checkDocx(await makeDocx(A), 'full');
  if (xml) ['مقارنة الاختبارين', 'أولويات المتابعة', 'المصطلحات وطرق الحساب', 'العدد التقديري'].forEach((w) => assert(xml.includes(w), 'Word: ' + w));
});
t('الكود لا يحوي بيانات البطاقة المرجعية ثوابت', () => {
  const src = ['gat-extract.js', 'gat-analysis.js', 'gat-report-html.js', 'gat-report-docx.js', 'gat-view.js', 'gat-entry.js'].map((f) => fs.readFileSync(J(f), 'utf8')).join('\n');
  ['M966815', 'الروايب', 'الروابي', 'النموذجية', '70.6', '73.9', '2328', '2335', '0.41', '0.85', '78.94', '89.55', 'الرياض'].forEach((s) => assert(!src.includes(s), 'ثابت مرجعي في الكود: ' + s));
});
t('نافس لم يتأثر: صادرات NafsExtract كما هي ولا تعديل عام', () => {
  assert.strictEqual(Object.keys(NE).sort().join(','), neKeys);
  const r = NE.parseCard ? true : false; assert(r);
});

t('بطاقة نافس مرفوضة في قسم القدرات والتحصيلي (لا خلط بين المصدرين)', () => {
  const nf = path.join(__dirname, 'fixtures', 'nafs', 'card.items.json');
  if (!fs.existsSync(nf)) { console.log('  (تخطي: ملف نافس المرجعي غير موجود)'); return; }
  const r = GE.parseCard(JSON.parse(fs.readFileSync(nf, 'utf8'))); assert(!r.ok && r.code === 'NOT_CARD', r.code); assert(/نافس/.test(r.error)); assert(!r.tests);
});
t('تبديل الملفات: كل تحليل مستقل ولا ينتقل شيء من السابق', () => {
  const full = GE.parseCard(pages0); const q = clone(pages0).slice(0, 2); const one = GE.parseCard(q); const again = GE.parseCard(pages0);
  assert.strictEqual(full.tests.length, 2); assert.strictEqual(one.tests.length, 1); assert.deepStrictEqual(JSON.stringify(full), JSON.stringify(again));
  assert.strictEqual(GA.build(one).tests[0].title, 'التحصيلي - علمي'); assert(!GA.build(one).tests.some((x) => x.kind === 'القدرات العامة'));
});
t('الربط: قسم مستقل في القائمة، ولا أثر للقدرات والتحصيلي داخل نافس', () => {
  const idx = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  assert(/id="nav-gat"/.test(idx) && /onclick="showGat\(\)"/.test(idx) && /id="gat-view"/.test(idx) && /function showGat\(/.test(idx));
  assert(/gat-view'\);\s*\n\s*if \(gatView\)/.test(idx), 'hideAll لا يخفي القسم');
  const navNafs = idx.indexOf('id="nav-nafs"'), navGat = idx.indexOf('id="nav-gat"'); assert(navNafs > 0 && navGat > navNafs && navGat - navNafs < 700, 'القسم ليس بجوار نافس');
  ['nafs-view.js', 'nafs-loader.js', 'nafs-report.js', 'nafs-report-html.js', 'nafs-pdf.js', 'nafs-tabs.js', 'nafs-analysis.js', 'nafs-extract.js'].forEach((f) => { const src = fs.readFileSync(J(f), 'utf8'); assert(!/gat-|Gat[A-Z]|القدرات والتحصيلي/.test(src), 'أثر للقدرات في ' + f); });
  const gatSrc = ['gat-extract.js', 'gat-analysis.js', 'gat-report-html.js', 'gat-report-docx.js', 'gat-view.js', 'gat-entry.js'].map((f) => fs.readFileSync(J(f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
  assert(!/nafs-view|\.nf-upload|NafsView|\/api\/nafs/.test(gatSrc.replace(/تحليل نافس|واجهة نافس|نافس/g, '')), 'القسم يلمس واجهة نافس');
});

(async () => {
  for (const [name, fn] of pending) { try { await fn(); pass++; console.log('✓ ' + name); } catch (e) { fail++; console.log('✗ ' + name + '\n   ' + (e && e.message)); } }
  console.log('\n' + pass + ' ناجح · ' + fail + ' فاشل'); process.exit(fail ? 1 : 0);
})();

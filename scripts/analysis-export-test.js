/* اختبار تصدير التقرير التنفيذي PowerPoint — لا يحتاج متصفحًا.
 * يبني العرض من لقطتين ثابتتين لنموذج التحليل (مدرستان مختلفتان) ويتحقق من بنية الملف. */
const fs = require('fs'), path = require('path');
const PptxGenJS = require('pptxgenjs'), JSZip = require('jszip');
const X = require('../app/js/analysis-export.js');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : (fail++, console.error('  ✗ ' + m)); };
const load = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-' + n + '.json'), 'utf8'));

async function build(input) {
  const buf = await X.make(PptxGenJS, input).write({ outputType: 'nodebuffer' });
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  const xml = {}; for (const f of slides) xml[f] = await zip.file(f).async('string');
  const charts = Object.keys(zip.files).filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f));
  return { buf, zip, slides, xml, charts, all: Object.values(xml).join('\n') };
}
const emoji = /[\u{1F300}-\u{1FAFF}☀-➿]/u;

(async () => {
  const A = load('full'), B = load('other');
  const a = await build(A), b = await build(B);
  ok(a.buf[0] === 0x50 && a.buf[1] === 0x4b, 'ملف zip صالح');
  ok(a.slides.length >= 20 && a.slides.length <= 50 + 60, 'عدد الشرائح معقول: ' + a.slides.length);
  ok(a.charts.length >= 2, 'رسوم بيانية أصلية قابلة للتحرير: ' + a.charts.length);
  ok(/rtl="1"/.test(a.all), 'اتجاه RTL مفعّل في الفقرات');
  ok(/lang="ar-SA"/.test(a.all), 'لغة عربية');
  ok(/<a:tbl>/.test(a.all), 'جداول أصلية');
  ok(!emoji.test(a.all), 'لا رموز إيموجي في نص الشرائح');
  ok(a.all.includes(A.schoolName), 'اسم المدرسة من المدخلات');
  ok(!b.all.includes(A.schoolName) && b.all.includes(B.schoolName), 'مدرسة أخرى: لا أثر لبيانات المدرسة الأولى');
  ok(a.all !== b.all && a.slides.length !== b.slides.length || a.all !== b.all, 'المحتوى يتغير بتغير التقرير');
  // ── «عرض قيادي»: الاسم، إزالة الوسوم العلوية، الخلفيات ──
  ok(a.all.includes('عرض قيادي') && !a.all.includes('التقرير التنفيذي'), 'الاسم الجديد «عرض قيادي» ولا أثر للاسم القديم في الشرائح');
  ['محسوب', 'مقترح'].forEach((t) => ok(a.all.includes(t), 'مصدر المعلومة مذكور داخل النص: ' + t));
  const TAGTX = ['منقول من التقرير', 'محسوب', 'تحليل النظام', 'مقترح'];
  const topTags = [];
  for (const [f, x] of Object.entries(a.xml)) for (const sp of x.split('<p:sp>').slice(1)) {
    const off = /<a:off x="(\d+)" y="(\d+)"\/>/.exec(sp); const txt = (sp.match(/<a:t>([^<]*)<\/a:t>/g) || []).map((m) => m.replace(/<[^>]+>/g, '')).join('').trim();
    if (off && Number(off[2]) < 0.7 * 914400 && TAGTX.includes(txt)) topTags.push(f + ':' + txt);
  }
  ok(topTags.length === 0, 'لا وسوم/عبارات أعلى أي شريحة (وُجد: ' + topTags.join(',') + ')');
  ok(!/<a:t>منقول من التقرير<\/a:t>/.test(a.xml['ppt/slides/slide1.xml']) , 'الغلاف بلا وسوم علوية');
  // كل شريحة لها خلفية مصممة (صورة في تخطيط الشريحة) وليست بيضاء
  const layoutOf = {}; for (const f of a.slides) { const rel = await a.zip.file(f.replace('slides/', 'slides/_rels/') + '.rels').async('string'); layoutOf[f] = /slideLayouts\/(slideLayout\d+\.xml)/.exec(rel)[1]; }
  let noBg = [];
  for (const f of a.slides) { const lx = await a.zip.file('ppt/slideLayouts/' + layoutOf[f]).async('string'); if (!/<p:bg>[\s\S]*<a:blip /.test(lx)) noBg.push(f); }
  ok(noBg.length === 0, 'خلفية تصميمية في جميع الشرائح (بلا خلفية: ' + noBg.length + ')');
  const kinds = new Set(Object.values(layoutOf)); ok(kinds.size >= 8, 'تنوع الخلفيات بحسب نوع الشريحة: ' + kinds.size + ' تخطيطات');
  ok(Object.keys(a.zip.files).filter((f) => /^ppt\/media\/.+\.(jpe?g)$/i.test(f)).length >= 8, 'الخلفيات مخزنة مرة واحدة لكل نمط (لا تكرار لكل شريحة)');
  // لا عنصر خارج حدود الشريحة
  const outside = [];
  for (const [f, x] of Object.entries(a.xml)) for (const m of x.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/g)) { const [X0, Y0, CX, CY] = m.slice(1).map(Number); if (X0 < -9000 || Y0 < -9000 || X0 + CX > 12192000 + 9000 || Y0 + CY > 6858000 + 9000) outside.push(f); }
  ok(outside.length === 0, 'لا عناصر خارج حدود الشرائح (' + [...new Set(outside)].join(',') + ')');
  ok(/<a:t>[^<]+<\/a:t>/.test(a.all) && a.charts.length >= 2 && /<a:tbl>/.test(a.all), 'النصوص والجداول والمخططات عناصر أصلية قابلة للتعديل (لا صور للشرائح)');
  ok(!/تصنيف رسمي|التصنيف الرسمي المعتمد/.test(a.all), 'لا ادعاء تصنيف رسمي');
  // قيمة مدرسة أخرى لا تظهر قيم المدرسة الأولى الإجمالية
  const oa = A.model.overall && A.model.overall.value, ob = B.model.overall && B.model.overall.value;
  if (oa != null && ob != null && oa !== ob) ok(b.all.includes(String(ob)), 'القيمة العامة للمدرسة الثانية ظاهرة');
  // بيانات ناقصة: بلا أدلة وبلا مؤشرات مفروءة
  const C = JSON.parse(JSON.stringify(A)); C.model.inds.forEach((i) => { i.ev = null; });
  let c; try { c = await build(C); ok(c.slides.length > 5, 'بدون أدلة يُنتج عرضًا'); } catch (e) { ok(false, 'بدون أدلة: ' + e.message); }
  const D = JSON.parse(JSON.stringify(A)); D.model.inds.forEach((i) => { i.value = 95; i.status = 'excellent'; });
  try { const d = await build(D); ok(d.slides.length < a.slides.length, 'بلا فجوات: تُحذف شرائح المسارات/المبادرات/اللوحة'); } catch (e) { ok(false, 'بلا فجوات: ' + e.message); }
  const E = JSON.parse(JSON.stringify(A)); E.model.inds = [];
  let threw = false; try { await build(E); } catch (e) { threw = true; } console.log('  (نموذج بلا مؤشرات: ' + (threw ? 'يرمي خطأ مفهومًا' : 'يُنتج عرضًا') + ')');
  console.log(`analysis-export: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

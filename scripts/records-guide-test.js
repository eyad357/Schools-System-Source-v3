'use strict';

/**
 * يتحقق من بيانات «دليل السجلات» مقابل ملف المصدر المحلي «ربط المؤشرات بالسجلات.pdf» بطرق مستقلة عن أداة الاستخراج:
 *  - عدّ الوثائق والسجلات والنقاط المرسومة مباشرةً من الملف.
 *  - مقارنة كل كلمة (مجموعة حروفها) بين الملف (pdftotext) والبيانات في الاتجاهين: لا كلمة ناقصة ولا مضافة.
 *  - أرقام المؤشرات كلها موجودة في مؤشرات البرنامج، والبداية «خطة المدرسة التشغيلية».
 * يحتاج python3 مع pymupdf وpdftotext (أدوات اختبار فقط). يُتخطّى برسالة واضحة إن لم تتوفر (ولا يُعدّ نجاحًا).
 */
const fs = require('fs'), path = require('path'), assert = require('assert');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(__dirname, 'tools', 'source', 'ربط المؤشرات بالسجلات.pdf');
const DATA = path.join(ROOT, 'server', 'data', 'records-guide', 'records-guide.json');
const have = (c, a) => { try { return spawnSync(c, a, { encoding: 'utf8' }).status === 0; } catch { return false; } };
if (!fs.existsSync(SRC) || !have('python3', ['-c', 'import pymupdf']) || !have('pdftotext', ['-v'])) { console.log('SKIPPED: أدوات التحقق (pymupdf/pdftotext) أو ملف المصدر غير متوفرة.'); process.exit(0); }

let pass = 0, failN = 0;
const check = (n, fn) => { try { fn(); pass++; console.log('  ✔', n); } catch (e) { failN++; console.log('  ✘', n, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } };
const D = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const ATTRIBUTION = ['إدارة التعليم بمحافظة الأحساء — إدارة أداء التعليم — الفريق التنفيذي للممارسات الإشرافية', 'فكرة وإعداد وتصميم وتطوير الأداة: أ. فاطمة بنت محمد الحسين', 'المصادر: أداة تحليل الوثائق (هيئة تقويم التعليم والتدريب، سبتمبر 2023م) · الدليل الإجرائي للتقويم المدرسي الذاتي — الإصدار الثالث (1448هـ / 2026م)'];
const recs = D.groups.flatMap((g) => g.documents.flatMap((d) => d.records));

const PY = `
import sys, json, pymupdf
d = pymupdf.open(sys.argv[1]); start_page = int(sys.argv[2]); start_y = float(sys.argv[3])
docs = recs = dots = 0
for pno, p in enumerate(d, 1):
    if pno < start_page: continue
    for b in p.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                if not s['font'].startswith('Type3'): continue
                if pno == start_page and s['bbox'][1] < start_y - 2: continue
                col = '%06x' % s['color']; sz = round(s['size'], 1)
                if sz == 9.8 and col not in ('ababab', '666666'): docs += 1
                if sz == 9.0 and col == '333333': recs += 1
    for dr in p.get_drawings():
        r = dr['rect']
        if r.width < 5 and r.height < 5 and dr.get('fill') and r.x0 > 560:
            if pno == start_page and r.y1 < start_y: continue
            dots += 1
print(json.dumps({'docs': docs, 'recs': recs, 'dots': dots}))
`;
const r = spawnSync('python3', ['-I', '-c', PY, SRC, String(D.meta.startPage), '230'], { encoding: 'utf8' });
const C = JSON.parse(r.stdout || '{}');

check('start = first document «خطة المدرسة التشغيلية»; nothing before it is stored', () => {
  assert.strictEqual(D.groups[0].documents[0].title, 'خطة المدرسة التشغيلية');
  assert.strictEqual(D.groups[0].documents[0].records[0].name, 'سجل الخطة التشغيلية');
  assert.strictEqual(D.groups[0].title, null, 'the group heading above the start is not part of the content');
  const all = JSON.stringify(D);
  for (const pre of ['منهجية بناء هذا المرجع', 'المصدر الأول', 'المصدر الثاني', 'استخراج السجلات وشواهدها']) assert.ok(!all.includes(pre), pre);
});
check('attribution lines (department / tool author / sources) are removed from the guide data: no footer, no text leftover', () => {
  assert.ok(!D.footer || D.footer.length === 0, 'footer must be empty');
  const all = JSON.stringify(D);
  for (const bad of ['الأحساء', 'فاطمة', 'الحسين', 'الفريق التنفيذي للممارسات الإشرافية', 'أداة تحليل الوثائق', 'الدليل الإجرائي للتقويم المدرسي الذاتي', 'الإصدار الثالث']) assert.ok(!all.includes(bad), bad);
});
check('documents / records / bullets counted independently from the source PDF equal the stored data', () => {
  assert.strictEqual(C.docs, D.meta.documents); assert.strictEqual(C.docs, 19);
  assert.strictEqual(C.recs, recs.length); assert.strictEqual(C.recs, 77);
  assert.strictEqual(C.dots, recs.reduce((n, x) => n + x.bullets.length, 0)); assert.strictEqual(C.dots, 480);
  assert.strictEqual(new Set(recs.map((x) => x.name)).size, 46, 'the source states 46 unique records');
});
check('every record has bullets and valid indicator codes that exist in the app, sorted, no duplicates', () => {
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'evidence-manifest.json'), 'utf8'));
  for (const x of recs) {
    assert.ok(x.bullets.length && x.codes.length, x.name);
    assert.deepStrictEqual(x.codes, [...new Set(x.codes)].sort(), x.name);
    for (const c of x.codes) assert.ok(man[c], 'unknown indicator code ' + c + ' in ' + x.name);
  }
});
check('multi-page records are whole: records that cross a source page boundary have all their bullets in ONE unit (no record name appears split)', () => {
  // اسم السجل داخل المستند الواحد لا يتكرر (لو انقسم لظهر مرتين)
  for (const g of D.groups) for (const d of g.documents) { const n = d.records.map((x) => x.name); assert.strictEqual(new Set(n).size, n.length, d.title); }
});
function words(txt) { return (txt.normalize('NFKC').replace(/[‪-‮‎‏⁦-⁩]/g, '').match(/[؀-ۿA-Za-z0-9%\-]+/g) || []); }
const key = (w) => w.replace(/[\u064B-\u0652\u060C\u061B\u061F%\-]/g, '').split('').sort().join('');
check('word-level completeness vs the source text (both directions): no source word is missing and no garbled/invented word exists', () => {
  const ptxt = [];
  for (let pg = D.meta.startPage; pg <= D.meta.sourcePages; pg++) {
    const y = pg === D.meta.startPage ? 232 : 27; const h = 565 - y;
    const t = spawnSync('pdftotext', ['-f', String(pg), '-l', String(pg), '-raw', '-x', '0', '-y', String(y), '-W', '842', '-H', String(h), SRC, '-'], { encoding: 'utf8' }).stdout;
    ptxt.push(t);
  }
  const src = new Set(words(ptxt.join('\n')).map(key));
  // سطور النسبة/المصادر في آخر الملف أُزيلت عمدًا من الدليل؛ تُستثنى كلماتها من مقارنة «لا كلمة ناقصة»
  const dropped = new Set(words(ATTRIBUTION.join('\n')).map(key));
  const mine = [];
  for (const g of D.groups) { if (g.title) mine.push(g.title); for (const d of g.documents) { mine.push(d.title); for (const x of d.records) { mine.push(x.name, ...x.bullets); } } }
  const mw = new Set(words(mine.join('\n')).map(key));
  const extra = [...mw].filter((k) => k && !src.has(k) && /[\u0600-\u06FF]/.test(k)); // الأرقام المجرّدة (نسب مئوية) تختلف تجزئتها بين الأداتين ويتحقق منها بصريًا
  // أرقام المؤشرات تُخزَّن منفصلة (codes) وتظهر في النص المصدر كرموز
  const codesTxt = new Set(words(recs.flatMap((x) => x.codes).join(' ')).map(key));
  const missing = [...src].filter((k) => k && !mw.has(k) && !codesTxt.has(k) && !dropped.has(k));
  assert.deepStrictEqual(extra, [], 'words in data not in source: ' + extra.join(','));
  // الكلمات المرمّزة (أرقام مؤشرات مقطوعة عند الشرطة) قد تظهر أجزاء: نتجاهل ما كله أرقام وشرطات
  const realMissing = missing.filter((k) => /[؀-ۿ]/.test(k));
  assert.deepStrictEqual(realMissing, [], 'source words missing from data: ' + realMissing.join(','));
});
console.log(`\nrecords-guide: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);

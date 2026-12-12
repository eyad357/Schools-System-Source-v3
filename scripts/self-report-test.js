'use strict';

/**
 * اختبار «التقرير التحليلي للتقويم الذاتي» (DOCX): يبني المستند من النموذج الحقيقي (fixtures) بالمكتبة
 * المضمَّنة نفسها (app/js/vendor/docx.bundle.js) ثم يفتح ملف DOCX الناتج ويفحص محتواه وبنيته.
 *   node scripts/self-report-test.js     (يحتاج jszip: موجود ضمن node_modules؛ و python-docx اختياري للفحص الإضافي)
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { spawnSync } = require('child_process');
const JSZip = require('jszip');

const ROOT = path.join(__dirname, '..');
const ctx = { console, TextEncoder, TextDecoder, setTimeout, clearTimeout, URL, Buffer, atob, btoa }; ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/vendor/docx.bundle.js'), 'utf8') + ';this.docx=docx;', ctx);
const docx = ctx.docx;
const SER = require('../app/js/report-docx.js');
const AX = require('../app/js/analysis-export.js');
const FX = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures', n + '.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

async function build(over = {}) {
  const fx = over.fx || FX('model-full');
  const input = Object.assign({ model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-10T10:00:00Z' }, over.input || {});
  const out = SER.make(docx, input);
  const buf = await docx.Packer.toBuffer(out.document);
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  const text = (x) => [...x.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('\u0001').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  return { buf, zip, xml, text: text(xml), summary: out.summary, textOf: text };
}

(async () => {
  let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const fx = FX('model-full'); const M = fx.model; const D = AX._derive(M);
  const base = await build();
  console.log('self-evaluation report (DOCX)');

  await check('a valid DOCX package is produced (zip, content types, document, styles, header/footer)', async () => {
    assert.strictEqual(base.buf[0], 0x50); assert.strictEqual(base.buf[1], 0x4b);
    for (const f of ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/settings.xml', 'word/numbering.xml']) assert(base.zip.file(f), f);
    assert(Object.keys(base.zip.files).some((f) => /^word\/header\d+\.xml$/.test(f)) && Object.keys(base.zip.files).some((f) => /^word\/footer\d+\.xml$/.test(f)));
    assert(base.buf.length > 20000);
  });
  await check('Python python-docx opens it (independent parser) and finds headings + tables', () => {
    const f = path.join(require('os').tmpdir(), 'sr-' + Date.now() + '.docx'); fs.writeFileSync(f, base.buf);
    const r = spawnSync('python3', ['-I', '-c', "import sys\ntry:\n import docx\nexcept ImportError:\n print('NOLIB'); sys.exit(0)\nd=docx.Document(sys.argv[1])\nh=[p.text for p in d.paragraphs if p.style is not None and p.style.name.startswith('Heading 1')]\nprint(len(h), len(d.tables), len(d.sections))\nprint('|'.join(h))", f], { encoding: 'utf8' });
    if (/NOLIB/.test(r.stdout)) { console.log('    (python-docx غير متوفر — تخطّي الفحص الإضافي)'); return; }
    assert.strictEqual(r.status, 0, r.stderr); const [n, t, s] = r.stdout.split('\n')[0].split(' ').map(Number); assert(n >= 12 && t >= 20 && s >= 5, r.stdout);
    assert(r.stdout.includes('الملخص التنفيذي') && r.stdout.includes('خطة التحسين الشاملة'));
  });
  await check('RTL: bidirectional paragraphs, RTL runs, right-to-left tables, Arabic complex-script font and size', () => {
    assert((base.xml.match(/<w:bidi\/>|<w:bidi w:val="true"\/>/g) || []).length > 200); assert((base.xml.match(/<w:rtl\/>|<w:rtl w:val="true"\/>/g) || []).length > 200);
    assert(/<w:bidiVisual\/>|<w:bidiVisual w:val="true"\/>/.test(base.xml)); assert(/w:cs="Arial"/.test(base.xml) && /<w:szCs /.test(base.xml));
    assert(/w:lang [^>]*w:bidi="ar-SA"/.test(base.xml));
  });
  await check('cover + table of contents field + header/footer with PAGE / NUMPAGES fields; fields refresh on open', async () => {
    assert(base.text.includes('التقرير التحليلي للتقويم الذاتي') && !base.text.includes('تقرير التقويم المدرسي الذاتي') && base.text.includes('التحليل وخطة التحسين')); assert(/TOC \\/.test(base.xml));
    const names = Object.keys(base.zip.files); let hdr = '', ftr = '';
    for (const f of names) { if (/^word\/header\d+\.xml$/.test(f)) hdr += await base.zip.file(f).async('string'); if (/^word\/footer\d+\.xml$/.test(f)) ftr += await base.zip.file(f).async('string'); }
    assert(/PAGE/.test(ftr) && /NUMPAGES/.test(ftr)); assert(base.textOf(hdr).includes('ابتدائية الرواد الأهلية'));
    assert(!/updateFields/.test(await base.zip.file('word/settings.xml').async('string')), 'updateFields يسبب رسالة Word');
  });
  await check('school name and every indicator (code + value + level) come from the analysis; nothing invented', () => {
    assert(base.text.includes(fx.schoolName));
    for (const i of M.inds.filter((x) => x.code)) { assert(base.text.includes(i.code), i.code); }
    for (const i of M.inds.filter((x) => x.code && x.value != null)) { assert(base.text.includes(String(Math.round(i.value * 100) / 100) + '%'), i.code + ' ' + i.value); }
    assert(!/undefined|NaN|\[object|null%|\bnull\b/.test(base.text));
    for (const d of M.doms) assert(base.text.includes(d.name), d.name);
    for (const s of M.stds) assert(base.text.includes(s.name), s.name);
  });
  await check('headline numbers match the same derivation the leadership deck uses (no parallel data source)', () => {
    const t = base.text;
    assert(t.includes(`${D.gaps.length} مؤشرًا دون حد التميز`) || t.includes(`${D.gaps.length}\u0001`), 'gaps ' + D.gaps.length);
    assert(t.includes(`حُلِّل ${D.total} مؤشرًا`)); assert(t.includes(`منها ${D.counts.excellent} بمستوى التميز`));
    assert.deepStrictEqual(base.summary.priority, SER.selectPriority(D).map((i) => i.code));
  });
  await check('every section of the brief is present (headings 2…16 + appendix), numbered in order', () => {
    for (const h of ['البيانات الأساسية', 'الملخص التنفيذي', 'الملخص العام لنتائج التقويم', 'تحليل المجالات', 'تحليل المعايير والمؤشرات', 'القراءة التحليلية الشاملة', 'أولويات التحسين', 'مصفوفة الأولويات', 'خطة التحسين الشاملة', 'بطاقات المبادرات', 'الجدول الزمني', 'جدول متابعة البرامج', 'لوحة متابعة التحسين', 'التوصيات التنفيذية', 'الخاتمة', 'منهجية الوثيقة']) assert(base.text.includes(h), h);
    for (let n = 2; n <= 16; n++) assert(new RegExp('\\u0001' + n + '\\. ').test('\u0001' + base.text), 'heading ' + n);
  });
  await check('landscape sections exist for the wide tables; portrait for the rest', () => {
    assert((base.xml.match(/w:orient="landscape"/g) || []).length >= 2); const w = [...base.xml.matchAll(/<w:pgSz [^>]*>/g)].map((m) => m[0]);
    assert(w.some((x) => /w:w="16838"/.test(x)) && w.some((x) => /w:w="11906"/.test(x)));
  });
  await check('unavailable / not-provided data is stated, never filled: owners, dates, completion %, status', () => {
    const t = base.text; assert(t.includes('غير متاح')); assert(t.includes('لا توجد بيانات تنفيذ')); for (const old of ['يُحدد من قبل المدرسة', 'نسبة الإنجاز / ملاحظات المتابعة', 'خطة مقترحة — لم يبدأ التنفيذ']) assert(!t.includes(old), old);
    assert(!/\d+%\s*(إنجاز|منجز)/.test(t)); assert(!/(حالة|الحالة)[^\u0001]{0,30}متعثر/.test(t)); assert(t.includes('غير متاح'));
    assert(!/\b20\d\d-\d\d-\d\d\b/.test(t.replace(/2026-10-10/g, ''))); // لا تواريخ تنفيذ مخترعة
  });
  await check('source tags separate reported / computed / analysis / suggested / unavailable', () => {
    for (const k of ['[من التقرير]', '[محسوب]', '[تحليل]', '[مقترح]', '[غير متاح]']) assert(base.text.includes(k), k);
  });
  await check('every applicable indicator has its own plan page with all template fields; priority list still covers the lowest indicators', () => {
    assert(!base.text.includes('خطط المؤشرات التفصيلية') && base.text.includes('التحليل التفصيلي للنتائج والمقارنات'), 'section 12 replaced');
    for (const code of base.summary.planCodes) assert(base.text.includes(code + ' — '), 'comprehensive table ' + code);
    for (const f of ['مقارنة المجالات', 'حصة الفجوة', 'من النتائج إلى الأولويات والتوصيات']) assert(base.text.includes(f), f);
    assert(base.text.includes('هي كل المؤشرات المنطبقة'));
    const low = D.gaps.filter((i) => i.value < 75).map((i) => i.code); for (const c of low) assert(base.summary.priority.includes(c), c);
  });
  await check('expanded study: domains, standards, indicators and the follow-up plan sections exist; text is data-driven (differs between low and high results); no per-indicator plan pages; no invented completion data', async () => {
    const heads = ['دراسة المجالات', 'دراسة المعايير', 'دراسة المؤشرات وترتيب أولويات التدخل', 'خطة المتابعة والتقييم المتكاملة'];
    for (const h of heads) assert(new RegExp('\\u0001\\d+\\. ' + h).test('\u0001' + base.text), h);
    assert(!base.text.includes('قياس نتائج المبادرات والبرامج'));
    const hi = clone(fx); hi.model.inds.forEach((i) => { if (i.value != null) { i.value = 95; i.status = 'excellent'; } }); hi.model.doms.forEach((d) => { d.value = 95; d.status = 'excellent'; }); hi.model.stds.forEach((s) => { s.value = 95; s.status = 'excellent'; });
    const lo = clone(fx); lo.model.inds.forEach((i) => { if (i.value != null) { i.value = 30; i.status = 'prep'; } }); lo.model.doms.forEach((d) => { d.value = 30; d.status = 'prep'; }); lo.model.stds.forEach((s) => { s.value = 30; s.status = 'prep'; });
    const th = await build({ fx: hi }), tl = await build({ fx: lo });
    for (const t of [th, tl]) for (const h of heads) assert(new RegExp('\\u0001\\d+\\. ' + h).test('\u0001' + t.text), 'scenario ' + h);
    assert(th.text.includes('استدامة التميز') && !th.text.includes('أولوية: تدخل') ); assert(tl.text.includes('متابعة أسبوعية') && tl.text.includes('(افتراضي)') && tl.text.includes('40%'));
    assert(th.text !== tl.text);
  });
  await check('school target from the targets system is used when present; otherwise «يُحدد من قبل المدرسة»', async () => {
    const code = base.summary.priority[0];
    assert(!base.text.includes('وفق مستهدف المدرسة في البرنامج'));
    const t = await build({ input: { plansOnly: true, targets: { family: 'gen', targets: { ['indicator:' + code]: { value: 88.5 }, 'domain:3': { value: 80 } } } } });
    const tg = /المستهدف(?:\u0001[^\u0001]*){0,2}\u000188\.5%/; assert(tg.test(t.text)); assert(!tg.test(base.text)); assert(t.text.includes('80%'));
  });
  await check('guide evidences (confirmed-by-code only) are listed for plan indicators; others get generic suggested evidence', async () => {
    const code = base.summary.priority[0];
    const t = await build({ input: { plansOnly: true, guide: { [code]: { code, documents: ['وثيقة س'], records: ['سجل ص'], evidences: ['شاهد مرجعي اختباري 1', 'شاهد مرجعي اختباري 2'] } } } });
    assert(t.text.includes('شاهد مرجعي اختباري 1') && t.text.includes('وثيقة س') && t.text.includes('سجل ص'));
    assert(!base.text.includes('شاهد مرجعي اختباري'));
  });
  await check('images (school card / report excerpts / logos) are embedded only when provided', async () => {
    assert(!/<w:drawing>/.test(base.xml));
    const jpeg = { data: Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64'), w: 1, h: 1, type: 'jpg' };
    const t = await build({ input: { plansOnly: true, images: { schoolCard: jpeg, cycle: jpeg, recs: { [base.summary.priority[0]]: jpeg }, logoRight: jpeg } } });
    assert((t.xml.match(/<w:drawing>/g) || []).length >= 4); assert(Object.keys(t.zip.files).some((f) => /^word\/media\//.test(f)));
  });
  await check('unmatched / absent indicators are reported openly; review-needed values are flagged, not guessed', async () => {
    const f = clone(fx); const target = f.model.inds.find((i) => i.code && i.matched); target.value = null; target.status = null; target.review = true;
    const t = await build({ fx: f });
    assert(t.text.includes('القيمة غير مقروءة') || t.text.includes('غير متاح')); assert(!new RegExp(target.code + '[^\\u0001]{0,200}\\u0001?0%').test(t.text));
    assert(t.text.includes('مؤشرات في البرنامج غير واردة في نتائج التقرير') === (f.model.absent.length > 0));
  });
  await check('missing school info: no invented name/stage/ministry number; says «غير متاح»', async () => {
    const t = await build({ input: { school: {}, schoolName: '' } });
    assert(t.text.includes('اسم المدرسة غير متوفر')); assert(!t.text.includes('ابتدائية الرواد الأهلية')); assert(!t.text.includes('ابتدائي\u0001'));
    assert((t.text.match(/غير متاح/g) || []).length >= (base.text.match(/غير متاح/g) || []).length);
  });
  await check('no gaps (all indicators ≥ 90): gap-driven sections are not generated as empty templates, but every indicator still gets its (sustain) plan', async () => {
    const f = clone(fx); f.model.inds.forEach((i) => { if (i.value != null) { i.value = 95; i.status = 'excellent'; } }); f.model.doms.forEach((d) => { d.value = 95; d.status = 'excellent'; }); f.model.stds.forEach((s) => { s.value = 95; s.status = 'excellent'; });
    const t = await build({ fx: f });
    assert(t.text.includes('لا توجد مؤشرات دون حد التميز'));
    for (const h of ['مصفوفة الأولويات', 'بطاقات المبادرات', 'الجدول الزمني', 'جدول متابعة البرامج', 'لوحة متابعة التحسين', 'التوصيات التنفيذية']) assert(!new RegExp('\\u0001\\d+\\. ' + h).test('\u0001' + t.text), 'unexpected section: ' + h);
    assert(new RegExp('\\u0001\\d+\\. خطة التحسين الشاملة').test('\u0001' + t.text), 'plans exist even with no gaps');
    for (const code of t.summary.planCodes) assert(t.text.includes(code + ' — '), code);
    assert(t.text.includes('التحليل التفصيلي للنتائج والمقارنات'));
    assert(t.text.includes('الخاتمة') && t.text.includes('الملخص التنفيذي'));
    assert.strictEqual(t.summary.priority.length, 0);
  });
  await check('does not depend on one school: another fixture (different family/data) builds with its own names and numbers', async () => {
    const o = FX('model-other'); const t = await build({ fx: o });
    for (const i of o.model.inds.filter((x) => x.code)) assert(t.text.includes(i.code), i.code);
    if (o.schoolName && o.schoolName !== fx.schoolName) assert(!t.text.includes(fx.schoolName));
  });
  await check('type-change warning is written when the report was analysed for another school type', async () => {
    const f = clone(fx); f.resp.schoolTypeAtAnalysis = 'se'; f.resp.currentSchoolType = 'gov';
    const t = await build({ fx: f }); assert(t.text.includes('حُلِّل التقرير حين كان نوع المدرسة «تربية خاصة»'));
  });
  await check('the module has no school-specific constants (names, numbers) — source scan', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app/js/report-docx.js'), 'utf8');
    assert(!/الرواد|الروابي|S-11011|الأحساء|فاطمة/.test(src));
  });

  console.log(`\nself-report: ${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

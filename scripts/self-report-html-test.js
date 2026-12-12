'use strict';

/**
 * يتحقق أن مُخرِج PDF (HTML) يدعم كل ما يستخدمه محتوى التقرير، وأنه يُبنى من المحتوى نفسه الذي يُبنى منه Word:
 * نفس العناوين بنفس الترتيب ونفس الأرقام، في حالة وجود فجوات وحالة عدم وجودها.   node scripts/self-report-html-test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const JSZip = require('jszip');
const ROOT = path.join(__dirname, '..');
const ctx = { console, TextEncoder, TextDecoder, setTimeout, clearTimeout, URL, Buffer, atob, btoa }; ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/vendor/docx.bundle.js'), 'utf8') + ';this.docx=docx;', ctx);
const SER = require('../app/js/report-docx.js');
const HTML = require('../app/js/report-html.js');
const FX = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures', n + '.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const mk = (fx, extra) => Object.assign({ model: fx.model, resp: fx.resp, school: fx.school, schoolName: fx.schoolName, images: {}, guide: {}, targets: null, now: '2026-10-10T10:00:00Z' }, extra || {});
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
const nums = (t) => (t.match(/\d+(?:\.\d+)?/g) || []);
const cnt = (a) => a.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {});

(async () => {
  let pass = 0, bad = 0;
  async function check(n, f) { try { await f(); pass++; console.log('  ✔', n); } catch (e) { bad++; console.log('  ✘', n, '→', (e.message || '').split('\n')[0]); } }
  console.log('self-evaluation report (HTML/PDF output)');
  async function both(input) {
    const d = SER.make(ctx.docx, input);
    const zip = await JSZip.loadAsync(await ctx.docx.Packer.toBuffer(d.document));
    const xml = await zip.file('word/document.xml').async('string');
    const paras = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((m) => m[0]);
    const txt = (x) => decode([...x.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(' '));
    const heads = paras.filter((p) => /<w:pStyle w:val="Heading[12]"/.test(p)).map((p) => txt(p).trim());
    const h = HTML.build(input);
    return { heads, text: txt(xml), h, htmlText: decode(h.html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/&#8203;/g, '')) };
  }
  const full = await both(mk(FX('model-full')));
  await check('every docx option used by the content is supported by the HTML renderer (nothing silently dropped)', () => assert.deepStrictEqual(full.h.unknown, []));
  await check('same headings (levels 1–2), same order, in Word and in the PDF source', () => { assert.deepStrictEqual(full.h.tocEntries.map((x) => x.text), full.heads); assert(full.heads.length >= 15); });
  await check('same numbers: every numeric token of the Word text appears the same number of times in the HTML (HTML adds only the TOC page numbers)', () => {
    const a = cnt(nums(full.text)), b = cnt(nums(full.htmlText));
    for (const k of Object.keys(a)) assert(b[k] >= a[k], 'missing ' + k);
    const tocExtra = full.h.tocEntries.length; const surplus = Object.keys(b).reduce((s, k) => s + b[k] - (a[k] || 0), 0); assert(surplus <= tocExtra + 2, `surplus ${surplus}`);
  });
  await check('RTL document, A4 portrait + landscape named pages, header/footer with page counters, no network access (CSP)', () => {
    const t = full.h.html; assert(/<html lang="ar" dir="rtl">/.test(t)); assert(/@page land\{size:A4 landscape\}/.test(t)); assert(/section class="sec land"/.test(t) && /section class="sec cover"/.test(t));
    assert(/counter\(page\)/.test(t) && /counter\(pages\)/.test(t)); assert(/default-src 'none'; img-src data:/.test(t)); assert(!/<script/i.test(t));
  });
  await check('TOC page numbers are written when provided and the layout of the numbers is stable', () => {
    const n = full.h.tocEntries.length; const withNums = HTML.build(mk(FX('model-full')), { tocPages: Array.from({ length: n }, (_, i) => i + 3) });
    assert.strictEqual((withNums.html.match(/<span class="n">\d+<\/span>/g) || []).length, n); assert.strictEqual((full.h.html.match(/<span class="n"><\/span>/g) || []).length, n);
  });
  await check('no invented data: no execution status/dates/owners — «غير متاح» present, old wording gone; no undefined/NaN', () => { assert(full.htmlText.includes('غير متاح')); assert(!full.htmlText.includes('يُحدد من قبل المدرسة')); assert(!/undefined|NaN|\[object/.test(full.htmlText)); });
  await check('images become embedded data URIs (not external links)', () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const h = HTML.build(mk(FX('model-full'), { images: { schoolCard: { data: 'data:image/png;base64,' + png, w: 1, h: 1, type: 'png' } } }));
    assert(/<img src="data:image\/png;base64,/.test(h.html)); assert(!/<img src="https?:/.test(h.html));
  });
  const fx0 = clone(FX('model-full'));
  await check('no-gap report (all indicators ≥ 90): same headings in both, still fully supported, no empty gap-driven sections; per-indicator plans still present', async () => {
    const m = fx0.model; m.inds.forEach((i) => { if (i.value != null) { i.value = 95; i.status = 'excellent'; } }); m.stds.forEach((s) => { if (s.value != null) { s.value = 95; s.status = 'excellent'; } }); m.doms.forEach((d) => { if (d.value != null) { d.value = 95; d.status = 'excellent'; } });
    const r = await both(mk(fx0)); assert.deepStrictEqual(r.h.unknown, []); assert.deepStrictEqual(r.h.tocEntries.map((x) => x.text), r.heads); assert(!r.heads.some((t) => /الجدول الزمني|مصفوفة الأولويات/.test(t)) && r.heads.some((t) => /خطة التحسين الشاملة/.test(t)));
  });
  console.log(`\nself-report-html: ${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();

'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) للحالات الست (حكومي/أهلي × ابتدائي/متوسط/ثانوي): قائمة المؤشرات (49/52 للابتدائي والمتوسط، 45/48 للثانوي)،
 * ربط كل نص رسمي بخطته، الدرجات من تقرير الهيئة المرفوع فقط، حجب نتائج 3-1-1 عند رفع تقرير مرحلة أخرى، وملفات PDF وPPTX وWord الفعلية، والتبديل بين المراحل
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-plans-stage
 * إن لم تتوفر المكتبة يُتخطّى الاختبار برسالة واضحة (لا يُعدّ نجاحًا).
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) {
  if (!cand) continue;
  try { playwright = require(cand); break; } catch (_) { /* التالي */ }
}
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const userData = path.join(os.tmpdir(), 'ui-userdata-' + tag), docs = path.join(os.tmpdir(), 'ui-docs-' + tag);
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
  const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {} }, shell: { openPath: async () => {} }, dialog: {}, BrowserWindow: class {}, ipcMain: { handle() {} }, ipcRenderer: {}, contextBridge: { exposeInMainWorld() {} }, screen: {} };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, parent, isMain); };
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + server.address().port, server };
}



(async () => {
  const { base, server } = await boot();
  const J = async (u, o) => { const r = await fetch(base + u, Object.assign({}, o, { headers: Object.assign({ Connection: 'close' }, (o || {}).headers) } )); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  const MAN = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'data', 'evidence-manifest.json'), 'utf8'));
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة', setup_done: 1, school_type: 'private' });
  const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
  assert.strictEqual((await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13 }, analysis: model.resp.analysis, crops: {} }, 'PUT')).status, 200);
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', ((e.message || '') + (e.cause ? ' cause=' + (e.cause.code || e.cause.message) : '')).split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.exposeFunction('__printPdf', async (html) => { const p = await browser.newPage(); await p.setContent(html); const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline }); await p.close(); return buf.toString('base64'); });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
    window.electronAPI = { printReportToPdf: async (h) => { const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-pl-pdf', { timeout: 20000 });
  const dl = async (sel) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 240000 }), pg.click(sel)]); const f = path.join(os.tmpdir(), 'stage-' + Date.now() + '-' + Math.floor(Math.random() * 1e4)); await d.saveAs(f); return f; };
  const txtPage = (f, p) => spawnSync('pdftotext', ['-f', String(p), '-l', String(p), f, '-'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  const pagesOf = (f) => +(/Pages:\s+(\d+)/.exec(spawnSync('pdfinfo', [f], { encoding: 'utf8' }).stdout) || [])[1];
  const ms = (t) => { const m = {}; for (const ch of (t.normalize('NFKC').match(/[ء-ي]/g) || [])) m[ch] = (m[ch] || 0) + 1; return m; };
  const sym = (a, b) => { let d = 0; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) d += Math.abs((a[k] || 0) - (b[k] || 0)); return d; };
  const JSZip = require('jszip');
  const CASES = [['gov', 'ابتدائي'], ['gov', 'متوسط'], ['gov', 'ثانوي'], ['private', 'ابتدائي'], ['private', 'متوسط'], ['private', 'ثانوي']];
  const snap = {};   // لكل حالة: رموز الخطط وملخص المحتوى
  const select = async (type, stage) => {
    assert.strictEqual((await post('/api/school', { school_type: type, stage })).status, 200);
    await pg.evaluate(() => AnalysisView.show()); await pg.waitForSelector('#an-plans'); await pg.waitForFunction(() => document.querySelectorAll('.an-pl-r').length > 0);
  };
  const state = () => pg.evaluate(() => {
    const S = AnalysisView._test.state(); const P = S.plans;
    return { type: S.model.schoolType, listed: P.verify.listed, expected: P.verify.expected, unmatched: P.unmatched.length, dup: P.duplicates.length, amb: P.ambiguities.length, coll: P.collisions.length, ok: P.verify.ok,
      reportStage: P.reportStage, notes: P.notes, items: P.items.map((i) => ({ code: i.code, text: i.text, official: ImprovementPlans.officialText(i.code, S.model.stage.family), value: i.value, hasResult: i.hasResult, stageHeld: !!i.stageHeld, normText: ImprovementPlans.norm(i.text), hasView: !!i.view, planCode: i.plan && i.plan.code, planText: i.plan && i.plan.text, init: i.view && i.view.initiative, rec: i.view && i.view.recommendation, kpi: i.view && i.view.kpi, mode: i.view && i.view.mode })) };
  });
  const wantOf = (type, stage) => (stage === 'ثانوي' ? (type === 'gov' ? 45 : 48) : (type === 'gov' ? 49 : 52));
  const SEC_DROP = ['3-1-1-3', '3-1-1-4', '3-1-1-5', '3-1-1-6'];
  const REPORT = {}; model.resp.analysis.indicators.forEach((r) => { REPORT[r.code] = r.value; });
  for (const [type, stage] of CASES) {
    const want = wantOf(type, stage); const key = type + '|' + stage;
    await check(`${key}: list shows ${want} official indicators, each linked to its plan by full official text (not number/order)`, async () => {
      await select(type, stage); const s = await state(); snap[key] = s;
      assert.strictEqual(s.listed, want); assert.strictEqual(s.items.length, want); assert.strictEqual(await pg.$$eval('.an-pl-r', (e) => e.length), want);
      assert.strictEqual(s.unmatched, 0); assert.strictEqual(s.dup, 0); assert.strictEqual(s.amb, 0); assert.strictEqual(s.coll, 0); assert(s.ok);
      const exp = Object.keys(MAN).filter((c) => (type !== 'gov' || !MAN[c].priv) && (stage !== 'ثانوي' || !SEC_DROP.includes(c))).sort(); assert.deepStrictEqual(s.items.map((i) => i.code).sort(), exp);
      for (const i of s.items) {
        assert(i.hasView, 'no plan for ' + i.code);
        assert.strictEqual(i.normText, i.normText.trim()); assert.strictEqual(ImprovementPlans_norm(i.text), ImprovementPlans_norm(i.planText), 'plan text ≠ official text for ' + i.code);
        assert.strictEqual(i.text, i.official, 'official (reference) text source for ' + i.code);
        // الدرجة من تقرير الهيئة المرفوع فقط؛ ونتيجة 3-1-1-1/2 تُحجب إن كان التقرير لمرحلة أخرى (الرمز نفسه لمؤشرين مختلفين)
        const held = stage === 'ثانوي' && ['3-1-1-1', '3-1-1-2'].includes(i.code);
        assert.strictEqual(i.stageHeld, held, 'stageHeld ' + i.code);
        if (held) { assert.strictEqual(i.value, null); assert.strictEqual(i.hasResult, false); }
        else if (REPORT[i.code] != null) { assert.strictEqual(i.value, REPORT[i.code], 'score ' + i.code); assert.strictEqual(i.hasResult, true); }
        else { assert.strictEqual(i.value, null); assert.strictEqual(i.hasResult, false); }
      }
      assert.strictEqual(s.reportStage.mismatch, stage === 'ثانوي', 'report stage mismatch flag');
      assert.strictEqual(await pg.$$eval('.an-pl-note, .an-banner.warn', (e) => e.some((x) => /يخص المرحلة/.test(x.textContent))), stage === 'ثانوي', 'stage banner');
      assert.strictEqual(new Set(s.items.map((i) => i.text)).size, want, 'indicator texts unique');
      if (type === 'gov') for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) assert(!s.items.some((i) => i.code === c));
      if (stage === 'ثانوي') for (const c of SEC_DROP) assert(!s.items.some((i) => i.code === c), c + ' must not be listed for secondary');
    });
  }
  function ImprovementPlans_norm(s) { return String(s || '').normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\u0621-\u064a0-9a-z]+/g, ' ').trim(); }
  await check('primary and middle give identical lists; secondary = primary minus 3-1-1-3..6, with its own texts and plans for 3-1-1-1/2 (same code, different official text ⇒ different plan)', async () => {
    for (const type of ['gov', 'private']) {
      const a = snap[type + '|ابتدائي'], b = snap[type + '|متوسط'], c = snap[type + '|ثانوي'];
      assert.deepStrictEqual(a.items, b.items);
      assert.deepStrictEqual(c.items.map((i) => i.code), a.items.map((i) => i.code).filter((x) => !SEC_DROP.includes(x)));
      for (const i of c.items) {
        const o = a.items.find((x) => x.code === i.code);
        if (['3-1-1-1', '3-1-1-2'].includes(i.code)) { assert.notStrictEqual(i.text, o.text); assert.notStrictEqual(i.planText, o.planText); assert.notStrictEqual(i.init + i.kpi, o.init + o.kpi, 'plan must differ ' + i.code); }
        else { assert.strictEqual(i.text, o.text); assert.strictEqual(i.init, o.init); assert.strictEqual(i.rec, o.rec); assert.strictEqual(i.kpi, o.kpi); }
      }
    }
    const g = snap['gov|ابتدائي'].items, p = snap['private|ابتدائي'].items; assert.deepStrictEqual(p.filter((i) => g.some((x) => x.code === i.code)), g);
  });
  await check('no two indicators with different official texts share a plan, and identical texts would share one (plan ↔ text is 1:1 in every case)', async () => {
    for (const [type, stage] of CASES) { const it = snap[type + '|' + stage].items; assert.strictEqual(new Set(it.map((i) => i.planText)).size, it.length, type + stage); }
    assert.strictEqual(new Set(snap['private|ابتدائي'].items.map((i) => i.init + '|' + i.kpi)).size >= 49, true);
  });
  const analyzeFile = (f, want, items) => {
    const n = pagesOf(f); const forms = [], ends = [], blank = [];
    const nimg = (p) => spawnSync('pdfimages', ['-list', '-f', String(p), '-l', String(p), f], { encoding: 'utf8' }).stdout.split('\n').filter((l) => /\bimage\b/.test(l)).length;
    for (let p = 1; p <= n; p++) { const t = txtPage(f, p); if (p > 2 && t.replace(/\s+/g, '').length < 15 && nimg(p) < 3) blank.push(p); if (t.includes('التوصيات') && t.includes('الفريق المكلف')) forms.push(p); if (t.replace(/\s+/g, ' ').includes('قياس نواتج المبادرات والبرامج')) ends.push(p); }
    assert.strictEqual(forms.length, want, 'plan start pages ' + forms.length); assert.strictEqual(ends.length, want, 'tracking forms ' + ends.length); assert(forms.every((p, k) => ends[k] === p), 'each plan on one page (قالب المرجع)'); assert.deepStrictEqual(blank, []);
    const rv = (c) => c.split('-').reverse().join('-'), sub = (a, b) => Object.keys(a).every((k) => (b[k] || 0) >= a[k]);
    forms.forEach((p, k) => {
      const t = txtPage(f, p), c = items[k].code; assert(t.includes(c) || t.includes(rv(c)), `page ${p}: expected code ${c}`);
      assert(sub(ms(items[k].text), ms(t)), `page ${p}: official text of ${c} missing`);
    });
    return { n, forms };
  };
  for (const [type, stage] of CASES) {
    const key = type + '|' + stage, want = wantOf(type, stage);
    await check(`${key}: plans PDF has exactly ${want} plan pages whose headings match the official indicator names in order (no other school type's plans)`, async () => {
      await select(type, stage); const f = await dl('#an-pl-pdf'); const a = analyzeFile(f, want, snap[key].items);
      const all = Array.from({ length: a.n }, (_, k) => txtPage(f, k + 1)).join('\n');
      if (type === 'gov') for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) assert(!all.includes('المؤشر ' + c) && !all.includes(c + ' — '), c);
      if (stage === 'ثانوي') for (const c of SEC_DROP) assert(!all.includes('المؤشر ' + c) && !all.includes(c + ' — '), c);
    });
  }
  for (const [type, stage] of [['gov', 'ثانوي'], ['private', 'ثانوي'], ['private', 'متوسط']]) {
    const key = type + '|' + stage, want = wantOf(type, stage);
    await check(`${key}: PowerPoint appendix has one plan slide per indicator (${want}) and the analytical Word has the new section 12 (no plan pages)`, async () => {
      await select(type, stage);
      let f = await dl('#an-exp-btn'); let zip = await JSZip.loadAsync(fs.readFileSync(f)); const names = Object.keys(zip.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x));
      const tx = await Promise.all(names.map((x) => zip.file(x).async('string'))); const slides = tx.filter((x) => new RegExp('\\d+/' + want + ' — خطة المؤشر').test(x.replace(/<[^>]+>/g, '')));
      assert.strictEqual(slides.length, want, 'plan slides ' + slides.length);
      f = await dl('#an-rep-word'); const xml = await (await JSZip.loadAsync(fs.readFileSync(f))).file('word/document.xml').async('string'); const t = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');
      assert.strictEqual(t.split('قياس نتائج المبادرات والبرامج').length - 1, 0, 'no per-indicator plan pages in the analytical report'); assert(t.includes('التحليل التفصيلي للنتائج والمقارنات') && !t.includes('خطط المؤشرات التفصيلية'), 'section 12 replaced');
      f = await dl('#an-pl-word'); const xp = await (await JSZip.loadAsync(fs.readFileSync(f))).file('word/document.xml').async('string'); const tp = [...xp.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(' ');
      assert(!/مُعدّة حديثًا|رمز الخطة|الخطة المرجعية الأصلية/.test(tp), 'plans report: no technical labels');
    });
  }
  await check('switching primary → secondary → primary (gov): UI list and PDF follow the school each time; nothing left over from the previous selection', async () => {
    const seq = [['gov', 'ابتدائي'], ['gov', 'ثانوي'], ['private', 'ثانوي'], ['gov', 'ابتدائي']]; const files = [];
    for (const [type, stage] of seq) {
      await select(type, stage); const s = await state(); const want = wantOf(type, stage);
      assert.strictEqual(s.listed, want); assert.strictEqual(await pg.$$eval('.an-pl-r', (e) => e.length), want);
      const f = await dl('#an-pl-pdf'); analyzeFile(f, want, s.items); files.push(f);
    }
    const t0 = Array.from({ length: pagesOf(files[0]) }, (_, k) => txtPage(files[0], k + 1)).join('').replace(/\d{1,2}\s*[^\s]*\s*من\s*\d+/g, '');
    const t3 = Array.from({ length: pagesOf(files[3]) }, (_, k) => txtPage(files[3], k + 1)).join('').replace(/\d{1,2}\s*[^\s]*\s*من\s*\d+/g, '');
    assert.strictEqual(pagesOf(files[0]), pagesOf(files[3]), 'same page count after returning'); assert.strictEqual(t0.replace(/\s+/g, '').length, t3.replace(/\s+/g, '').length, 'same content after returning');
  });
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-plans-stage: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });

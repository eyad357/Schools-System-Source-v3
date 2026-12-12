'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لزرّي «تحميل التقرير بصيغة Word / PDF» (تنزيل DOCX وPDF فعليين ومقارنتهما). قناة Electron printToPDF تُحاكى بـ Chromium عبر Playwright بنفس الخيارات
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-self-report
 *   وضع التقرير الحقيقي (اختياري): REPORT_PDF=/path/report.pdf
 * إن لم تتوفر المكتبة يُتخطّى الاختبار برسالة واضحة (لا يُعدّ نجاحًا).
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');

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



const { spawnSync } = require('child_process');
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

(async () => {
  const { base, server } = await boot();
  const JSZip = require('jszip');
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة التعليم', setup_done: 1, school_type: 'private' });
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await pg.evaluate(() => { const o = document.getElementById('an-prev'); if (o) o.querySelector('[data-pv=close]').click(); }); await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  let printCalls = 0;
  await pg.exposeFunction('__printPdf', async (html) => {
    printCalls++; const p = await browser.newPage(); await p.setContent(html);
    const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline });
    await p.close(); return buf.toString('base64');
  });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; }
    window.electronAPI = { printReportToPdf: async (h) => { if (window.__failPdf) return { error: window.__failPdf }; const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  const dl = async (sel, ext) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 150000 }), pg.click(sel)]); const f = path.join(os.tmpdir(), 'top-' + Date.now() + '-' + Math.floor(Math.random() * 1e4) + '.' + ext); await d.saveAs(f); return f; };

  // ── حالة بلا تقرير ──
  await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => !/جارٍ تحميل/.test(document.getElementById('analysis-view').textContent));
  await check('no report yet: no refresh/report controls (nothing fabricated)', async () => { assert.strictEqual(await pg.$('#an-refresh'), null); assert.strictEqual(await pg.$('#an-rep-card'), null); });

  const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
  const put = (extra) => post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13, pdfTitle: model.resp.report.pdfTitle, pdfCreationDate: model.resp.report.pdfCreationDate }, analysis: model.resp.analysis, crops: {} }, 'PUT');
  assert.strictEqual((await put()).status, 200);
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-rep-btn', { timeout: 20000 });
  const stored0 = (await J('/api/evaluation')).body;

  // ── التغيير 1 ──
  await check('C1: heading + description unchanged; buttons: original three + 🔄 تحديث', async () => {
    assert.strictEqual((await pg.textContent('.an-head h2')).trim(), '📈 التحليل وخطة التحسين');
    assert.strictEqual((await pg.textContent('.an-head .sub')).trim(), 'تقارير الهيئة');
    const b = await pg.$$eval('.an-head-act .an-btn', (xs) => xs.map((x) => x.textContent.trim()));
    assert.deepStrictEqual(b, ['📄 عرض التقرير الأصلي', '🔄 استبدال التقرير', '🗑️ حذف', '🔄 تحديث']);
    const c = await pg.$eval('#an-refresh', (e) => getComputedStyle(e).backgroundColor), d = await pg.$eval('[data-act=pick]', (e) => getComputedStyle(e).backgroundColor); assert.strictEqual(c, d);
  });
  await check('C1: metadata rows are not visible anywhere in the header', async () => {
    assert.strictEqual(await pg.$('.an-meta'), null);
    const t = (await pg.textContent('.an-head')).replace(/\s+/g, ' ');
    for (const w of ['اسم المدرسة', 'نوع المدرسة (في البرنامج)', 'المرحلة', 'دورة التقويم', 'تاريخ إنشاء التقرير', 'ملف التقرير', 'تاريخ التحليل', 'report.pdf']) assert(!t.includes(w), w);
  });
  await check('C1: hiding is presentation-only — stored report/analysis/PDF untouched and still returned by the API', async () => {
    const s = (await J('/api/evaluation')).body; assert.deepStrictEqual(s.analysis, stored0.analysis); assert.strictEqual(s.report.originalName, 'report.pdf'); assert.strictEqual(s.pdfPresent, true);
  });
  await check('C1: refresh = real fetch of saved state; loading state; duplicate clicks blocked; no analysis/regeneration/write', async () => {
    const reqs = []; await pg.route('**/api/**', async (route) => { const r = route.request(); reqs.push(r.method() + ' ' + new URL(r.url()).pathname); if (/\/api\/evaluation$/.test(r.url()) && r.method() === 'GET') await new Promise((ok) => setTimeout(ok, 700)); await route.continue(); });
    const before = await pg.evaluate(() => AnalysisView._test.state().resp.savedAt);
    const newer = await post('/api/evaluation', { report: stored0.report, analysis: stored0.analysis, crops: {} }, 'PUT'); assert.strictEqual(newer.status, 200);
    reqs.length = 0;
    await pg.click('#an-refresh'); await pg.click('#an-refresh', { force: true }).catch(() => {}); await pg.evaluate(() => document.getElementById('an-refresh') && document.getElementById('an-refresh').click());
    const mid = await pg.$eval('#an-refresh', (e) => [e.disabled, e.textContent.trim(), e.getAttribute('aria-busy')]); assert.deepStrictEqual(mid, [true, '⏳ جاري التحديث...', 'true']);
    await pg.waitForFunction(() => { const e = document.getElementById('an-refresh'); return e && !e.disabled && e.textContent.trim() === '🔄 تحديث'; }, null, { timeout: 15000 });
    const evalGets = reqs.filter((r) => r === 'GET /api/evaluation').length; assert.strictEqual(evalGets, 1, 'GET /api/evaluation x' + evalGets + ' ' + reqs.join(','));
    assert(!reqs.some((r) => /^(POST|PUT|DELETE|PATCH)/.test(r)), 'writes: ' + reqs.filter((r) => !r.startsWith('GET')).join(','));
    const after = await pg.evaluate(() => AnalysisView._test.state().resp.savedAt); assert.notStrictEqual(after, before, 'state reflects the newer saved record');
    assert((await pg.textContent('#toast')).includes('تم تحديث'), await pg.textContent('#toast'));
    await pg.unroute('**/api/**');
  });
  await check('C1: refresh failure → error feedback, view kept, button restored', async () => {
    await pg.route('**/api/evaluation', (r) => (r.request().method() === 'GET' ? r.abort() : r.continue()));
    await pg.click('#an-refresh'); await pg.waitForFunction(() => /تعذر تحديث/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
    assert.strictEqual(await pg.$eval('#an-refresh', (e) => [e.disabled, e.textContent.trim()].join('|')), 'false|🔄 تحديث'); assert(await pg.$('#an-rep-card'));
    await pg.unroute('**/api/evaluation');
  });
  await check('C1: original-report controls still work (open original, delete asks first and cancelling keeps data, replace input present)', async () => {
    assert.strictEqual(await pg.$eval('[data-act=viewpdf]', (e) => e.disabled), false); await pg.click('[data-act=viewpdf]'); await pg.waitForSelector('#dv-overlay.open, #dv-overlay[style*="flex"], .dv-overlay', { timeout: 15000 });
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
    await pg.click('[data-act=del]'); await pg.waitForSelector('[data-act=del-ok]'); await pg.click('#an-ov [data-act=close]');
    assert.strictEqual((await J('/api/evaluation')).body.exists, true); assert(await pg.$('#an-file'));
  });

  // ── التغيير 2 ──
  await check('C2: both headings exact, long descriptions gone, all actions exact and not duplicated', async () => {
    const t = (await pg.textContent('#analysis-view')).replace(/\s+/g, ' ');
    assert(!t.includes('عرض قيادي قابل للتعديل') && !t.includes('تقرير تفصيلي يربط نتائج التقويم') && !t.includes('يُحدد من قبل المدرسة ولا يُخترع'));
    assert.deepStrictEqual(await pg.$$eval('.an-top-reports .an-card-t', (xs) => xs.map((x) => x.textContent.trim())), ['📥 عرض قيادي', '📄 التقرير التحليلي للتقويم الذاتي', '📋 خطط تحسين المؤشرات']);
    assert.strictEqual(await pg.$$eval('.an-top-reports .an-card-s', (xs) => xs.length), 0);
    assert.deepStrictEqual(await pg.$$eval('#an-exp-btn,#an-rep-word,#an-rep-pdf,#an-rep-btn', (xs) => xs.map((x) => x.textContent.trim())), ['📥 تحميل العرض القيادي PowerPoint', '📄 تحميل التقرير بصيغة Word', '📑 تحميل التقرير بصيغة PDF', '👁 معاينة بيانات التقرير']);
    for (const id of ['an-exp-btn', 'an-rep-word', 'an-rep-pdf', 'an-rep-btn']) assert.strictEqual(await pg.$$eval('#' + id, (x) => x.length), 1, id);
    assert.strictEqual(await pg.$$eval('[data-act=selfreport-word],[data-act=selfreport-pdf],[data-act=exportpptx]', (x) => x.length), 3);
  });
  await check('C2: sections sit at the top, right below the header and above the score/charts/tables (1440 and 390 wide)', async () => {
    const pos = () => pg.evaluate(() => { const y = (s) => document.querySelector(s).getBoundingClientRect(); const h = y('.an-head'), t = y('.an-top-reports'), hero = y('.an-hero'); return { gapHead: Math.round(t.top - h.bottom), above: t.bottom <= hero.top + 1, topAbs: Math.round(t.top + scrollY) }; });
    let r = await pos(); assert(r.above && r.gapHead >= 0 && r.gapHead < 40, JSON.stringify(r));
    const sameRow = await pg.evaluate(() => { const a = document.getElementById('an-exp-btn').closest('.an-card').getBoundingClientRect(), b = document.getElementById('an-rep-card').getBoundingClientRect(); return Math.abs(a.top - b.top) < 4; }); assert(sameRow, 'two cards side by side on desktop');
    await pg.setViewportSize({ width: 390, height: 800 }); r = await pos(); assert(r.above, JSON.stringify(r));
    assert.strictEqual(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'no horizontal overflow at 390');
    await pg.setViewportSize({ width: 1440, height: 900 });
  });
  await check('C2: PowerPoint, Word and PDF downloads still work', async () => {
    const p = await dl('#an-exp-btn', 'pptx'); const z = await JSZip.loadAsync(fs.readFileSync(p)); assert(Object.keys(z.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x)).length >= 12);
    const w = await dl('#an-rep-word', 'docx'); const wz = await JSZip.loadAsync(fs.readFileSync(w)); assert(wz.file('word/document.xml'));
    const f = await dl('#an-rep-pdf', 'pdf'); const b = fs.readFileSync(f); assert.strictEqual(b.subarray(0, 5).toString(), '%PDF-'); assert(b.length > 20000);
  });

  // ── التغيير 3 ──
  const wordPdfPages = (() => { const f = null; return f; })();
  await check('C3: preview shows the real generated document pages (canvases), not the summary table', async () => {
    const calls0 = printCalls; await pg.click('#an-rep-btn');
    await pg.waitForFunction(() => { const n = document.querySelectorAll('#an-prev .an-prev-pg canvas').length, t = document.querySelectorAll('#an-prev .an-prev-pg').length; return t >= 3 && n === t; }, null, { timeout: 150000 });
    assert(printCalls > calls0, 'a real PDF was generated through the print engine');
    const info = await pg.evaluate(() => ({ pages: document.querySelectorAll('#an-prev .an-prev-pg').length, total: document.getElementById('an-prev-total').textContent, text: document.getElementById('an-prev').innerText.replace(/\s+/g, ' ') }));
    assert.strictEqual(String(info.pages), info.total); assert(info.pages >= 10, 'pages=' + info.pages);
    for (const w of ['المجالات / المعايير / المؤشرات', 'مؤشرات دون التميز (90%)', 'مؤشرات غير مطابقة لبنية البرنامج', 'قيم تحتاج مراجعة']) assert(!info.text.includes(w), w);
    assert.strictEqual(await pg.$('#an-prev .an-kv'), null); assert.strictEqual(await pg.$('#an-prev table'), null);
  });
  await check('C3: page canvases contain real ink (not blank) and match the downloadable PDF page count', async () => {
    await pg.click('#an-rep-btn'); await pg.waitForFunction(() => { const n = document.querySelectorAll('#an-prev .an-prev-pg canvas').length, t = document.querySelectorAll('#an-prev .an-prev-pg').length; return t >= 3 && n === t; }, null, { timeout: 150000 });
    const r = await pg.evaluate(() => [...document.querySelectorAll('#an-prev .an-prev-pg canvas')].map((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 40) if (d[i] < 200) k++; return k; }));
    assert(r.every((k) => k > 20), 'blank page(s): ' + r.join(','));
    await pg.click('#an-prev [data-pv=close]'); const f = await dl('#an-rep-pdf', 'pdf'); const out = spawnSync('python3', ['-I', '-c', 'import sys,pypdf;print(len(pypdf.PdfReader(sys.argv[1]).pages))', f], { encoding: 'utf8' });
    assert.strictEqual(Number(out.stdout.trim()), r.length, 'download ' + out.stdout.trim() + ' vs preview ' + r.length);
  });
  await check('C3: navigation (next/prev/page box), zoom, close button, Escape; page behind is intact', async () => {
    await pg.click('#an-rep-btn'); await pg.waitForFunction(() => { const n = document.querySelectorAll('#an-prev .an-prev-pg canvas').length, t = document.querySelectorAll('#an-prev .an-prev-pg').length; return t >= 3 && n === t; }, null, { timeout: 150000 });
    assert.strictEqual(await pg.$eval('#an-prev-n', (e) => e.value), '1'); await pg.click('#an-prev-next'); await pg.waitForFunction(() => document.getElementById('an-prev-n').value === '2');
    await pg.click('#an-prev-prev'); await pg.waitForFunction(() => document.getElementById('an-prev-n').value === '1');
    await pg.fill('#an-prev-n', '4'); await pg.dispatchEvent('#an-prev-n', 'change'); await pg.waitForFunction(() => document.getElementById('an-prev-n').value === '4');
    const w0 = await pg.$eval('.an-prev-pg', (e) => e.getBoundingClientRect().width); await pg.click('[data-pv=zin]'); const w1 = await pg.$eval('.an-prev-pg', (e) => e.getBoundingClientRect().width); assert(w1 > w0 * 1.2, w0 + '→' + w1);
    assert.strictEqual(await pg.textContent('#an-prev-zoom'), '125%');
    await pg.click('[data-pv=close]'); assert.strictEqual(await pg.$('#an-prev'), null); assert(await pg.$('#an-rep-btn'));
    await pg.click('#an-rep-btn'); await pg.waitForSelector('#an-prev .an-prev-pg canvas', { timeout: 150000 }); await pg.keyboard.press('Escape'); assert.strictEqual(await pg.$('#an-prev'), null);
    assert.strictEqual(await pg.$eval('#an-rep-btn', (e) => e.disabled), false);
  });
  await check('C3: preview at 390px fits the screen (no horizontal overflow, toolbar usable)', async () => {
    await pg.setViewportSize({ width: 390, height: 800 }); await pg.click('#an-rep-btn'); await pg.waitForSelector('#an-prev .an-prev-pg canvas', { timeout: 150000 });
    const r = await pg.evaluate(() => { const o = document.getElementById('an-prev'), b = document.getElementById('an-prev-body'); return { ov: o.scrollWidth <= o.clientWidth + 1, pageW: document.querySelector('.an-prev-pg').getBoundingClientRect().width <= innerWidth, close: !!document.querySelector('[data-pv=close]').getBoundingClientRect().width }; });
    assert(r.ov && r.pageW && r.close, JSON.stringify(r)); await pg.keyboard.press('Escape'); await pg.setViewportSize({ width: 1440, height: 900 });
  });
  await check('C3: print engine fails → clear warning and the real document is still shown (screen layout), never a fake success', async () => {
    await pg.evaluate(() => { window.__failPdf = 'محاكاة فشل الطباعة'; }); await pg.click('#an-rep-btn'); await pg.waitForSelector('#an-prev .an-prev-frame', { timeout: 120000 });
    const w = await pg.textContent('#an-prev .an-prev-warn'); assert(w.includes('تعذر إنشاء صفحات PDF'), w);
    await pg.evaluate(() => { window.__failPdf = null; }); await pg.keyboard.press('Escape');
  });
  await check('C3: no print engine (plain browser) → the actual report content shown in an isolated frame, with honest notice', async () => {
    await pg.evaluate(() => { window.__pe = window.electronAPI.printReportToPdf; window.electronAPI.printReportToPdf = undefined; });
    await pg.click('#an-rep-btn'); await pg.waitForSelector('#an-prev .an-prev-frame', { timeout: 120000 });
    assert.strictEqual(await pg.$eval('#an-prev .an-prev-frame', (e) => e.getAttribute('sandbox')), '');
    const html = await pg.$eval('#an-prev .an-prev-frame', (e) => e.srcdoc); assert(html.includes(model.schoolName), 'school name'); for (const i of model.resp.analysis.indicators.slice(0, 5)) assert(html.includes(i.code), i.code);
    assert(!/undefined|NaN|\[object/.test(html.replace(/<style[\s\S]*?<\/style>/g, ''))); assert((await pg.textContent('#an-prev .an-prev-warn')).includes('محرك الطباعة غير متاح'));
    await pg.keyboard.press('Escape'); await pg.evaluate(() => { window.electronAPI.printReportToPdf = window.__pe; });
  });
  await check('C3: after the preview, saved analysis is unchanged (read-only operation)', async () => { const s = (await J('/api/evaluation')).body; assert.deepStrictEqual(s.analysis, stored0.analysis); });
  await check('C3: no saved analysis → preview says so, shows no document', async () => {
    await J('/api/evaluation', { method: 'DELETE' });
    await pg.evaluate(() => AnalysisView._test.openSelfReport()); await pg.waitForSelector('#an-prev .an-prev-msg h3', { timeout: 20000 });
    assert.strictEqual(await pg.textContent('#an-prev .an-prev-msg h3'), 'لا يوجد مستند للمعاينة'); assert.strictEqual(await pg.$('#an-prev .an-prev-pg'), null); assert.strictEqual(await pg.$('#an-prev .an-prev-frame'), null);
    await pg.click('#an-prev [data-pv=close]');
  });
  await check('no unexpected page errors', async () => { assert.deepStrictEqual(errs, []); });
  await browser.close(); server.close();
  console.log(`\nui-analysis-top: ${pass} passed, ${failN} failed`); process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

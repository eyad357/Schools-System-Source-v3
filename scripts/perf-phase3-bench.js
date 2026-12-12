'use strict';

/**
 * قياس أداء المرحلة 3 (عارض PDF/الصور + تجمّد الواجهة) على ملفات اصطناعية في مجلدات مؤقتة — Chromium عبر Playwright.
 *   PROJ=<مسار> PART=viewer|tasks|all REPEAT=10 OUT=<json> node scripts/perf-phase3-bench.js
 * يقيس: زمن أول صفحة، عدد استدعاءات الرسم/الفتح، طلبات الملف نفسه، المهام الطويلة (longtask>50ms) وأقصى تأخر لحلقة الأحداث،
 * ذاكرة JS (بعد GC عبر CDP) والـcanvas وBlob URLs الحية، وسلوك التبديل السريع/التكبير السريع/الإغلاق أثناء الرسم.
 * لا يقيس ذاكرة العملية الكاملة (GPU/عامل pdf.js) — فهذه لا تُقاس هنا. الأزمنة اصطناعية من بيئة الاختبار (ليست Windows/Electron).
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const { spawnSync } = require('child_process');

const PROJ = process.env.PROJ || path.join(__dirname, '..');
const PART = process.env.PART || 'all';
const REPEAT = +(process.env.REPEAT || 10);
let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!cand) continue; try { playwright = require(cand); break; } catch (_) { /* التالي */ } }
if (!playwright) { console.log('SKIPPED: playwright غير متوفر'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fx = process.env.FX || path.join(os.tmpdir(), 'p3fx-' + Date.now());
if (!fs.existsSync(path.join(fx, 'text-A.pdf'))) {
  const g = spawnSync('python3', [path.join(__dirname, 'tools', 'make_perf_fixtures.py'), fx], { encoding: 'utf8' });
  if (g.status !== 0) { console.log('SKIPPED: تعذّر توليد الملفات:', (g.stderr || '').slice(-200)); process.exit(0); }
}

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const ud = path.join(os.tmpdir(), 'p3b-ud-' + tag), dc = path.join(os.tmpdir(), 'p3b-docs-' + tag);
  fs.mkdirSync(ud, { recursive: true }); fs.mkdirSync(dc, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = dc;
  const fe = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? ud : n === 'documents' ? dc : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {}, getAppPath: () => PROJ }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
  const o = Module._load; Module._load = function (r, p, m) { if (r === 'electron') return fe; return o.call(this, r, p, m); };
  const { createApp } = require(path.join(PROJ, 'server/app'));
  const app = await createApp();
  const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: 'http://127.0.0.1:' + server.address().port };
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const r1 = (x) => (x == null ? null : +x.toFixed(1));

const INIT = () => {
  for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
  window.__lt = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ entryTypes: ['longtask'] }); } catch (_) { /* غير مدعوم */ }
  window.__lag = { max: 0, last: performance.now() };
  (function tick() { const n = performance.now(); const d = n - window.__lag.last - 10; if (d > window.__lag.max) window.__lag.max = d; window.__lag.last = n; setTimeout(tick, 10); })();
  window.__live = new Set(); const c = URL.createObjectURL, r = URL.revokeObjectURL;
  URL.createObjectURL = function (o) { const u = c.apply(URL, arguments); window.__live.add(u); return u; };
  URL.revokeObjectURL = function (u) { window.__live.delete(u); return r.apply(URL, arguments); };
};

(async () => {
  const out = { proj: PROJ, repeat: REPEAT, env: 'Chromium (Playwright) على Linux — اصطناعي، ليس Electron/Windows', viewer: {}, tasks: {} };
  const { app, server, base } = await boot();
  await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'قياس', stage: 'متوسط', admin_name: 'x', school_type: 'gov', setup_done: true }) });
  const ev = require(path.join(PROJ, 'server/services/evidenceService'));
  const CODE = '1-1-1-1'; const folder = ev.folderForCode(app.locals.evidenceRoot, CODE, 'gov');
  for (const f of ['text-A.pdf', 'text-B.pdf', 'big.pdf', 'scan.pdf', 'big-image.jpg']) fs.copyFileSync(path.join(fx, f), path.join(folder, f));
  const browser = await playwright.chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text().slice(0, 160)); });
  const fileReqs = []; pg.on('request', (r) => { if (/\/api\/file\//.test(r.url())) fileReqs.push(decodeURIComponent(r.url().split('/api/file/')[1] || '')); });
  await pg.addInitScript(INIT);
  await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}}\n' + body }); });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(1200);
  const cdp = await pg.context().newCDPSession(pg); await cdp.send('Performance.enable');
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await sleep(150); await cdp.send('HeapProfiler.collectGarbage'); const m = (await cdp.send('Performance.getMetrics')).metrics; const g = (n) => (m.find((x) => x.name === n) || {}).value; return { heapMB: +(g('JSHeapUsedSize') / 1048576).toFixed(2), nodes: g('Nodes'), listeners: g('JSEventListeners') }; };
  const files = (await (await fetch(base + '/api/files/' + CODE)).json()).files; const F = (n) => files.find((f) => f.name === n);
  await pg.evaluate(() => { window.__rc = 0; window.__oc = 0; const o = PDFEngine.renderPageToCanvas; PDFEngine.renderPageToCanvas = function () { window.__rc++; return o.apply(this, arguments); }; const od = PDFEngine.openDocument; PDFEngine.openDocument = function () { window.__oc++; return od.apply(this, arguments); }; });
  const reset = async () => { fileReqs.length = 0; errs.length = 0; await pg.evaluate(() => { window.__rc = 0; window.__oc = 0; window.__lt.length = 0; window.__lag.max = 0; }); };
  const read = () => pg.evaluate(() => ({ renders: window.__rc, opens: window.__oc, lt: { n: window.__lt.length, max: Math.round(Math.max(0, ...window.__lt)), total: Math.round(window.__lt.reduce((a, b) => a + b, 0)) }, lagMaxMs: Math.round(window.__lag.max), canvases: document.querySelectorAll('canvas').length, liveBlobs: window.__live.size }));
  const openAndWait = async (name, sel, timeout = 60000) => { const t = Date.now(); await pg.evaluate(([c, f]) => { window.__t0 = performance.now(); Viewer.open(c, f); }, [CODE, F(name)]); await pg.waitForFunction((s) => document.querySelector(s), sel, { timeout }); return Date.now() - t; };
  const close = async () => { await pg.evaluate(() => Viewer.close()); await sleep(400); };

  if (PART === 'viewer' || PART === 'all') {
    const V = out.viewer;
    for (const [key, name, sel, settle] of [['pdf_text_40p', 'text-A.pdf', '.dv-pdf-page-wrap canvas', 1500], ['pdf_scanned_10p', 'scan.pdf', '.dv-pdf-page-wrap canvas', 1500], ['pdf_big_200p', 'big.pdf', '.dv-pdf-page-wrap canvas', 3500], ['image_6000x4000', 'big-image.jpg', '#dv-image-el', 1000]]) {
      const times = []; let last = null;
      for (let i = 0; i < Math.min(REPEAT, 5); i++) {
        await close(); await reset();
        const ms = await openAndWait(name, sel); times.push(ms);
        if (key.startsWith('image')) await pg.waitForFunction(() => { const i = document.getElementById('dv-image-el'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 });
        await sleep(settle); last = { ...(await read()), fileRequests: fileReqs.filter((x) => x.endsWith(name)).length };
      }
      V[key] = { firstVisibleMsMedian: med(times), runs: times.length, ...last };
    }
    // دورات فتح/إغلاق: ذاكرة JS والموارد الحية
    await close(); await reset(); const h0 = await heap(); const cyc = [];
    for (let i = 0; i < REPEAT; i++) { await openAndWait('text-A.pdf', '.dv-pdf-page-wrap canvas'); await sleep(500); await close(); if (i === 0 || i === Math.floor(REPEAT / 2) || i === REPEAT - 1) cyc.push({ cycle: i + 1, ...(await heap()), ...(await read()) }); }
    V.cycles_pdf_text = { baseline: h0, samples: cyc };
    await reset(); const hi0 = await heap(); const cycI = [];
    for (let i = 0; i < Math.min(REPEAT, 6); i++) { await openAndWait('big-image.jpg', '#dv-image-el'); await pg.waitForFunction(() => { const i = document.getElementById('dv-image-el'); return i && i.complete; }); await close(); if (i === 0 || i === Math.min(REPEAT, 6) - 1) cycI.push({ cycle: i + 1, ...(await heap()), ...(await read()) }); }
    V.cycles_big_image = { baseline: hi0, samples: cycI };
    // التبديل السريع: PDF كبير ثم PDF آخر فورًا ثم صورة
    await close(); await reset();
    await pg.evaluate(([c, a, b]) => { Viewer.open(c, a); Viewer.open(c, b); }, [CODE, F('text-A.pdf'), F('text-B.pdf')]); await sleep(4000);
    V.rapid_switch_A_to_B = await pg.evaluate(() => ({ title: document.querySelector('#dv-overlay .dv-filename, #dv-overlay [id*=filename]') ? document.querySelector('#dv-overlay .dv-filename, #dv-overlay [id*=filename]').textContent : null, pages: document.querySelectorAll('.dv-pdf-page-wrap').length, textHasA: (document.querySelector('.dv-pdf-pages') || { innerText: '' }).innerText.includes('DOC-A'), textHasB: (document.querySelector('.dv-pdf-pages') || { innerText: '' }).innerText.includes('DOC-B') }));
    await close(); await reset();
    await pg.evaluate(([c, a, b]) => { Viewer.open(c, a); setTimeout(() => Viewer.open(c, b), 30); }, [CODE, F('big.pdf'), F('big-image.jpg')]); await sleep(5000);
    V.rapid_switch_pdf_to_image = await pg.evaluate(() => ({ hasImg: !!document.getElementById('dv-image-el'), hasPdf: !!document.querySelector('.dv-pdf-pages'), pdfWraps: document.querySelectorAll('.dv-pdf-page-wrap').length, filename: (document.querySelector('#dv-overlay .dv-filename') || {}).textContent || null }));
    V.rapid_switch_errors = errs.slice(0, 5);
    // تكبير سريع
    await close(); await reset(); await openAndWait('text-A.pdf', '.dv-pdf-page-wrap canvas'); await sleep(800);
    await pg.evaluate(() => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes('تكبير') || x.textContent.trim() === '+'); for (let i = 0; i < 6; i++) b && b.click(); });
    await sleep(6000);
    V.rapid_zoom_x6 = await pg.evaluate(() => ({ wraps: document.querySelectorAll('.dv-pdf-page-wrap').length, expected: 40, zoomPct: (document.querySelector('#dv-zoom-pct') || {}).textContent }));
    // إغلاق أثناء الرسم
    await close(); await reset();
    await pg.evaluate(([c, f]) => { Viewer.open(c, f); setTimeout(() => Viewer.close(), 250); }, [CODE, F('big.pdf')]); await sleep(5000);
    V.close_during_render_big_pdf = { ...(await read()), errors: errs.length, errorSamples: errs.slice(0, 3) };
    const hOpen = await heap(); V.after_close_during_render_heap = hOpen;
  }
  if (PART === 'tasks' || PART === 'all') {
    const T = out.tasks; const { PRINT_OPTIONS } = require(path.join(PROJ, 'electron/utils/pdfOptions'));
    const FXN = path.join(PROJ, 'scripts/fixtures/nafs'); const cardBuf = fs.readFileSync(path.join(FXN, 'بطاقة نافس.pdf'));
    const mk = async () => {
      const p = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const e = [];
      p.on('pageerror', (x) => e.push(x.message.slice(0, 160))); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) e.push('console: ' + m.text().slice(0, 160)); });
      await p.exposeFunction('__printPdf', async (html) => { const q = await browser.newPage(); await q.setContent(html); const buf = await q.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline }); await q.close(); return buf.toString('base64'); });
      await p.addInitScript(INIT); await p.addInitScript(() => { window.electronAPI = { printReportToPdf: async (h) => { const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } }; }); // يحاكي جسر الطباعة في Electron بـ Chromium
      await p.goto(base + '/index.html'); await p.waitForFunction(() => typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(800);
      return { p, e };
    };
    const rd = (p) => p.evaluate(() => ({ longtasks: window.__lt.length, longtaskMaxMs: Math.round(Math.max(0, ...window.__lt)), longtaskTotalMs: Math.round(window.__lt.reduce((a, b) => a + b, 0)), lagMaxMs: Math.round(window.__lag.max) }));
    const rs = (p) => p.evaluate(() => { window.__lt.length = 0; window.__lag.max = 0; });
    // نافس
    { const { p, e } = await mk(); const ph = {};
      await p.evaluate(() => showNafs()); await p.waitForFunction(() => typeof NafsView !== 'undefined' && document.getElementById('nafs-view').classList.contains('active') && !document.querySelector('#nafs-view .an-loading')); await sleep(300);
      await rs(p); let t = Date.now();
      await p.setInputFiles('#nf-file-card', { name: 'بطاقة نافس.pdf', mimeType: 'application/pdf', buffer: cardBuf });
      await p.waitForFunction(() => !!document.querySelector('#nafs-view .nf-report'), null, { timeout: 120000 }); await p.waitForFunction(() => { const s = NafsView._test.state(); return !s.busy.card; }, null, { timeout: 120000 });
      ph.analysis = { wallMs: Date.now() - t, ...(await rd(p)) };
      await rs(p); t = Date.now(); await p.click('[data-act=preview]'); await p.waitForSelector('#nf-prev iframe'); await sleep(1500); ph.preview = { wallMs: Date.now() - t, ...(await rd(p)) };
      await p.keyboard.press('Escape'); await sleep(300);
      await rs(p); t = Date.now(); const dl = p.waitForEvent('download', { timeout: 60000 });
      try { await p.evaluate(() => document.getElementById('nf-rep-pdf').click()); await dl; await p.waitForFunction(() => /✅/.test((document.querySelector('#nafs-view [data-expstatus]') || { textContent: '' }).textContent), null, { timeout: 60000 }); ph.pdfExport = { wallMs: Date.now() - t, ...(await rd(p)) }; }
      catch (x) { dl.catch(() => {}); ph.pdfExport = { failed: String(x.message).slice(0, 120), status: await p.evaluate(() => (document.querySelector('#nafs-view [data-expstatus]') || { textContent: '' }).textContent), prevOpen: await p.evaluate(() => !!document.querySelector('#nf-prev iframe')), ...(await rd(p)) }; }
      T.nafs = { phases: ph, errors: e.slice(0, 3) }; await p.close(); }
    // العرض القيادي (PowerPoint) من التحليل
    { const model = JSON.parse(fs.readFileSync(path.join(PROJ, 'scripts/fixtures/model-full.json'), 'utf8'));
      const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
      await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
      await fetch(base + '/api/evaluation', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13 }, analysis: model.resp.analysis, crops: {} }) });
      const { p, e } = await mk(); const times = [];
      await p.evaluate(() => showAnalysis()); await p.waitForSelector('#an-exp-btn', { timeout: 30000 }); await sleep(500);
      for (let i = 0; i < Math.min(REPEAT, 3); i++) { await rs(p); const t = Date.now(); const dl = p.waitForEvent('download', { timeout: 120000 }); await p.click('#an-exp-btn'); const d = await dl; await p.waitForFunction(() => /تم إنشاء العرض/.test(document.getElementById('an-exp-status').textContent), null, { timeout: 120000 }); times.push({ wallMs: Date.now() - t, ...(await rd(p)) }); await sleep(500); }
      T.leadDeckPptx = { runs: times, errors: e.slice(0, 3) }; await p.close(); }
  }
  await browser.close(); server.close();
  const txt = JSON.stringify(out, null, 1); if (process.env.OUT) fs.writeFileSync(process.env.OUT, txt); console.log(txt); process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

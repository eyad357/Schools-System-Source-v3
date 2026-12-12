'use strict';

/**
 * قياس أداء المرحلة 4 (عارض المستندات: التمرير السريع، التكبير المتكرر، التنقل البعيد، التبديل، الاستخدام الطويل)
 * على ملفات ثابتة اصطناعية (make_phase4_fixtures.py) — Chromium عبر Playwright (وليس Electron/Windows).
 *   PROJ=<مسار> REPEAT=5 OUT=<json> [ONLY=open,scroll,zoom,nav,office,switch,cycles] node scripts/perf-phase4-bench.js
 * كل سيناريو يُكرَّر REPEAT مرات ويُسجَّل الوسيط وP95 (وعدد العينات). ذاكرة JS تُقاس عبر CDP بعد GC؛ ذاكرة العملية/GPU لا تُقاس.
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const { spawnSync } = require('child_process');

const PROJ = process.env.PROJ || path.join(__dirname, '..');
const REPEAT = +(process.env.REPEAT || 5);
const ONLY = (process.env.ONLY || 'open,scroll,zoom,nav,office,switch,cycles').split(',');
let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!cand) continue; try { playwright = require(cand); break; } catch (_) { /* التالي */ } }
if (!playwright) { console.log('SKIPPED: playwright غير متوفر'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fx = process.env.FX || path.join(os.tmpdir(), 'p4fx-' + Date.now());
if (!fs.existsSync(path.join(fx, 'multi.xlsx'))) {
  const g = spawnSync('python3', [path.join(__dirname, 'tools', 'make_phase4_fixtures.py'), fx], { encoding: 'utf8' });
  if (g.status !== 0) { console.log('SKIPPED: تعذّر توليد الملفات:', (g.stderr || '').slice(-300)); process.exit(0); }
}

const sorted = (a) => [...a].sort((x, y) => x - y);
const med = (a) => { const s = sorted(a); return s.length ? s[Math.floor((s.length - 1) / 2) + (s.length % 2 === 0 ? 0 : 0)] : null; };
const p95 = (a) => { const s = sorted(a); return s.length ? s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)] : null; };
const R = (x) => (x == null ? null : Math.round(x * 10) / 10);
const stat = (a) => ({ n: a.length, median: R(med(a)), p95: R(p95(a)), max: R(Math.max(...a)) });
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
  const out = { proj: PROJ, repeat: REPEAT, env: 'Chromium (Playwright) على Linux — اصطناعي، ليس Electron/Windows', results: {} };
  const { app, server, base } = await boot();
  await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'قياس', stage: 'متوسط', admin_name: 'x', school_type: 'gov', setup_done: true }) });
  const ev = require(path.join(PROJ, 'server/services/evidenceService'));
  const CODE = '1-1-1-1'; const folder = ev.folderForCode(app.locals.evidenceRoot, CODE, 'gov');
  const NAMES = ['text-A.pdf', 'text-B.pdf', 'big.pdf', 'scan.pdf', 'big-image.jpg', 'long.docx', 'multi.xlsx', 'video-deck.pptx', 'clip.webm', 'sound.ogg'];
  for (const f of NAMES) fs.copyFileSync(path.join(fx, f), path.join(folder, f));
  const browser = await playwright.chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text().slice(0, 160)); });
  await pg.addInitScript(INIT);
  await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}}\n' + body }); });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(1200);
  const cdp = await pg.context().newCDPSession(pg); await cdp.send('Performance.enable');
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await sleep(150); await cdp.send('HeapProfiler.collectGarbage'); const m = (await cdp.send('Performance.getMetrics')).metrics; const g = (n) => (m.find((x) => x.name === n) || {}).value; return { heapMB: +(g('JSHeapUsedSize') / 1048576).toFixed(2), nodes: g('Nodes'), listeners: g('JSEventListeners') }; };
  const files = (await (await fetch(base + '/api/files/' + CODE)).json()).files; const F = (n) => files.find((f) => f.name === n);
  await pg.evaluate(() => {
    window.__rc = 0; const o = PDFEngine.renderPageToCanvas; PDFEngine.renderPageToCanvas = function () { window.__rc++; return o.apply(this, arguments); };
    window.__qs = () => { const cs = [...document.querySelectorAll('#dv-overlay .dv-pdf-page-wrap canvas')]; return { canv: cs.length, canvMB: Math.round(cs.reduce((a, c) => a + c.width * c.height * 4, 0) / 1048576), wraps: document.querySelectorAll('#dv-overlay .dv-pdf-page-wrap').length, allCanv: document.querySelectorAll('canvas').length }; };
    window.__visWrap = () => { const c = document.querySelector('#dv-overlay .dv-content'); const r = c.getBoundingClientRect(); const mid = r.top + r.height / 2; let best = null, bd = 1e9; document.querySelectorAll('#dv-overlay .dv-pdf-page-wrap').forEach((x) => { const b = x.getBoundingClientRect(); const d = mid < b.top ? b.top - mid : mid > b.bottom ? mid - b.bottom : 0; if (d < bd) { bd = d; best = x; } }); return best; };
    window.__visReady = () => { const w = window.__visWrap(); return !!(w && w.querySelector('canvas')); };
  });
  const reset = async () => { errs.length = 0; await pg.evaluate(() => { window.__rc = 0; window.__lt.length = 0; window.__lag.max = 0; }); };
  const read = () => pg.evaluate(() => ({ renders: window.__rc, lt: window.__lt.length, ltMax: Math.round(Math.max(0, ...window.__lt)), ltTotal: Math.round(window.__lt.reduce((a, b) => a + b, 0)), lag: Math.round(window.__lag.max), blobs: window.__live.size, ...window.__qs() }));
  const OPENSEL = { pdf: '#dv-overlay .dv-pdf-page-wrap canvas', docx: '#dv-office-doc', xlsx: '#dv-overlay table.dv-table', pptx: '#dv-slide-mount *', img: '#dv-image-el', av: '#dv-overlay video, #dv-overlay audio' };
  const kindOf = (n) => (/\.pdf$/.test(n) ? 'pdf' : /\.docx$/.test(n) ? 'docx' : /\.xlsx$/.test(n) ? 'xlsx' : /\.pptx$/.test(n) ? 'pptx' : /\.jpg$/.test(n) ? 'img' : 'av');
  const openAndWait = async (name, timeout = 60000) => { const t = Date.now(); await pg.evaluate(([c, f]) => Viewer.open(c, f), [CODE, F(name)]); await pg.waitForFunction((s) => !!document.querySelector(s), OPENSEL[kindOf(name)], { timeout }); return Date.now() - t; };
  const close = async () => { await pg.evaluate(() => Viewer.close()); await sleep(300); };
  const btn = (title) => pg.evaluate((t) => !![...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes(t)), title);
  const clickTimed = (title) => pg.evaluate(async (t) => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes(t)); const t0 = performance.now(); b.click(); const sync = performance.now() - t0; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return { sync, frame: performance.now() - t0 }; }, title);
  const waitVisReady = async (timeout = 30000) => { const t = Date.now(); await pg.waitForFunction(() => window.__visReady(), null, { timeout, polling: 16 }); return Date.now() - t; };
  const flick = (ms, toFrac = 1) => pg.evaluate(([ms, f]) => new Promise((res) => { const c = document.querySelector('#dv-overlay .dv-content'); const max = (c.scrollHeight - c.clientHeight) * f; const t0 = performance.now(); (function step() { const k = Math.min(1, (performance.now() - t0) / ms); c.scrollTop = max * k; if (k < 1) requestAnimationFrame(step); else res(); })(); }), [ms, toFrac]);
  const R_ = out.results;

  if (ONLY.includes('open')) {
    const O = R_.open = {};
    for (const name of NAMES) {
      const times = [], lts = [], lags = [], nodes = []; let last = null;
      for (let i = 0; i < REPEAT; i++) { await close(); await reset(); const ms = await openAndWait(name); times.push(ms); await sleep(name === 'big.pdf' ? 2500 : 1200); last = await read(); lts.push(last.ltMax); lags.push(last.lag); }
      O[name] = { firstContentMs: stat(times), longtaskMaxMs: stat(lts), lagMaxMs: stat(lags), renders: last.renders, canvases: last.allCanv, errors: errs.slice(0, 3) };
    }
    await close();
  }
  if (ONLY.includes('scroll')) {
    const S = R_.scroll = {};
    for (const [key, name, ms] of [['big200_flick_1s', 'big.pdf', 1000], ['big200_flick_4s', 'big.pdf', 4000], ['text40_flick_1s', 'text-A.pdf', 1000]]) {
      const settle = [], rend = [], canv = [], canvMB = [], ltm = [], lag = [];
      for (let i = 0; i < REPEAT; i++) {
        await close(); await openAndWait(name); await sleep(1500); await reset();
        await flick(ms); const t0 = Date.now(); const s = await waitVisReady(); settle.push(s);
        await sleep(1500); const r = await read(); rend.push(r.renders); canv.push(r.canv); canvMB.push(r.canvMB); ltm.push(r.ltMax); lag.push(r.lag);
        await flick(ms, 0); await waitVisReady(); // العودة للأعلى
      }
      S[key] = { settleAfterStopMs: stat(settle), renders: stat(rend), canvasesAlive: stat(canv), canvasMB: stat(canvMB), longtaskMaxMs: stat(ltm), lagMaxMs: stat(lag), errors: errs.slice(0, 3) };
    }
    await close();
  }
  if (ONLY.includes('zoom')) {
    const Z = R_.zoom = {};
    for (const [key, name, n, gap] of [['text40_x8_120ms', 'text-A.pdf', 8, 120], ['big200_x8_120ms', 'big.pdf', 8, 120], ['big200_x6_burst0ms', 'big.pdf', 6, 0]]) {
      const sync = [], frame = [], settle = [], rend = [], ltm = [], ltt = [], lag = [], wr = [];
      for (let i = 0; i < REPEAT; i++) {
        await close(); await openAndWait(name); await sleep(1500); await reset();
        for (let k = 0; k < n; k++) { const c = await clickTimed('تكبير'); sync.push(c.sync); frame.push(c.frame); if (gap) await sleep(gap); }
        const t = Date.now(); await pg.waitForFunction(() => window.__visReady() && window.__qs().wraps >= 40, null, { timeout: 60000, polling: 16 }); settle.push(Date.now() - t);
        await sleep(1200); const r = await read(); rend.push(r.renders); ltm.push(r.ltMax); ltt.push(r.ltTotal); lag.push(r.lag); wr.push(r.wraps);
        for (let k = 0; k < n; k++) { const c = await clickTimed('تصغير'); sync.push(c.sync); frame.push(c.frame); if (gap) await sleep(gap); }
        await sleep(800);
      }
      Z[key] = { clickSyncMs: stat(sync), clickToFrameMs: stat(frame), settleAfterLastClickMs: stat(settle), rendersPerRun: stat(rend), longtaskMaxMs: stat(ltm), longtaskTotalMs: stat(ltt), lagMaxMs: stat(lag), wraps: stat(wr), errors: errs.slice(0, 3) };
    }
    await close();
  }
  if (ONLY.includes('nav')) {
    const N = R_.nav = {}; const lat = [], rend = [], ltm = [], canv = [];
    await close(); await openAndWait('big.pdf'); await sleep(1500);
    for (let i = 0; i < REPEAT; i++) for (const target of [150, 5, 190, 100]) {
      await reset();
      await pg.evaluate((t) => { const inp = document.getElementById('dv-page-input'); inp.value = t; inp.dispatchEvent(new Event('change')); }, target);
      const t0 = Date.now(); await pg.waitForFunction((t) => { const w = document.querySelector('#dv-overlay .dv-pdf-page-wrap[data-page-num="' + t + '"]'); return w && w.querySelector('canvas') && Math.abs(w.getBoundingClientRect().top - document.querySelector('#dv-overlay .dv-content').getBoundingClientRect().top) < 60; }, target, { timeout: 30000, polling: 16 }); lat.push(Date.now() - t0);
      await sleep(600); const r = await read(); rend.push(r.renders); ltm.push(r.ltMax); canv.push(r.canv);
    }
    N.big200_jump = { toTargetRenderedMs: stat(lat), rendersPerJump: stat(rend), longtaskMaxMs: stat(ltm), canvasesAlive: stat(canv), errors: errs.slice(0, 3) };
    await close();
  }
  if (ONLY.includes('office')) {
    const W = R_.office = {};
    { const lat = [], fr = [], ltm = [], ltt = [];
      for (let i = 0; i < REPEAT; i++) { await close(); await openAndWait('long.docx'); await sleep(800); await reset(); for (let k = 0; k < 6; k++) { const c = await clickTimed('تكبير'); lat.push(c.sync); fr.push(c.frame); await sleep(100); } for (let k = 0; k < 6; k++) { const c = await clickTimed('تصغير'); lat.push(c.sync); fr.push(c.frame); await sleep(100); } { const rr = await read(); ltm.push(rr.ltMax); ltt.push(rr.ltTotal); }
        await pg.evaluate(() => new Promise((res) => { const c = document.querySelector('#dv-overlay .dv-content'); const t0 = performance.now(); (function s() { const k = Math.min(1, (performance.now() - t0) / 1000); c.scrollTop = (c.scrollHeight - c.clientHeight) * k; k < 1 ? requestAnimationFrame(s) : res(); })(); })); }
      W.docx_zoom12 = { clickSyncMs: stat(lat), clickToFrameMs: stat(fr), longtaskMaxMs: stat(ltm), longtaskTotalMs: stat(ltt), docNodes: await pg.evaluate(() => document.querySelectorAll('#dv-office-doc *').length), lagAfterScrollMs: (await read()).lag }; }
    { const ltt = [], ltm = [], fin = [];
      for (let i = 0; i < REPEAT; i++) { await close(); await openAndWait('long.docx'); await sleep(800); await reset();
        const t = await pg.evaluate(async () => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes('تكبير')); const t0 = performance.now(); for (let k = 0; k < 8; k++) { b.click(); await new Promise((r) => setTimeout(r, 30)); } await new Promise((r) => setTimeout(r, 900)); return { fs: document.getElementById('dv-office-doc').style.fontSize, pct: document.getElementById('dv-zoom-pct').textContent }; });
        const rr = await read(); ltt.push(rr.ltTotal); ltm.push(rr.ltMax); fin.push(t.pct + '/' + t.fs); }
      W.docx_zoom_burst8_30ms = { longtaskTotalMs: stat(ltt), longtaskMaxMs: stat(ltm), finalZoomAndFont: fin[0] }; }
    { const fr = [], sy = [], ltm = [], rows = [];
      for (let i = 0; i < REPEAT; i++) { await close(); await openAndWait('multi.xlsx'); await sleep(800); await reset();
        for (let k = 1; k < 6; k++) { const r = await pg.evaluate(async (k) => { const tabs = [...document.querySelectorAll('#dv-sheet-tabs .dv-sheet-tab')]; const cell = () => { const r = document.querySelector('#dv-table-wrap tr:nth-child(2)'); return r ? [...r.querySelectorAll('td')].slice(1, 5).map((x) => x.textContent).join('|') : ''; }; const was = cell(); const t0 = performance.now(); tabs[k].click(); const sync = performance.now() - t0; while (cell() === was || cell() === '') await new Promise((r) => requestAnimationFrame(r)); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return { sync, frame: performance.now() - t0, rows: document.querySelectorAll('#dv-table-wrap tr').length }; }, k); sy.push(r.sync); fr.push(r.frame); rows.push(r.rows); await sleep(200); }
        ltm.push((await read()).ltMax); }
      W.xlsx_tab_switch = { clickSyncMs: stat(sy), clickToFrameMs: stat(fr), longtaskMaxMs: stat(ltm), rowsPerSheet: rows[0] }; }
    await close();
  }
  if (ONLY.includes('switch')) {
    const X = R_.switch = {}; const seq = ['big.pdf', 'long.docx', 'multi.xlsx', 'video-deck.pptx', 'clip.webm', 'big-image.jpg', 'text-B.pdf'];
    const okRuns = [], errsAll = [], bad = []; const ltm = [], finalMs = [];
    for (let i = 0; i < REPEAT; i++) {
      await close(); await reset();
      await pg.evaluate(([c, fs]) => { window.__t0 = performance.now(); fs.forEach((f, k) => setTimeout(() => Viewer.open(c, f), k * 40)); }, [CODE, seq.map(F)]);
      try { await pg.waitForFunction(() => ((document.querySelector('#dv-overlay .dv-filename') || {}).textContent === 'text-B.pdf') && document.querySelectorAll('.dv-pdf-page-wrap').length === 12, null, { timeout: 25000, polling: 20 }); finalMs.push(await pg.evaluate(() => Math.round(performance.now() - window.__t0))); } catch (_) { /* يُسجَّل كإخفاق أدناه */ }
      await sleep(2500);
      const st = await pg.evaluate(() => ({ title: (document.querySelector('#dv-overlay .dv-filename') || {}).textContent, pdf: document.querySelectorAll('.dv-pdf-page-wrap').length, doc: !!document.getElementById('dv-office-doc'), tbl: !!document.querySelector('#dv-overlay table.dv-table'), slides: !!document.getElementById('dv-slide-mount'), vid: document.querySelectorAll('#dv-overlay video').length, img: !!document.getElementById('dv-image-el'), hasBigText: ((document.querySelector('.dv-pdf-pages') || { innerText: '' }).innerText || '').includes('BIG') }));
      const good = st.title === 'text-B.pdf' && st.pdf === 12 && !st.doc && !st.tbl && !st.slides && st.vid === 0 && !st.img && !st.hasBigText; okRuns.push(good); if (!good) bad.push(st); ltm.push((await read()).ltMax); errsAll.push(...errs);
    }
    X.seven_files_40ms_apart = { lastFileShownAfterMs: finalMs.length ? stat(finalMs) : null, failures: bad.slice(0, 3), runsOk: okRuns.filter(Boolean).length + '/' + okRuns.length, longtaskMaxMs: stat(ltm), errors: errsAll.slice(0, 4) };
    await close();
  }
  if (ONLY.includes('cycles')) {
    const C = R_.cycles = {}; const seq = (process.env.CYC_SEQ || 'text-A.pdf,long.docx,multi.xlsx,video-deck.pptx,clip.webm,big-image.jpg,sound.ogg,scan.pdf').split(','); const REPS = +(process.env.CYC_REPS || 5);
    await close(); await reset(); await pg.evaluate(() => Viewer.open('1-1-1-1', null)).catch(() => {}); await close();
    const h0 = await heap(); const samples = [{ cycle: 0, ...h0 }]; const total = REPS * seq.length;
    for (let i = 1; i <= total; i++) { const n = seq[(i - 1) % seq.length]; await openAndWait(n); await sleep(350); await close(); if (i % seq.length === 0 || i === total) { await sleep(200); samples.push({ cycle: i, ...(await heap()), ...(await pg.evaluate(() => ({ canv: document.querySelectorAll('canvas').length, media: document.querySelectorAll('video,audio').length, blobs: window.__live.size }))) }); } }
    C.mixed_cycles = { opens: total, samples, errors: errs.slice(0, 4) };
  }
  out.jsErrors = errs.slice(0, 6);
  console.log(JSON.stringify(out, null, 1)); if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
  await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

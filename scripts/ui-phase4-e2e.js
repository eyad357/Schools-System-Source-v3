'use strict';

/**
 * اختبار واجهة المرحلة 4 (عارض المستندات: جدولة الرسم، تحرير الصفحات البعيدة، دمج التكبير، Excel كسول، لا بقايا بعد الإغلاق) — Chromium عبر Playwright.
 *   node scripts/ui-phase4-e2e.js      (يولّد ملفات اصطناعية في مجلد مؤقت؛ لا يكتب داخل المشروع)
 * لا يُغني عن تجربة Electron/Windows.
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');
const { spawnSync } = require('child_process');

let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!cand) continue; try { playwright = require(cand); break; } catch (_) { /* التالي */ } }
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة.'); process.exit(0); }
const fx = path.join(os.tmpdir(), 'p4e2e-fx-' + Date.now());
const g = spawnSync('python3', [path.join(__dirname, 'tools', 'make_phase4_fixtures.py'), fx], { encoding: 'utf8' });
if (g.status !== 0) { console.log('SKIPPED: تعذّر توليد الملفات (reportlab/Pillow/numpy/python-docx/openpyxl/python-pptx/ffmpeg):', (g.stderr || '').slice(-200)); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const ud = path.join(os.tmpdir(), 'p4e-ud-' + tag), dc = path.join(os.tmpdir(), 'p4e-docs-' + tag);
  fs.mkdirSync(ud, { recursive: true }); fs.mkdirSync(dc, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = dc;
  const fe = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? ud : n === 'documents' ? dc : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {}, getAppPath: () => path.join(__dirname, '..') }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
  const o = Module._load; Module._load = function (r, p, m) { if (r === 'electron') return fe; return o.call(this, r, p, m); };
  const { createApp } = require('../server/app'); const app = await createApp();
  const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: 'http://127.0.0.1:' + server.address().port };
}

(async () => {
  const { app, server, base } = await boot();
  await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'اختبار', stage: 'متوسط', admin_name: 'x', school_type: 'gov', setup_done: true }) });
  const ev = require('../server/services/evidenceService'); const CODE = '1-1-1-1'; const folder = ev.folderForCode(app.locals.evidenceRoot, CODE, 'gov');
  const NAMES = ['text-A.pdf', 'text-B.pdf', 'big.pdf', 'scan.pdf', 'big-image.jpg', 'long.docx', 'multi.xlsx', 'video-deck.pptx', 'clip.webm', 'sound.ogg'];
  for (const f of NAMES) fs.copyFileSync(path.join(fx, f), path.join(folder, f));
  const browser = await playwright.chromium.launch({ args: ['--js-flags=--expose-gc', '--enable-precise-memory-info', '--autoplay-policy=no-user-gesture-required'] }); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 3).join(' | ')); } }
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } }); const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); pg.on('console', (m) => { if (['error'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errs.push(m.type() + ': ' + m.text().slice(0, 160)); });
  const reqErr = []; pg.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test((r.failure() || {}).errorText || '')) reqErr.push(r.url().slice(0, 100)); });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
    window.__live = new Set(); const c = URL.createObjectURL, r = URL.revokeObjectURL;
    URL.createObjectURL = function (o) { const u = c.apply(URL, arguments); window.__live.add(u); return u; };
    URL.revokeObjectURL = function (u) { window.__live.delete(u); return r.apply(URL, arguments); };
    window.__printed = 0; window.print = () => { window.__printed++; window.__printImgs = document.querySelectorAll('#dv-print-root img').length; };
    window.__rc = 0;
  });
  await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}}\n' + body }); });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(1000);
  await pg.evaluate(() => { const o = PDFEngine.renderPageToCanvas; PDFEngine.renderPageToCanvas = function () { window.__rc++; return o.apply(this, arguments); }; });
  const FL = (await (await fetch(base + '/api/files/' + CODE)).json()).files; const F = (n) => FL.find((f) => f.name === n);
  const cdp = await pg.context().newCDPSession(pg);
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await sleep(150); await cdp.send('HeapProfiler.collectGarbage'); const m = (await cdp.send('Performance.getMetrics')).metrics; return +((m.find((x) => x.name === 'JSHeapUsedSize') || {}).value / 1048576).toFixed(2); };
  await cdp.send('Performance.enable');
  const open = (n) => pg.evaluate(([c, f]) => Viewer.open(c, f), [CODE, F(n)]);
  const close = async () => { await pg.evaluate(() => Viewer.close()); await sleep(300); };
  const cnt = (sel) => pg.evaluate((s) => document.querySelectorAll(s).length, sel);
  const waitPdf = () => pg.waitForFunction(() => !!document.querySelector('#dv-overlay .dv-pdf-page-wrap canvas'), null, { timeout: 30000 });
  const visReady = () => pg.waitForFunction(() => { const c = document.querySelector('#dv-overlay .dv-content'); const r = c.getBoundingClientRect(), mid = r.top + r.height / 2; let best = null, bd = 1e9; document.querySelectorAll('#dv-overlay .dv-pdf-page-wrap').forEach((x) => { const b = x.getBoundingClientRect(); const d = mid < b.top ? b.top - mid : mid > b.bottom ? mid - b.bottom : 0; if (d < bd) { bd = d; best = x; } }); return !!(best && best.querySelector('canvas')); }, null, { timeout: 30000, polling: 16 });
  const flick = (ms, f = 1) => pg.evaluate(([ms, f]) => new Promise((res) => { const c = document.querySelector('#dv-overlay .dv-content'); const max = (c.scrollHeight - c.clientHeight) * f; const t0 = performance.now(); (function s() { const k = Math.min(1, (performance.now() - t0) / ms); c.scrollTop = max * k; k < 1 ? requestAnimationFrame(s) : res(); })(); }), [ms, f]);
  const clickBtn = (title, n = 1, gap = 0) => pg.evaluate(async ([t, n, gap]) => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes(t)); for (let i = 0; i < n; i++) { b.click(); if (gap) await new Promise((r) => setTimeout(r, gap)); } }, [title, n, gap]);
  const live = () => pg.evaluate(() => { const cs = [...document.querySelectorAll('#dv-overlay .dv-pdf-page-wrap canvas')]; return { n: cs.length, mb: Math.round(cs.reduce((a, c) => a + c.width * c.height * 4, 0) / 1048576) }; });
  const nonBlank = () => pg.evaluate(() => { const c = document.querySelector('#dv-overlay .dv-pdf-page-wrap canvas'); if (!c) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(c.height, 400)).data; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) return true; return false; });

  console.log('PDF: جدولة الرسم وتحرير الصفحات البعيدة');
  await check('تمرير سريع عبر 200 صفحة ⇒ تظهر الصفحة الحالية، وعدد الصفحات الحية محدود (لا تراكم)، ولا أخطاء', async () => {
    errs.length = 0; await open('big.pdf'); await waitPdf(); await sleep(800);
    await pg.evaluate(() => { window.__rc = 0; }); await flick(1200); await visReady(); await sleep(1200);
    const l = await live(); const rc = await pg.evaluate(() => window.__rc);
    console.log('     (حية:', l.n, '— MB:', l.mb, '— استدعاءات الرسم أثناء التمرير:', rc, ')');
    assert.ok(l.n >= 1 && l.n <= 40, 'حية ' + l.n); assert.ok(rc < 80, 'رسم ' + rc + ' صفحة أثناء تمرير سريع'); assert.deepStrictEqual(errs, [], errs.join('|'));
  });
  await check('العودة إلى أول المستند بعد التحرير ⇒ الصفحة تُعاد وفيها محتوى فعلي (ليست فارغة)', async () => {
    await flick(1200, 0); await visReady(); await sleep(600); assert.ok(await nonBlank(), 'canvas فارغة');
  });
  await check('ميزانية بكسلات صغيرة (اختبارًا): تمرير عبر المستند ⇒ يُحرَّر البعيد ويبقى القريب مرسومًا', async () => {
    await close(); await pg.evaluate(() => { window.__PDF_LIVE_BUDGET_MB = 12; });
    await open('big.pdf'); await waitPdf(); await sleep(600); await flick(1000, 0.5); await visReady(); await sleep(1500);
    const l = await live(); console.log('     (حية:', l.n, 'MB:', l.mb, ')'); assert.ok(l.n <= 6, 'حية ' + l.n); assert.ok(l.n >= 1);
  });
  await check('الطباعة تُقفل التحرير: كل صفحات المستند تُرسم وتُدرج في الطباعة حتى مع ميزانية صغيرة', async () => {
    await close(); await open('text-A.pdf'); await waitPdf(); await sleep(500); // 40 صفحة × ~3.5MB > 12MB
    await pg.evaluate(() => { window.__printed = 0; window.__printImgs = 0; });
    await clickBtn('طباعة المستند'); await pg.waitForFunction(() => window.__printed > 0, null, { timeout: 60000 });
    const imgs = await pg.evaluate(() => window.__printImgs); assert.strictEqual(imgs, 40, 'صفحات في الطباعة: ' + imgs);
    await sleep(900); await pg.evaluate(() => { window.__PDF_LIVE_BUDGET_MB = 0; delete window.__PDF_LIVE_BUDGET_MB; });
  });

  console.log('PDF: التكبير المتكرر والتنقل البعيد');
  await check('10 نقرات تكبير متتالية (30ms) ⇒ النسبة تتحدّث فورًا، وإعادة بناء واحدة أخيرة، والعدد الصحيح للصفحات، والصفحة الظاهرة مرسومة', async () => {
    await close(); await open('big.pdf'); await waitPdf(); await sleep(800); await pg.evaluate(() => { window.__rc = 0; });
    const p0 = parseInt(await pg.evaluate(() => document.getElementById('dv-zoom-pct').textContent), 10); /* الوضع الافتراضي الآن: ملاءمة العرض لا 100% */ await clickBtn('تكبير', 10, 30); const pct = await pg.evaluate(() => document.getElementById('dv-zoom-pct').textContent); assert.strictEqual(pct, Math.min(400, p0 + 150) + '%', pct + ' from ' + p0);
    await pg.waitForFunction(() => document.querySelectorAll('#dv-overlay .dv-pdf-page-wrap').length === 200, null, { timeout: 30000 }); await visReady(); await sleep(1200);
    const rc = await pg.evaluate(() => window.__rc); console.log('     (استدعاءات الرسم:', rc, ')'); assert.ok(rc <= 14, 'رسم ' + rc);
    const w = await pg.evaluate(() => document.querySelector('#dv-overlay .dv-pdf-page-wrap').getBoundingClientRect().width); assert.ok(w > 1300, 'عرض الصفحة بعد التكبير ' + w);
  });
  await check('التصغير ثم إعادة الضبط ⇒ يعود 100% وتُرسم الصفحة الظاهرة', async () => {
    await clickBtn('إعادة الضبط'); await sleep(700); await visReady(); const pct = await pg.evaluate(() => document.getElementById('dv-zoom-pct').textContent); assert.strictEqual(pct, '100%');
  });
  await check('القفز إلى صفحة بعيدة (150 ثم 5 ثم 190) ⇒ تُرسم الصفحة الهدف ويتحدّث العدّاد', async () => {
    for (const t of [150, 5, 190]) {
      await pg.evaluate((t) => { const i = document.getElementById('dv-page-input'); i.value = t; i.dispatchEvent(new Event('change')); }, t);
      await pg.waitForFunction((t) => { const w = document.querySelector('#dv-overlay .dv-pdf-page-wrap[data-page-num="' + t + '"]'); return !!(w && w.querySelector('canvas')); }, t, { timeout: 20000, polling: 20 });
      await sleep(900); const v = await pg.evaluate(() => document.getElementById('dv-page-input').value); assert.strictEqual(String(v), String(t));
    }
  });
  await check('تدوير الصفحات بعد التمرير ⇒ يعمل ويُعاد الرسم دون أخطاء', async () => {
    errs.length = 0; await clickBtn('تدوير'); await sleep(900); await visReady(); assert.deepStrictEqual(errs, [], errs.join('|'));
  });
  await check('مصغرات الشريط الجانبي لا تُلغى بتكبير أثناء رسمها (تظهر مصغرات بعد التكبير)', async () => {
    await close(); await open('big.pdf'); await waitPdf(); await pg.evaluate(() => { [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => x.textContent.includes('الصور المصغّرة')).click(); });
    await clickBtn('تكبير', 3, 20); await sleep(2500); assert.ok((await cnt('#dv-overlay .dv-thumb canvas')) >= 3, 'مصغرات: ' + (await cnt('#dv-overlay .dv-thumb canvas')));
  });

  console.log('Excel / Word');
  await check('Excel متعدد الأوراق: يظهر الجدول سريعًا، تكتمل كل الصفوف، الأوراق الست، التبديل يعرض بيانات الورقة الصحيحة', async () => {
    await close(); const t0 = Date.now(); await open('multi.xlsx'); await pg.waitForFunction(() => document.querySelectorAll('#dv-overlay table.dv-table tr').length > 0, null, { timeout: 30000 }); const first = Date.now() - t0;
    console.log('     (ظهور أول الصفوف:', first, 'ms)'); assert.ok(first < 4000, 'بطيء ' + first);
    assert.strictEqual(await cnt('#dv-sheet-tabs .dv-sheet-tab'), 6);
    await pg.waitForFunction(() => document.querySelectorAll('#dv-table-wrap tr').length === 3001, null, { timeout: 30000 });
    const a = await pg.evaluate(() => document.querySelector('#dv-table-wrap tr:nth-child(2) td:nth-child(2)').textContent + '|' + document.querySelector('#dv-table-wrap tr:nth-child(3000) td:nth-child(3)').textContent);
    await pg.evaluate(() => document.querySelectorAll('#dv-sheet-tabs .dv-sheet-tab')[3].click());
    await pg.waitForFunction((a) => { const r = document.querySelector('#dv-table-wrap tr:nth-child(2) td:nth-child(2)'); return r && r.textContent + '|' + (document.querySelector('#dv-table-wrap tr:nth-child(3000) td:nth-child(3)') || { textContent: '' }).textContent !== a && document.querySelectorAll('#dv-table-wrap tr').length === 3001; }, a, { timeout: 30000 });
    const b = await pg.evaluate(() => document.querySelector('#dv-table-wrap tr:nth-child(2) td:nth-child(2)').textContent + '|' + document.querySelector('#dv-table-wrap tr:nth-child(3000) td:nth-child(3)').textContent);
    assert.notStrictEqual(a, b, 'الورقتان تعرضان البيانات نفسها'); assert.strictEqual(await pg.evaluate(() => document.querySelector('#dv-sheet-tabs .dv-sheet-tab.active').textContent), 'جدول 4');
    await pg.evaluate(() => document.querySelectorAll('#dv-sheet-tabs .dv-sheet-tab')[0].click()); await pg.waitForFunction((b) => { const r = document.querySelector('#dv-table-wrap tr:nth-child(2) td:nth-child(2)'); return r && r.textContent + '|' + (document.querySelector('#dv-table-wrap tr:nth-child(3000) td:nth-child(3)') || { textContent: '' }).textContent !== b && document.querySelectorAll('#dv-table-wrap tr').length === 3001; }, b, { timeout: 30000 });
    const a2 = await pg.evaluate(() => document.querySelector('#dv-table-wrap tr:nth-child(2) td:nth-child(2)').textContent + '|' + document.querySelector('#dv-table-wrap tr:nth-child(3000) td:nth-child(3)').textContent); assert.strictEqual(a2, a, 'العودة للورقة الأولى تعرض البيانات نفسها');
  });
  await check('البحث في Excel قبل اكتمال الدفعات يجد نصًا من آخر الصفوف (flush)', async () => {
    await close(); await open('multi.xlsx'); await pg.waitForFunction(() => document.querySelectorAll('#dv-overlay table.dv-table tr').length > 0, null, { timeout: 30000 });
    await pg.waitForFunction(() => document.querySelectorAll('#dv-table-wrap tr').length === 3001, null, { timeout: 30000 });
    const needle = await pg.evaluate(() => document.querySelector('#dv-table-wrap tr:nth-child(3001) td:nth-child(4)').textContent); // ينتمي لآخر صف
    await close(); await open('multi.xlsx'); await pg.waitForFunction(() => document.querySelectorAll('#dv-overlay table.dv-table tr').length > 0, null, { timeout: 30000 });
    const rowsAtSearch = await pg.evaluate((n) => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => x.classList.contains('dv-search-toggle') || (x.title || '').includes('بحث')); b.click(); const i = document.getElementById('dv-search-input'); i.value = n; i.dispatchEvent(new Event('input', { bubbles: true })); return document.querySelectorAll('#dv-table-wrap tr').length; }, needle);
    await sleep(500); const hits = await pg.evaluate(() => document.querySelectorAll('mark.dv-hit').length); console.log('     (صفوف وقت البحث:', rowsAtSearch, '— نتائج:', hits, ')');
    assert.ok(hits >= 1, 'لا نتائج'); assert.strictEqual(rowsAtSearch, 3001, 'لم يكتمل الجدول قبل البحث: ' + rowsAtSearch);
  });
  await check('إغلاق Excel لا يُبقي الجدول في الذاكرة (ذاكرة JS تعود قرب خط الأساس)', async () => {
    await close(); await open('text-B.pdf'); await waitPdf(); await close(); const base0 = await heap();
    await open('multi.xlsx'); await pg.waitForFunction(() => document.querySelectorAll('#dv-table-wrap tr').length === 3001, null, { timeout: 30000 }); const during = await heap(); await close(); const after = await heap();
    console.log('     (خط الأساس', base0, 'MB — أثناء العرض', during, 'MB — بعد الإغلاق', after, 'MB)'); assert.ok(after < base0 + 6, 'بعد الإغلاق ' + after + ' مقابل ' + base0);
  });
  await check('Word طويل: يُفتح، 8 نقرات تكبير متتالية ⇒ النسبة فورًا والحجم النهائي صحيح، ثم تصغير', async () => {
    await open('long.docx'); await pg.waitForSelector('#dv-office-doc', { timeout: 30000 }); await clickBtn('تكبير', 8, 40);
    assert.strictEqual(await pg.evaluate(() => document.getElementById('dv-zoom-pct').textContent), '220%');
    await sleep(700); const fs1 = await pg.evaluate(() => parseFloat(document.getElementById('dv-office-doc').style.fontSize)); assert.ok(Math.abs(fs1 - 0.95 * 2.2) < 0.02, 'حجم الخط ' + fs1);
    await clickBtn('إعادة الضبط'); await sleep(600); assert.ok(Math.abs(parseFloat(await pg.evaluate(() => document.getElementById('dv-office-doc').style.fontSize)) - 0.95) < 0.01);
  });

  console.log('التبديل السريع، الوسائط، لا بقايا بعد الإغلاق');
  await check('فتح 7 أنواع ملفات بفارق 40ms ⇒ آخر ملف فقط يظهر (لا بقايا Excel/Word/PowerPoint/فيديو/صورة)', async () => {
    await close(); errs.length = 0; const seq = ['big.pdf', 'long.docx', 'multi.xlsx', 'video-deck.pptx', 'clip.webm', 'big-image.jpg', 'text-B.pdf'];
    await pg.evaluate(([c, fs]) => { fs.forEach((f, k) => setTimeout(() => Viewer.open(c, f), k * 40)); }, [CODE, seq.map(F)]);
    await pg.waitForFunction(() => ((document.querySelector('#dv-overlay .dv-filename') || {}).textContent === 'text-B.pdf') && document.querySelectorAll('.dv-pdf-page-wrap').length === 12, null, { timeout: 30000 }); await sleep(2500);
    const st = await pg.evaluate(() => ({ doc: !!document.getElementById('dv-office-doc'), tbl: !!document.querySelector('#dv-overlay table.dv-table'), slides: !!document.getElementById('dv-slide-mount'), vid: document.querySelectorAll('#dv-overlay video').length, img: !!document.getElementById('dv-image-el'), big: ((document.querySelector('.dv-pdf-pages') || { innerText: '' }).innerText || '').includes('BIG') }));
    assert.deepStrictEqual(st, { doc: false, tbl: false, slides: false, vid: 0, img: false, big: false }); assert.deepStrictEqual(errs, [], errs.join('|'));
  });
  await check('PowerPoint بفيديو + فيديو وصوت مستقلان: تُفتح وتُغلق دون عناصر وسائط أو Blob متبقية', async () => {
    for (const n of ['video-deck.pptx', 'clip.webm', 'sound.ogg']) {
      await close(); await open(n); await pg.waitForFunction((n) => (n.endsWith('pptx') ? !!document.querySelector('#dv-slide-mount *') : !!document.querySelector('#dv-overlay video, #dv-overlay audio')), n, { timeout: 30000 }); await sleep(600); await close();
      const r = await pg.evaluate(() => ({ media: document.querySelectorAll('#dv-overlay video, #dv-overlay audio').length, blobs: window.__live.size, content: document.querySelector('#dv-overlay .dv-content').children.length })); assert.deepStrictEqual(r, { media: 0, blobs: 0, content: 0 }, n + ' ' + JSON.stringify(r));
    }
  });
  await check('15 دورة فتح/إغلاق مختلطة ⇒ ذاكرة JS مستقرة، لا canvas ولا وسائط ولا Blob', async () => {
    await close(); const seq = ['text-A.pdf', 'long.docx', 'multi.xlsx', 'video-deck.pptx', 'big-image.jpg']; await open('text-B.pdf'); await waitPdf(); await close(); const h0 = await heap();
    for (let i = 0; i < 15; i++) { const n = seq[i % seq.length]; await open(n); await sleep(n.endsWith('xlsx') ? 2500 : 700); await close(); }
    const h1 = await heap(); const r = await pg.evaluate(() => ({ canv: document.querySelectorAll('canvas').length, media: document.querySelectorAll('video,audio').length, blobs: window.__live.size }));
    console.log('     (ذاكرة JS:', h0, '→', h1, 'MB)'); assert.ok(h1 - h0 < 8, 'نمو ' + (h1 - h0)); assert.deepStrictEqual(r, { canv: 0, media: 0, blobs: 0 });
  });
  await check('لا أخطاء JS ولا طلبات فاشلة جديدة في كل ما سبق', async () => { const bad = errs.filter((e) => !/Blocked script|ERR_ABORTED/.test(e)); assert.deepStrictEqual(bad, [], bad.slice(0, 3).join(' | ')); assert.deepStrictEqual(reqErr, [], reqErr.join(',')); });

  await browser.close(); server.close();
  console.log(`\nالنتيجة: ${pass} نجح، ${failN} فشل`);
  try { fs.rmSync(fx, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

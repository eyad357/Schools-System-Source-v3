'use strict';

/**
 * اختبار واجهة (Chromium عبر Playwright) لتحسينات المرحلة 3 في عارض PDF/الصور — ملفات اصطناعية في مجلد مؤقت:
 *   فتح PDF نصي/ممسوح/صورة كبيرة والتنقل | تكبير/تصغير/طباعة/تنزيل | فتح-إغلاق-إعادة فتح | التبديل السريع (لا محتوى سابق)
 *   التكبير السريع (لا صفحات مكررة) | الإغلاق أثناء الرسم (لا أخطاء) | المصغرات الجانبية كسولة | الانتقال بين الأقسام أثناء العرض
 *   رفع ملفات كبيرة نسبيًا مع مراقبة استجابة الواجهة | لا موارد متبقية بعد الإغلاق | لا أخطاء JS جديدة.
 * لا يُغني عن تجربة Electron/Windows. node scripts/ui-phase3-e2e.js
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
const fx = path.join(os.tmpdir(), 'p3e2e-fx-' + Date.now());
const g = spawnSync('python3', [path.join(__dirname, 'tools', 'make_perf_fixtures.py'), fx, '40', '120'], { encoding: 'utf8' });
if (g.status !== 0) { console.log('SKIPPED: تعذّر توليد الملفات (reportlab/Pillow/numpy):', (g.stderr || '').slice(-160)); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const ud = path.join(os.tmpdir(), 'p3e-ud-' + tag), dc = path.join(os.tmpdir(), 'p3e-docs-' + tag);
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
  for (const f of ['text-A.pdf', 'text-B.pdf', 'big.pdf', 'scan.pdf', 'big-image.jpg']) fs.copyFileSync(path.join(fx, f), path.join(folder, f));
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'nafs', 'بطاقة نافس.pdf'), path.join(folder, 'ملف عربي بمسافات.pdf'));
  const browser = await playwright.chromium.launch({ args: ['--js-flags=--expose-gc'] }); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 3).join(' | ')); } }
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }); const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); pg.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errs.push(m.type() + ': ' + m.text().slice(0, 160)); });
  const reqErr = []; pg.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test((r.failure() || {}).errorText || '')) reqErr.push(r.url().slice(0, 100)); });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
    window.__live = new Set(); const c = URL.createObjectURL, r = URL.revokeObjectURL;
    URL.createObjectURL = function (o) { const u = c.apply(URL, arguments); window.__live.add(u); return u; };
    URL.revokeObjectURL = function (u) { window.__live.delete(u); return r.apply(URL, arguments); };
    window.__lag = { max: 0, last: performance.now() }; (function tick() { const n = performance.now(); const d = n - window.__lag.last - 10; if (d > window.__lag.max) window.__lag.max = d; window.__lag.last = n; setTimeout(tick, 10); })();
    window.__printed = 0; window.print = () => { window.__printed++; };
  });
  await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}}\n' + body }); });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(1000);
  const files = () => fetch(base + '/api/files/' + CODE).then((r) => r.json()).then((j) => j.files);
  let FL = await files(); const F = (n) => FL.find((f) => f.name === n);
  const open = (n) => pg.evaluate(([c, f]) => Viewer.open(c, f), [CODE, F(n)]);
  const close = async () => { await pg.evaluate(() => Viewer.close()); await sleep(300); };
  const waitPdf = () => pg.waitForSelector('.dv-pdf-page-wrap canvas', { timeout: 30000 });
  const cnt = (sel) => pg.evaluate((s) => document.querySelectorAll(s).length, sel);

  console.log('1–3) PDF نصي وممسوح وصورة كبيرة + التكبير والطباعة والتنزيل');
  await check('PDF نصي (40 صفحة): يُعرض، العدّاد، والتنقل بين الصفحات، والنص قابل للبحث', async () => {
    await open('text-A.pdf'); await waitPdf(); assert.strictEqual(await cnt('.dv-pdf-page-wrap'), 40);
    await pg.evaluate(() => { document.querySelector('#dv-page-input').value = 7; document.querySelector('#dv-page-input').dispatchEvent(new Event('change')); }); await sleep(1500);
    assert.ok(await pg.evaluate(() => parseInt(document.querySelector('#dv-page-input').value, 10)) >= 6, 'التنقل لصفحة 7');
    assert.ok(await pg.evaluate(() => document.querySelector('.dv-pdf-textlayer') && document.querySelector('.dv-pdf-textlayer').innerText.includes('DOC-A')));
    assert.ok((await cnt('.dv-pdf-page-wrap canvas')) < 40, 'الرسم كسول: ليست كل الصفحات مرسومة');
  });
  await check('الاسم العربي بمسافات: يُفتح PDF', async () => { await open('ملف عربي بمسافات.pdf'); await waitPdf(); assert.ok((await cnt('.dv-pdf-page-wrap')) > 0); });
  await check('PDF ممسوح ضوئيًا (10 صفحات صور)', async () => { await open('scan.pdf'); await waitPdf(); assert.strictEqual(await cnt('.dv-pdf-page-wrap'), 10); });
  await check('صورة كبيرة 6000×4000 تُعرض بأبعادها', async () => { await open('big-image.jpg'); await pg.waitForFunction(() => { const i = document.getElementById('dv-image-el'); return i && i.complete && i.naturalWidth === 6000; }, null, { timeout: 30000 }); assert.ok(/6000 × 4000/.test(await pg.textContent('#dv-overlay .dv-status-left, #dv-overlay [class*=status]'))); });
  await check('تكبير/تصغير PDF + الطباعة (window.print) + رابط التنزيل صحيح', async () => {
    await open('text-A.pdf'); await waitPdf();
    const clickBtn = (t) => pg.evaluate((t) => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes(t) || x.textContent.includes(t)); b.click(); return !!b; }, t);
    assert.ok(await clickBtn('تكبير')); await sleep(1500); const z1 = await pg.textContent('#dv-zoom-pct'); assert.ok(parseInt(z1, 10) > 100, z1);
    assert.ok(await clickBtn('تصغير')); await sleep(1200); assert.ok(parseInt(await pg.textContent('#dv-zoom-pct'), 10) <= parseInt(z1, 10));
    assert.strictEqual(await cnt('.dv-pdf-page-wrap'), 40);
    await pg.evaluate(() => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => x.textContent.includes('طباعة')); b.click(); }); await pg.waitForFunction(() => window.__printed >= 1, null, { timeout: 60000 });
    const href = await pg.evaluate(() => document.querySelector('#dv-overlay a[download]').getAttribute('href')); const buf = Buffer.from(await (await fetch(base + href)).arrayBuffer()); assert.ok(buf.subarray(0, 5).toString() === '%PDF-');
  });

  console.log('4) فتح/إغلاق/إعادة فتح');
  await check('8 دورات PDF + 4 دورات صورة: لا canvas ولا Blob ولا محتوى بعد الإغلاق، وذاكرة JS لا تنمو', async () => {
    await close(); const heap = async () => { await pg.evaluate(() => gc()); await sleep(150); await pg.evaluate(() => gc()); return pg.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : 0); };
    await open('text-A.pdf'); await waitPdf(); await close(); const h0 = await heap();
    for (let i = 0; i < 8; i++) { await open('text-A.pdf'); await waitPdf(); await sleep(300); await close(); const s = await pg.evaluate(() => ({ canv: document.querySelectorAll('#dv-overlay canvas').length, content: document.getElementById('dv-slide-mount') ? 1 : document.querySelector('#dv-overlay .dv-pdf-pages') ? 1 : 0, blobs: window.__live.size, side: document.querySelector('#dv-overlay .dv-sidebar') ? document.querySelector('#dv-overlay .dv-sidebar').children.length : 0 })); assert.deepStrictEqual(s, { canv: 0, content: 0, blobs: 0, side: 0 }, JSON.stringify(s)); }
    for (let i = 0; i < 4; i++) { await open('big-image.jpg'); await pg.waitForFunction(() => { const i = document.getElementById('dv-image-el'); return i && i.complete; }); await close(); assert.strictEqual(await cnt('#dv-overlay img'), 0); }
    const h1 = await heap(); if (h0) assert.ok(h1 - h0 < 3 * 1048576, `نمو ذاكرة JS ${((h1 - h0) / 1048576).toFixed(2)}MB`);
  });

  console.log('5–6) التبديل السريع والأقسام');
  await check('PDF ثم PDF آخر فورًا ⇒ محتوى B فقط (لا بقايا A)', async () => {
    await close(); await pg.evaluate(([c, a, b]) => { Viewer.open(c, a); Viewer.open(c, b); }, [CODE, F('text-A.pdf'), F('text-B.pdf')]); await waitPdf(); await sleep(2500);
    const r = await pg.evaluate(() => ({ pages: document.querySelectorAll('.dv-pdf-page-wrap').length, A: document.querySelector('.dv-pdf-pages').innerText.includes('DOC-A'), B: document.querySelector('.dv-pdf-pages').innerText.includes('DOC-B') })); assert.deepStrictEqual(r, { pages: 12, A: false, B: true });
  });
  await check('PDF كبير ثم صورة بعد 30ms ⇒ الصورة فقط', async () => {
    await close(); await pg.evaluate(([c, a, b]) => { Viewer.open(c, a); setTimeout(() => Viewer.open(c, b), 30); }, [CODE, F('big.pdf'), F('big-image.jpg')]); await sleep(4000);
    const r = await pg.evaluate(() => ({ img: !!document.getElementById('dv-image-el'), pdf: !!document.querySelector('.dv-pdf-pages'), name: document.querySelector('#dv-overlay .dv-filename').textContent })); assert.deepStrictEqual(r, { img: true, pdf: false, name: 'big-image.jpg' });
  });
  await check('صورة ثم PDF ثم PPTX-غير-موجود/نص: كل فتحة تُظهر ملفها الأخير فقط', async () => {
    await close(); await pg.evaluate(([c, a, b, d]) => { Viewer.open(c, a); Viewer.open(c, b); Viewer.open(c, d); }, [CODE, F('big-image.jpg'), F('big.pdf'), F('scan.pdf')]); await waitPdf(); await sleep(2500);
    assert.strictEqual(await cnt('.dv-pdf-page-wrap'), 10); assert.strictEqual(await cnt('#dv-image-el'), 0);
  });
  await check('الانتقال بين الأقسام (الرئيسية/نافس/التحليل) أثناء رسم PDF كبير ⇒ لا أخطاء ولا موارد عالقة', async () => {
    await close(); errs.length = 0;
    await pg.evaluate(([c, f]) => { Viewer.open(c, f); setTimeout(() => { Viewer.close(); showNafs(); }, 200); }, [CODE, F('big.pdf')]); await sleep(2500);
    await pg.evaluate(() => { showAnalysis(); }); await sleep(1200); await pg.evaluate(() => showHome()); await sleep(800);
    assert.strictEqual(await cnt('#dv-overlay canvas'), 0, await pg.evaluate(() => [...document.querySelectorAll('#dv-overlay canvas')].map((c) => c.parentElement.className + ':' + c.width + 'x' + c.height + ':' + (document.getElementById('dv-overlay').className)).join(';'))); assert.deepStrictEqual(errs.filter((e) => /RenderingCancelled|Cannot read|TypeError/.test(e)), [], errs.join(' | '));
  });

  console.log('التكبير السريع / الإغلاق أثناء الرسم / المصغرات الجانبية');
  await check('6 نقرات تكبير متتالية ⇒ عدد الصفحات = 40 (لا صفحات مكررة)', async () => {
    await open('text-A.pdf'); await waitPdf(); await sleep(500);
    await pg.evaluate(() => { const b = [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => (x.title || '').includes('تكبير')); for (let i = 0; i < 6; i++) b.click(); }); await sleep(5000);
    assert.strictEqual(await cnt('.dv-pdf-page-wrap'), 40); assert.ok((await cnt('.dv-pdf-page-wrap canvas')) >= 1);
  });
  await check('إغلاق أثناء رسم PDF 120 صفحة ⇒ لا RenderingCancelledException ولا أخطاء، ولا canvas بعد الإغلاق', async () => {
    await close(); errs.length = 0; await pg.evaluate(([c, f]) => { Viewer.open(c, f); setTimeout(() => Viewer.close(), 250); }, [CODE, F('big.pdf')]); await sleep(4000);
    assert.deepStrictEqual(errs, [], errs.slice(0, 3).join(' | ')); assert.strictEqual(await cnt('canvas'), 0);
  });
  await check('المصغرات الجانبية: لا رسم قبل فتح الشريط؛ تُرسم عند الفتح للظاهر فقط وتُكمل عند التمرير', async () => {
    await close(); await open('big.pdf'); await waitPdf(); await sleep(800);
    assert.strictEqual(await cnt('#dv-overlay .dv-thumb canvas'), 0, 'الشريط مخفي: لا مصغرات');
    await pg.evaluate(() => { [...document.querySelectorAll('#dv-overlay .dv-btn')].find((x) => x.textContent.includes('الصور المصغّرة')).click(); }); await sleep(1500);
    const n1 = await cnt('#dv-overlay .dv-thumb canvas'); const geo = await pg.evaluate(() => { const s = document.querySelector('#dv-overlay .dv-sidebar'); const t = document.querySelector('#dv-overlay .dv-thumb'); return [s.clientHeight, s.scrollHeight, t ? t.getBoundingClientRect().height : 0, document.querySelectorAll('#dv-overlay .dv-thumb').length]; }); console.log('     (هندسة الشريط:', geo.join(','), 'مرسوم:', n1, ')'); assert.ok(n1 >= 3 && n1 < geo[3], 'مصغرات ظاهرة فقط: ' + n1 + ' من ' + geo[3]);
    await pg.evaluate(() => { const s = document.querySelector('#dv-overlay .dv-sidebar'); s.scrollTop = s.scrollHeight; }); await sleep(2500);
    assert.ok((await cnt('#dv-overlay .dv-thumb canvas')) > n1, 'تُرسم المزيد عند التمرير');
    await pg.evaluate(() => { document.querySelectorAll('#dv-overlay .dv-thumb')[60].click(); }); await sleep(1200);
  });

  console.log('10) رفع عدة ملفات كبيرة نسبيًا + استجابة الواجهة');
  await check('رفع 5 ملفات PDF ≈10MB عبر الواجهة البرمجية أثناء عرض PDF ⇒ أقصى تأخر حلقة أحداث الواجهة < 500ms ويظهر الجميع', async () => {
    await close(); await open('text-A.pdf'); await waitPdf(); await pg.evaluate(() => { window.__lag.max = 0; });
    const big = Buffer.concat([fs.readFileSync(path.join(fx, 'text-A.pdf')), Buffer.alloc(10 * 1024 * 1024)]);
    // الرفع من جهة Node (لا فك ترميز داخل الصفحة) كي يقيس التأخر التطبيق لا الاختبار
    const base = pg.url().split('/').slice(0, 3).join('/');
    const ups = []; for (let i = 0; i < 5; i++) ups.push(pg.request.post(base + '/api/upload/' + CODE, { headers: { 'x-filename': encodeURIComponent(`كبير ${i}.pdf`), 'Content-Type': 'application/octet-stream' }, data: big }).then((r) => r.status()));
    const sts = await Promise.all(ups); assert.ok(sts.every((s) => s === 200), sts.join(','));
    await sleep(1500); const lag = await pg.evaluate(() => Math.round(window.__lag.max)); console.log('     (أقصى تأخر لحلقة الأحداث ≈ ' + lag + ' ms)'); assert.ok(lag < 500, 'تأخر ' + lag);
    FL = await files(); assert.ok(FL.filter((f) => /^كبير \d\.pdf$/.test(f.name)).length === 5);
  });
  await check('لا أخطاء JS ولا طلبات فاشلة جديدة في كل ما سبق', async () => { const bad = errs.filter((e) => !/Blocked script|ERR_ABORTED/.test(e)); assert.deepStrictEqual(bad, [], bad.slice(0, 3).join(' | ')); assert.deepStrictEqual(reqErr, [], reqErr.join(',')); });

  await browser.close(); server.close();
  console.log(`\nالنتيجة: ${pass} نجح، ${failN} فشل`);
  try { fs.rmSync(fx, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

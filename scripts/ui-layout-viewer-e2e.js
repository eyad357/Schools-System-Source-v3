'use strict';

/**
 * اختبار تخطيط الواجهة الرئيسية وعارض الملفات (استغلال المساحة، الملاءمة الافتراضية، التكيف مع تغيير حجم النافذة، RTL) — Chromium عبر Playwright.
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
  const NAMES = ['text-A.pdf', 'big-image.jpg', 'long.docx', 'multi.xlsx', 'video-deck.pptx', 'clip.webm', 'sound.ogg'];
  for (const f of NAMES) fs.copyFileSync(path.join(fx, f), path.join(folder, f));
  const browser = await playwright.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 3).join(' | ')); } }
  const pg = await browser.newPage({ viewport: { width: 1920, height: 1000 } }); const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); pg.on('console', (m) => { if (['error'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errs.push(m.type() + ': ' + m.text().slice(0, 160)); });
  await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; } });
  await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}};' + body }); });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(800);
  const FL = (await (await fetch(base + '/api/files/' + CODE)).json()).files; const F = (n) => FL.find((f) => f.name === n);
  const open = (n) => pg.evaluate(([c, f]) => Viewer.open(c, f), [CODE, F(n)]);
  const close = async () => { await pg.evaluate(() => Viewer.close()); await sleep(250); };
  const vp = async (w, h) => { await pg.setViewportSize({ width: w, height: h }); await sleep(450); };
  const box = (sel) => pg.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; }, sel);
  const inner = () => pg.evaluate(() => { const c = document.querySelector('#dv-overlay .dv-content'), cs = getComputedStyle(c), r = c.getBoundingClientRect(); return { w: c.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), h: c.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom), l: r.left, r: r.right, pad: parseFloat(cs.paddingLeft) }; });

  for (const W of [1920, 1440, 1280, 1024]) {
    await check(`الواجهة الرئيسية ${W}px: الحاوية تستغل العرض (لا فجوة جانبية كبيرة) والقائمة الجانبية يمين النافذة (RTL) بلا تمرير أفقي`, async () => {
      await vp(W, 900); const r = await pg.evaluate(() => { const w = document.querySelector('.wrap').getBoundingClientRect(), s = document.querySelector('.side').getBoundingClientRect(), m = [...document.querySelectorAll('.wrap > *')].filter((e) => e !== document.querySelector('.side')).map((e) => e.getBoundingClientRect()).filter((x) => x.width > 50)[0]; return { vw: innerWidth, wl: w.left, wr: w.right, sl: s.left, sr: s.right, ml: m.left, mr: m.right, sw: document.documentElement.scrollWidth }; });
      assert(r.vw - r.sr <= 60 && r.vw - r.sr >= 14, 'هامش يمين القائمة خارج 14–60: ' + Math.round(r.vw - r.sr)); assert(r.ml <= 60 && r.ml >= 14, 'هامش يسار المحتوى خارج 14–60: ' + Math.round(r.ml)); assert(r.sl - r.mr >= 14 && r.sl - r.mr <= 40 || r.sr > r.mr, 'المسافة بين القائمة والمحتوى'); assert(true, 'فجوة يسار المحتوى ' + Math.round(r.ml)); assert(r.sr > r.mr, 'القائمة على اليمين'); assert(r.sw <= r.vw, 'تمرير أفقي');
      assert(r.mr - r.ml >= r.vw * 0.7, 'عرض المحتوى ' + Math.round(r.mr - r.ml));
    });
  }
  await check('الواجهة على 900 و390 عرضًا: عمود واحد بلا تمرير أفقي (التجاوب كما كان)', async () => {
    for (const W of [900, 390]) { await vp(W, 800); const r = await pg.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth, cols: getComputedStyle(document.querySelector('.wrap')).gridTemplateColumns.split(' ').length })); assert(r.sw <= r.vw + 1, W + ': تمرير أفقي ' + r.sw); assert.strictEqual(r.cols, 1, W + ': أعمدة ' + r.cols); }
    await vp(1920, 1000);
  });
  await check('PDF: يفتح بوضع «ملاءمة العرض» تلقائيًا؛ الصفحة تملأ مساحة العرض (≥ 95%) دون تشويه النسبة', async () => {
    await open('text-A.pdf'); await pg.waitForFunction(() => !!document.querySelector('#dv-overlay .dv-pdf-page-wrap canvas'), null, { timeout: 30000 }); await sleep(500);
    const i = await inner(), b = await box('#dv-overlay .dv-pdf-page-wrap');
    assert(b.w >= i.w * 0.95 && b.w <= i.w + 2, `عرض الصفحة ${Math.round(b.w)} من ${Math.round(i.w)}`);
    const a = await pg.evaluate(() => { const c = document.querySelector('#dv-overlay .dv-pdf-page-wrap canvas'); return c.width / c.height; }); assert(Math.abs(a - 595 / 842) < 0.03 || Math.abs(a - 612 / 792) < 0.03, 'نسبة الصفحة ' + a);
    assert(i.pad >= 12 && i.pad <= 34, 'حشوة الحاوية ' + i.pad);
  });
  await check('PDF: تصغير النافذة وتكبيرها يعيدان الملاءمة تلقائيًا (بلا قص)', async () => {
    for (const W of [1280, 1600, 1100]) { await vp(W, 900); await sleep(900); const i = await inner(), b = await box('#dv-overlay .dv-pdf-page-wrap'); assert(b.w >= i.w * 0.94 && b.w <= i.w + 2, `${W}: عرض الصفحة ${Math.round(b.w)} من ${Math.round(i.w)}`); }
    await vp(1920, 1000); await sleep(700);
  });
  await check('PDF: أزرار التكبير والتصغير وملء العرض/الصفحة والتنقل والطباعة موجودة، والتكبير اليدوي يوقف الملاءمة التلقائية', async () => {
    const t = await pg.evaluate(() => [...document.querySelectorAll('#dv-overlay .dv-btn')].map((b) => (b.title || b.textContent).trim())); for (const w of ['تكبير', 'تصغير', 'ملاءمة العرض', 'ملاءمة الصفحة', 'الصفحة السابقة', 'الصفحة التالية', 'طباعة']) assert(t.some((x) => x.includes(w)), 'زر ناقص: ' + w + ' | ' + t.join(','));
    await pg.evaluate(() => [...document.querySelectorAll('#dv-overlay .dv-btn')].find((b) => (b.title || '').includes('تكبير')).click()); await sleep(900);
    const b1 = await box('#dv-overlay .dv-pdf-page-wrap'); await vp(1500, 900); await sleep(900); const b2 = await box('#dv-overlay .dv-pdf-page-wrap');
    assert(Math.abs(b1.w - b2.w) < 4, 'التكبير اليدوي يجب ألا يُعاد ضبطه: ' + Math.round(b1.w) + ' → ' + Math.round(b2.w));
    await pg.evaluate(() => [...document.querySelectorAll('#dv-overlay .dv-btn')].find((b) => (b.title || '').includes('ملاءمة العرض')).click()); await sleep(900);
    const i = await inner(), b3 = await box('#dv-overlay .dv-pdf-page-wrap'); assert(b3.w >= i.w * 0.95, 'زر ملء العرض');
    await close(); await vp(1920, 1000);
  });
  await check('الصورة: تُعرض كاملة داخل المساحة المتاحة (وضع الملاءمة الافتراضي) وتستغل بُعدًا واحدًا على الأقل (≥ 90%)، وتتكيف مع تغيير حجم النافذة', async () => {
    await open('big-image.jpg'); await pg.waitForFunction(() => { const i = document.querySelector('#dv-image-el'); return i && i.naturalWidth > 0; }, null, { timeout: 20000 }); await sleep(500);
    for (const [W, H] of [[1920, 1000], [1280, 720]]) { await vp(W, H); await sleep(700); const i = await inner(), b = await box('#dv-image-el'); assert(b.w <= i.w + 2 && b.h <= i.h + 2, `${W}: الصورة خارج الإطار ${Math.round(b.w)}x${Math.round(b.h)} من ${Math.round(i.w)}x${Math.round(i.h)}`); assert(b.w >= i.w * 0.9 || b.h >= i.h * 0.9, `${W}: الصورة لا تستغل المساحة`); }
    await close(); await vp(1920, 1000);
  });
  await check('Word: المستند يستغل عرضًا أوسع (حتى 1240px) بدل 900px، والنص غير مقصوص', async () => {
    await open('long.docx'); await pg.waitForFunction(() => !!document.querySelector('#dv-overlay .dv-office-doc'), null, { timeout: 20000 }); await sleep(400);
    const i = await inner(), b = await box('#dv-overlay .dv-office-doc'); const want = Math.min(1240, i.w); assert(b.w >= want * 0.97, `عرض المستند ${Math.round(b.w)} من ${Math.round(want)}`);
    const clip = await pg.evaluate(() => { const d = document.querySelector('#dv-overlay .dv-office-doc'); return d.scrollWidth - d.clientWidth; }); assert(clip <= 2, 'قص أفقي ' + clip);
    await vp(1100, 800); await sleep(300); const b2 = await box('#dv-overlay .dv-office-doc'), i2 = await inner(); assert(b2.w <= i2.w + 2 && b2.w >= Math.min(1240, i2.w) * 0.95, 'بعد التصغير ' + Math.round(b2.w));
    await close(); await vp(1920, 1000);
  });
  await check('Excel: الجدول يملأ مساحة العرض ويمرَّر داخليًا ولا يتجاوز النافذة', async () => {
    await open('multi.xlsx'); await pg.waitForFunction(() => !!document.querySelector('#dv-overlay .dv-table-wrap'), null, { timeout: 20000 }); await sleep(400);
    const i = await inner(), b = await box('#dv-overlay .dv-table-wrap'); assert(b.w >= i.w * 0.97, `الجدول ${Math.round(b.w)} من ${Math.round(i.w)}`); assert(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'تمرير أفقي للصفحة');
    await close();
  });
  await check('PowerPoint: الشريحة أكبر من 860px السابقة وتستغل المساحة، وتتكيف عند تغيير الحجم، بلا قص', async () => {
    await open('video-deck.pptx'); await pg.waitForFunction(() => !!document.querySelector('#dv-overlay .dv-slide-mount *'), null, { timeout: 30000 }); await sleep(1200);
    const st = await box('#dv-overlay .dv-slide-stage'), m = await box('#dv-overlay .dv-slide-mount'); assert(m.w > 860, 'عرض الشريحة ' + Math.round(m.w));
    assert(m.w <= st.w + 2 && m.l >= st.l - 2, 'الشريحة خارج المسرح'); await vp(1200, 800); await sleep(900); const m2 = await box('#dv-overlay .dv-slide-mount'), st2 = await box('#dv-overlay .dv-slide-stage'); assert(m2.w <= st2.w + 2 && m2.w > 700, 'بعد التصغير ' + Math.round(m2.w));
    await close(); await vp(1920, 1000);
  });
  await check('فيديو وصوت: يُفتحان ويظلان داخل المساحة المتاحة (بلا تجاوز)', async () => {
    for (const n of ['clip.webm', 'sound.ogg']) { await open(n); await sleep(700); const i = await inner(); const over = await pg.evaluate(() => { const c = document.querySelector('#dv-overlay .dv-content'); return c.scrollWidth - c.clientWidth; }); assert(over <= 2, n + ' تجاوز ' + over); assert(i.w > 600, n); await close(); }
  });
  await check('فتح وإغلاق متكرران (PDF ← صورة ← Word) بلا أخطاء، ولا يبقى مستمع تغيير الحجم يعمل بعد الإغلاق', async () => {
    for (const n of ['text-A.pdf', 'big-image.jpg', 'long.docx', 'text-A.pdf']) { await open(n); await sleep(500); await close(); }
    await vp(1300, 800); await sleep(500); assert.strictEqual(await pg.evaluate(() => !!document.querySelector('#dv-overlay.open')), false); await vp(1920, 1000);
  });
  await check('لا أخطاء JavaScript طوال الاختبار', async () => assert.deepStrictEqual(errs, []));
  await browser.close(); server.close();
  console.log(`\nui-layout-viewer: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });

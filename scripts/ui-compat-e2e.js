'use strict';
/**
 * توافق الواجهة وعارض الملفات مع أحجام الشاشات وتكبير Windows (Chromium عبر Playwright، deviceScaleFactor يحاكي 100/125/150%):
 * 1024×768، 1280×720، 1366×768، 1920×1080 + الأحجام الفعلية بعد التكبير (1366×768 @125% ≈ 1093×614، @150% ≈ 910×512، 1920×1080 @150% = 1280×720).
 * يفحص: لا تمرير أفقي، لا عناصر خارج الإطار، الترويسة لا تحجب أكثر من ثلث الارتفاع، النوافذ المنبثقة داخل الشاشة، القائمة الجانبية يمين (RTL) أو عمود واحد،
 * وعارض الملفات (PDF/صورة/Word/PowerPoint) داخل الإطار مع بقاء منطقة العرض ≥ نصف الارتفاع.   لا يُغني عن تجربة Electron/ويندوز الحقيقية.
 */
const path = require('path'), os = require('os'), fs = require('fs'), Module = require('module'), http = require('http'), assert = require('assert');
const { spawnSync } = require('child_process');
let playwright = null;
for (const c of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!c) continue; try { playwright = require(c); break; } catch (_) { /* التالي */ } }
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة.'); process.exit(0); }
const fx = path.join(os.tmpdir(), 'compat-fx-' + Date.now());
const g = spawnSync('python3', [path.join(__dirname, 'tools', 'make_phase4_fixtures.py'), fx], { encoding: 'utf8' });
const haveFx = g.status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { computeSizing } = require('../electron/main/windowSizing');

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const ud = path.join(os.tmpdir(), 'cp-ud-' + tag), dc = path.join(os.tmpdir(), 'cp-docs-' + tag); fs.mkdirSync(ud, { recursive: true }); fs.mkdirSync(dc, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = dc;
  const fe = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? ud : n === 'documents' ? dc : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {}, getAppPath: () => path.join(__dirname, '..') }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
  const o = Module._load; Module._load = function (r, p, m) { if (r === 'electron') return fe; return o.call(this, r, p, m); };
  const { createApp } = require('../server/app'); const app = await createApp(); const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: 'http://127.0.0.1:' + server.address().port };
}
const SIZES = [[1024, 768, 1], [1280, 720, 1], [1366, 768, 1], [1920, 1080, 1], [1093, 614, 1.25], [910, 512, 1.5], [1280, 720, 1.5]];
const PAGES = ['showHome()', 'showDomain(1)', 'showSettings()', 'showAudit()', 'showBackup()', 'showExecDash()', 'showAnalysis()', 'showNafs()', "showSection('surveys')"];

(async () => {
  const { app, server, base } = await boot(); const CODE = '1-1-1-1';
  const J = (u, b, m = 'POST') => fetch(base + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  await J('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'x', school_type: 'gov', setup_done: true });
  const model = require('./fixtures/model-full.json'); const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': 'r.pdf' }, body: pdf });
  await J('/api/evaluation', { report: { filename: 'r.pdf', originalName: 'r.pdf', size: pdf.length, pageCount: 13 }, analysis: model.resp.analysis, crops: {} }, 'PUT');
  let folder = null;
  if (haveFx) { const ev = require('../server/services/evidenceService'); folder = ev.folderForCode(app.locals.evidenceRoot, CODE, 'gov'); for (const f of ['text-A.pdf', 'big-image.jpg', 'long.docx', 'video-deck.pptx']) fs.copyFileSync(path.join(fx, f), path.join(folder, f)); }
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 3).join(' | ').slice(0, 500)); } }
  const errs = [];
  const mkpage = async (w, h, dpr) => { const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr }); const pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
    await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; } });
    await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}};' + body }); });
    await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof Viewer !== 'undefined' && document.querySelector('.ind-row')); await sleep(500); return { ctx, pg }; };

  console.log('الواجهة الرئيسية — كل الصفحات × كل الأحجام/التكبيرات');
  for (const [w, h, dpr] of SIZES) {
    await check(`${w}×${h} @${Math.round(dpr * 100)}%: كل الصفحات بلا تمرير أفقي ولا عناصر خارج الإطار، والترويسة ≤ ثلث الارتفاع، والقائمة الجانبية سليمة`, async () => {
      const { ctx, pg } = await mkpage(w, h, dpr); const bad = [];
      for (const p of PAGES) {
        await pg.evaluate(p).catch(() => {}); await sleep(350);
        const m = await pg.evaluate(() => { const vw = innerWidth, vh = innerHeight; const hdr = document.querySelector('.hdr'); const hr = hdr ? hdr.getBoundingClientRect() : null; const hp = hdr ? getComputedStyle(hdr).position : '';
          const off = []; document.querySelectorAll('body *').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return; const st = getComputedStyle(e); if (st.display === 'none' || st.visibility === 'hidden' || st.position === 'fixed') return;
            if (r.right > vw + 2 || r.left < -2) { let a = e.parentElement, clipped = false; while (a && a !== document.body) { const as = getComputedStyle(a); if (/(auto|scroll|hidden)/.test(as.overflowX)) { const ar = a.getBoundingClientRect(); if (ar.right <= vw + 2 && ar.left >= -2) { clipped = true; break; } } a = a.parentElement; } if (!clipped) off.push((e.className || e.tagName).toString().slice(0, 30)); } });
          const side = document.querySelector('.side'), sr = side ? side.getBoundingClientRect() : null;
          return { sw: document.documentElement.scrollWidth, vw, vh, hdrPos: hp, hdrH: hr ? hr.height : 0, off: off.slice(0, 3), sideRight: sr ? sr.right : null, sideW: sr ? sr.width : 0 }; });
        if (m.sw > m.vw) bad.push(`${p}: تمرير أفقي ${m.sw}>${m.vw}`); if (m.off.length) bad.push(`${p}: خارج الإطار ${m.off.join(',')}`);
        if (m.hdrPos === 'sticky' && m.hdrH > m.vh / 3) bad.push(`${p}: ترويسة مثبّتة ${Math.round(m.hdrH)} من ${m.vh}`);
        if (m.vw > 900 && m.sideRight != null && m.vw - m.sideRight > 60) bad.push(`${p}: القائمة ليست عند اليمين`);
      }
      await ctx.close(); assert(!bad.length, bad.slice(0, 4).join(' ; '));
    });
  }
  await check('الترويسة تتحول إلى غير مثبّتة على الارتفاعات القصيرة (≤ 620) وتبقى مثبّتة على الطويلة', async () => {
    const a = await mkpage(910, 512, 1.5), b = await mkpage(1920, 1080, 1);
    const pa = await a.pg.evaluate(() => getComputedStyle(document.querySelector('.hdr')).position), pb = await b.pg.evaluate(() => getComputedStyle(document.querySelector('.hdr')).position);
    await a.ctx.close(); await b.ctx.close(); assert.strictEqual(pa, 'static'); assert.strictEqual(pb, 'sticky');
  });
  await check('نافذة الملف المنبثقة (.modal-box) تبقى داخل الشاشة على أصغر حجم فعلي (910×512)', async () => {
    const { ctx, pg } = await mkpage(910, 512, 1.5); await pg.evaluate(() => { document.getElementById('file-modal').classList.add('open'); }); await sleep(300);
    const r = await pg.evaluate(() => { const e = document.querySelector('#file-modal .modal-box').getBoundingClientRect(); return { l: e.left, r: e.right, t: e.top, b: e.bottom, vw: innerWidth, vh: innerHeight }; }); await ctx.close();
    assert(r.l >= -1 && r.r <= r.vw + 1 && r.t >= -1 && r.b <= r.vh + 1, JSON.stringify(r));
  });

  console.log('أحجام نافذة Electron (حساب بحت)');
  await check('الحدود الدنيا والافتراضية تتبع مساحة الشاشة بعد التكبير ولا تتجاوزها (1366×768 @100/125/150%، 1920×1080 @100/125/150%)', async () => {
    for (const [W, H, f] of [[1366, 768, 1], [1366, 768, 1.25], [1366, 768, 1.5], [1920, 1080, 1], [1920, 1080, 1.25], [1920, 1080, 1.5], [1024, 768, 1]]) {
      const wa = { width: Math.floor(W / f), height: Math.floor((H - 40) / f) }; const s = computeSizing(wa);   // 40px شريط مهام تقريبًا
      assert(s.minWidth <= wa.width && s.minHeight <= wa.height, `الحد الأدنى يتجاوز الشاشة ${W}×${H}@${f}: ${JSON.stringify(s)} / ${JSON.stringify(wa)}`);
      assert(s.defaultWidth <= wa.width && s.defaultHeight <= wa.height && s.defaultWidth >= 640, `الافتراضي يتجاوز ${W}×${H}@${f}`);
    }
    const big = computeSizing({ width: 2560, height: 1400 }); assert(big.defaultWidth === 1280 && big.defaultHeight === 800, 'على الشاشات الكبيرة يبقى الافتراضي المعتاد');
  });

  if (haveFx) {
    const FL = (await (await fetch(base + '/api/files/' + CODE)).json()).files; const F = (n) => FL.find((f) => f.name === n);
    console.log('عارض الملفات');
    for (const [w, h, dpr] of [[1024, 768, 1], [1366, 768, 1], [1920, 1080, 1], [910, 512, 1.5]]) {
      await check(`${w}×${h} @${Math.round(dpr * 100)}%: PDF وصورة وWord وPowerPoint داخل الإطار؛ شريط الأدوات ≤ 35% ومنطقة العرض ≥ نصف الارتفاع؛ PDF يملأ العرض`, async () => {
        const { ctx, pg } = await mkpage(w, h, dpr); const bad = [];
        for (const n of ['text-A.pdf', 'big-image.jpg', 'long.docx', 'video-deck.pptx']) {
          await pg.evaluate(([c, f]) => Viewer.open(c, f), [CODE, F(n)]); await sleep(2200);
          const m = await pg.evaluate(() => { const o = document.querySelector('#dv-overlay'), tb = o.querySelector('.dv-topbar').getBoundingClientRect(), c = o.querySelector('.dv-content').getBoundingClientRect(), cs = getComputedStyle(o.querySelector('.dv-content'));
            const el = o.querySelector('.dv-pdf-page-wrap, #dv-image-el, .dv-office-doc, .dv-slide-mount'); const r = el ? el.getBoundingClientRect() : null;
            return { vw: innerWidth, vh: innerHeight, tbH: tb.height, cH: c.height, cW: c.width, pad: parseFloat(cs.paddingLeft), r: r && { l: r.left, r: r.right, w: r.width }, sw: document.documentElement.scrollWidth }; });
          if (m.tbH > m.vh * 0.35) bad.push(`${n}: شريط الأدوات ${Math.round(m.tbH)} من ${m.vh}`); if (m.cH < m.vh * 0.5) bad.push(`${n}: منطقة العرض ${Math.round(m.cH)} من ${m.vh}`);
          if (m.sw > m.vw) bad.push(`${n}: تمرير أفقي للصفحة`);
          if (m.r && (m.r.l < -2 || m.r.r > m.vw + 2)) bad.push(`${n}: العنصر خارج الإطار ${Math.round(m.r.l)}..${Math.round(m.r.r)}`);
          if (n === 'text-A.pdf' && m.r && m.r.w < (m.cW - 2 * m.pad) * 0.93) bad.push(`PDF لا يملأ العرض ${Math.round(m.r.w)} من ${Math.round(m.cW - 2 * m.pad)}`);
          await pg.evaluate(() => Viewer.close()); await sleep(200);
        }
        await ctx.close(); assert(!bad.length, bad.slice(0, 4).join(' ; '));
      });
    }
  } else console.log('  (تخطّي فحص العارض: تعذّر توليد الملفات الاصطناعية)');
  await check('لا أخطاء JavaScript طوال الاختبار', async () => { assert(!errs.length, errs.slice(0, 3).join(' | ')); });
  await browser.close(); server.close();
  console.log(`\nui-compat: ${pass} passed, ${failN} failed`); process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لتصدير «عرض قيادي» (واجهة + تنزيل فعلي)
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-lead-deck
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

(async () => {
  const { base, server } = await boot();
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة', setup_done: 1, school_type: 'private' });
  const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
  assert.strictEqual((await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13 }, analysis: model.resp.analysis, crops: {} }, 'PUT')).status, 200);
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ') + ' [' + (e.name || '') + ']'); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; } });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-exp-btn', { timeout: 20000 });
  await check('UI shows «عرض قيادي» and the button «تحميل العرض القيادي PowerPoint»; old name is gone', async () => {
    const t = await pg.textContent('.an-export'); assert(t.includes('عرض قيادي') && t.includes('تحميل العرض القيادي PowerPoint'), t.slice(0, 120)); assert(!t.includes('التقرير التنفيذي'));
    assert(!(await pg.content()).includes('تحميل التقرير التنفيذي'));
  });
  let file;
  await check('real export from the browser build (vendored PptxGenJS + bundled backgrounds) downloads a .pptx named «عرض قيادي - …»', async () => {
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), pg.click('#an-exp-btn')]);
    await pg.waitForFunction(() => /تم إنشاء العرض/.test(document.getElementById('an-exp-status').textContent)); assert(/عرض قيادي - .*\.pptx/.test(await pg.textContent('#an-exp-status')), await pg.textContent('#an-exp-status'));
    file = path.join(os.tmpdir(), 'lead-' + Date.now() + '.pptx'); await dl.saveAs(file); assert(fs.statSync(file).size > 100000);
  });
  await check('the downloaded file has designed backgrounds on every slide and no top tags', async () => {
    const JSZip = require('jszip'); const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)); assert(slides.length >= 12);
    for (const f of slides) { const rel = await zip.file(f.replace('slides/', 'slides/_rels/') + '.rels').async('string'); const lay = /slideLayouts\/(slideLayout\d+\.xml)/.exec(rel)[1]; assert(/<a:blip /.test(await zip.file('ppt/slideLayouts/' + lay).async('string')), f + ' has no background'); }
    const all = (await Promise.all(slides.map((f) => zip.file(f).async('string')))).join('\n'); assert(all.includes('عرض قيادي') && !all.includes('التقرير التنفيذي'));
    fs.copyFileSync(file, process.env.LEAD_OUT || path.join(os.tmpdir(), 'lead-last.pptx'));
  });
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-lead-deck: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لزر «التقرير التحليلي للتقويم الذاتي» (نافذة المعاينة + تنزيل DOCX فعلي)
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

(async () => {
  const { base, server } = await boot();
  const JSZip = require('jszip');
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'model-full.json'), 'utf8'));
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة التعليم', setup_done: 1, school_type: 'private' });
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; } });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  const docText = async (file) => { const zip = await JSZip.loadAsync(fs.readFileSync(file)); const xml = await zip.file('word/document.xml').async('string'); return { zip, xml, text: [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('\u0001') }; };
  const dlTo = async (clickSel) => { const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 90000 }), pg.click(clickSel)]); const f = path.join(os.tmpdir(), 'selfrep-' + Date.now() + '.docx'); await dl.saveAs(f); return f; };

  await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => !/جارٍ تحميل/.test(document.getElementById('analysis-view').textContent));
  await check('no analysis yet → no report button; upload text names «هيئة تقويم التعليم»', async () => { assert.strictEqual(await pg.$('#an-rep-btn'), null); const t = (await pg.textContent('#analysis-view')).replace(/\s+/g, ' '); assert(t.includes('ارفع تقرير التقويم المدرسي الصادر عن هيئة تقويم التعليم'), t.slice(0, 300)); assert(!/الصادر عن الهيئة لتحليل/.test(t)); const h = (await pg.textContent('#an-drop h3')).trim(); assert.strictEqual(h, 'رفع تقرير التقويم'); assert.strictEqual(await pg.$eval('#an-drop', (e) => e.scrollWidth <= e.clientWidth + 1), true, 'label must not overflow the drop zone'); });

  const pdf = Buffer.from('%PDF-1.4\n% report\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await fetch(base + '/api/evaluation/report', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent('report.pdf') }, body: pdf });
  assert.strictEqual((await post('/api/evaluation', { report: { filename: 'report.pdf', originalName: 'report.pdf', size: pdf.length, pageCount: 13, pdfTitle: model.resp.report.pdfTitle, pdfCreationDate: model.resp.report.pdfCreationDate }, analysis: model.resp.analysis, crops: {} }, 'PUT')).status, 200);
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-rep-btn', { timeout: 20000 });

  await check('the card sits in the top area (next to the PowerPoint card, above the analysis tables); both buttons keep their names', async () => {
    assert.strictEqual(await pg.$eval('#an-rep-card .an-card-t', (e) => e.textContent.trim()), '📄 التقرير التحليلي للتقويم الذاتي'); assert.strictEqual(await pg.$eval('#an-rep-word', (b) => b.textContent.trim()), '📄 تحميل التقرير بصيغة Word'); assert.strictEqual(await pg.$eval('#an-rep-pdf', (b) => b.textContent.trim()), '📑 تحميل التقرير بصيغة PDF');
    const bx = await pg.evaluate(() => ['an-rep-word', 'an-rep-pdf'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [r.width, r.height]; })); assert(Math.abs(bx[0][0] - bx[1][0]) < 2 && Math.abs(bx[0][1] - bx[1][1]) < 2, 'equal size ' + bx);
    assert.strictEqual(await pg.$eval('#an-exp-btn', (b) => b.textContent.trim()), '📥 تحميل العرض القيادي PowerPoint');
    const order = await pg.evaluate(() => { const a = document.getElementById('an-exp-btn').getBoundingClientRect().top, b = document.getElementById('an-rep-word').getBoundingClientRect().top, t = document.getElementById('an-tbl').getBoundingClientRect().top; return Math.abs(a - b) < 40 && b < t; }); assert(order);
  });
  await check('preview opens the real document (not the old summary table) and can be closed', async () => {
    await pg.click('#an-rep-btn'); await pg.waitForSelector('#an-prev .an-prev-frame, #an-prev .an-prev-pg canvas', { timeout: 120000 });
    assert.strictEqual(await pg.$('#an-prev .an-kv'), null); const t = (await pg.textContent('#an-prev')).replace(/\s+/g, ' '); assert(!t.includes('معاينة البيانات التي سيُبنى عليها'));
    await pg.click('#an-prev [data-pv=close]'); assert.strictEqual(await pg.$('#an-prev'), null);
  });
  let file;
  await check('export downloads «التقرير التحليلي للتقويم الذاتي - <المدرسة>.docx»', async () => {
    file = await dlTo('#an-rep-word');
    await pg.waitForFunction(() => /✅.*\.docx/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 30000 });
    const st = await pg.textContent('#an-rep-status'); assert(/التقرير التحليلي للتقويم الذاتي - .*\.docx/.test(st), st); assert(st.includes('ابتدائية الرواد'), st);
    assert(fs.statSync(file).size > 20000);
  });
  await check('the downloaded DOCX is a real package built from the saved analysis (school, all indicator codes, values)', async () => {
    const d = await docText(file); assert(d.text.includes(model.schoolName));
    for (const i of model.resp.analysis.indicators) assert(d.text.includes(i.code), i.code);
    assert(!/undefined|NaN|\[object/.test(d.text)); assert(/<w:bidi/.test(d.xml));
    fs.copyFileSync(file, process.env.SELF_OUT || path.join(os.tmpdir(), 'selfrep-last.docx'));
  });
  await check('the PowerPoint button still works exactly as before (downloads a real .pptx)', async () => {
    await pg.keyboard.press('Escape'); await pg.evaluate(() => document.getElementById('an-ov').classList.remove('open'));
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), pg.click('#an-exp-btn')]);
    await pg.waitForFunction(() => /تم إنشاء العرض/.test(document.getElementById('an-exp-status').textContent)); const f = path.join(os.tmpdir(), 'lead-' + Date.now() + '.pptx'); await dl.saveAs(f);
    const zip = await JSZip.loadAsync(fs.readFileSync(f)); assert(Object.keys(zip.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x)).length >= 12);
  });
  await check('exporting does not change the saved analysis', async () => { const a = (await J('/api/evaluation')).body; assert.deepStrictEqual(a.analysis, model.resp.analysis); });
  await check('a report replaced while the dialog is open: export is refused with a clear message (no stale file)', async () => {
    await pg.evaluate(() => { const orig = window.fetch; let n = 0; window.fetch = function (u, o) { if (String(u).includes('/api/evaluation') && !String(u).includes('crop') && (!o || !o.method || o.method === 'GET')) { n++; if (n === 2) return orig.call(this, u, o).then(async (r) => { const j = await r.clone().json(); j.savedAt = 'changed'; return new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } }); }); } return orig.call(this, u, o); }; });
    await pg.click('#an-rep-word'); await pg.waitForFunction(() => /تغيّر التقرير/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 30000 });
  });
  await pg.reload(); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined');

  if (process.env.REPORT_PDF && fs.existsSync(process.env.REPORT_PDF)) {
    console.log('real Authority report (uploaded and analysed through the UI)');
    await post('/api/school', { school_type: 'gov' });
    await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
    await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => !/جارٍ تحميل/.test(document.getElementById('analysis-view').textContent));
    await pg.evaluate(() => { const d = document.getElementById('an-file'); void d; });
    await pg.setInputFiles('#an-file', process.env.REPORT_PDF).catch(async () => { await pg.evaluate(() => document.querySelector('[data-act="pick"]') && document.querySelector('[data-act="pick"]').click()); });
    await pg.waitForFunction(() => { const s = AnalysisView._test.state(); return s.phase === 'ready' || s.phase === 'error'; }, null, { timeout: 150000 });
    let rf;
    await check('real report: analysed, then the self-evaluation report is exported with real images (school card, cycle, Authority excerpts)', async () => {
      assert.strictEqual(await pg.evaluate(() => AnalysisView._test.state().phase), 'ready');
      rf = await dlTo('#an-rep-word'); const d = await docText(rf);
      assert((d.xml.match(/<w:drawing>/g) || []).length >= 2, 'drawings=' + (d.xml.match(/<w:drawing>/g) || []).length);
      const st = await pg.evaluate(() => AnalysisView._test.state()); const D = await pg.evaluate(() => { const m = AnalysisView._test.state().model; return m.inds.filter((i) => i.code).map((i) => [i.code, i.value]); });
      for (const [c, v] of D) { assert(d.text.includes(c), c); if (v != null) assert(d.text.includes(String(Math.round(v * 100) / 100) + '%'), c + ' ' + v); }
      assert(d.text.includes(st.model.overall.value + '%')); fs.copyFileSync(rf, process.env.SELF_REAL_OUT || path.join(os.tmpdir(), 'selfrep-real.docx'));
    });
  }
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-self-report: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });

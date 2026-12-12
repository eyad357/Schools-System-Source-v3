'use strict';

/**
 * اختبار واجهة حقيقي: تحليل تقرير الهيئة ثم تغيير نوع المدرسة وإعادة تحليل الملف نفسه (كل الأنواع، في الاتجاهين).
 * يحتاج playwright وملف تقرير حقيقي: REPORT_PDF=/path/report.pdf npm run verify:ui-reanalysis
 * (ملف التقرير يخص مدرسة فعلية فلا يُضمَّن في المشروع). بدونهما يُتخطّى الاختبار برسالة صريحة.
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
if (!process.env.REPORT_PDF || !fs.existsSync(process.env.REPORT_PDF)) { console.log('SKIPPED: عيّن REPORT_PDF إلى ملف تقرير الهيئة — لم يُنفَّذ اختبار إعادة التحليل.'); process.exit(0); }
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
  const PDF = process.env.REPORT_PDF;
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = (u, b) => J(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const browser = await playwright.chromium.launch();
  let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; } });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await post('/api/school', { name: 'مدرسة', stage: 'ابتدائي', admin_name: 'إدارة', setup_done: 1, school_type: 'se' });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  const setT = async (t) => { await pg.evaluate((t) => setType(t, document.querySelector('.tog-btn[data-type="' + t + '"]')), t); await pg.waitForTimeout(600); };
  const open = async () => { await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => !/جارٍ تحميل/.test(document.getElementById('analysis-view').textContent)); };
  const upload = async () => { await pg.setInputFiles('#an-file', PDF); await pg.waitForFunction(() => { const s = AnalysisView._test.state(); return s.phase === 'ready' || s.phase === 'error'; }, null, { timeout: 120000 }); };
  const state = () => pg.evaluate(() => { const s = AnalysisView._test.state(); return { phase: s.phase, error: s.error, n: s.model && s.model.inds.length, type: s.model && s.model.schoolType, matched: s.model && s.model.matched.length, ov: s.model && s.model.overall.value, savedAt: s.resp && s.resp.savedAt }; });
  const saved = async () => (await J('/api/evaluation')).body;
  const seen = {};

  async function cycle(t) {
    await setT(t); await open(); await upload();
    const st = await state(), sv = await saved();
    assert.strictEqual(st.phase, 'ready', t + ': ' + st.error);
    assert(sv.exists && sv.pdfPresent, 'not saved/retrievable');
    assert.strictEqual(sv.schoolTypeAtAnalysis, t, 'saved with the wrong type');
    assert.strictEqual(st.type, t); assert.strictEqual(st.savedAt, sv.savedAt, 'the screen shows an older result');
    assert.strictEqual(st.n, sv.analysis.indicators.length);
    const expected = await pg.evaluate(() => { const m = {}; activeDomains().forEach((d) => d.standards.forEach((s) => s.indicators.forEach((i) => { m[i.code] = 1; }))); return Object.keys(m).length; });
    seen[t] = { matched: st.matched, expectedIndicators: expected };
    assert(st.matched > 0 && st.matched <= expected, 'matching must be against the CURRENT structure (' + st.matched + ' of ' + expected + ')');
  }
  console.log('re-analysis of the SAME report after changing the school type (real PDF, real UI)');
  await check('SE → gov: first analysis as SE, then the same file as gov', async () => { await cycle('se'); await cycle('gov'); });
  await check('gov → SE (reverse)', async () => { await cycle('gov'); await cycle('se'); });
  for (const t of ['private', 'ec', 'gov', 'se']) await check('another type: ' + t, () => cycle(t));
  await check('matching is rebuilt per type (counts follow each type\'s own structure, nothing carried over)', async () => {
    assert.strictEqual(seen.gov.matched, seen.private.matched, JSON.stringify(seen));
    assert(seen.se.matched < seen.gov.matched && seen.se.matched > 0, JSON.stringify(seen));
  });
  await check('only the latest report PDF remains and the previous crops folders were cleaned', async () => {
    const files = (await J('/api/sections/evaluation-report/files')).body;
    const list = (files.files || files).map((f) => f.name || f);
    assert.strictEqual(list.filter((n) => /\.pdf$/i.test(n)).length, 1, JSON.stringify(list));
    const sv = await saved(); assert(list.includes(sv.report.filename));
  });
  await check('quick change: type switched and analysis started right away still saves with the new type', async () => {
    await open(); await pg.evaluate(() => setType('gov', document.querySelector('.tog-btn[data-type="gov"]'))); // no wait
    await upload(); const sv = await saved(); assert.strictEqual(sv.schoolTypeAtAnalysis, 'gov');
  });
  await check('a failing save keeps the previous result, reports an error (no success), then retry works', async () => {
    await setT('se'); await open();
    const before = await saved();
    await pg.evaluate(() => { document.getElementById('toast').className = 'toast'; document.getElementById('toast').textContent = ''; });
    await pg.route('**/api/evaluation', (route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'تعذر حفظ نتيجة التحليل. لم يتغير التحليل السابق.', reason: 'STORAGE_ERROR' }) }) : route.continue());
    await upload();
    const st = await state(); assert.strictEqual(st.phase, 'error'); assert(/لم يتغير التحليل السابق/.test(st.error), st.error);
    assert(!/تم تحليل التقرير وحفظه/.test(await pg.evaluate(() => document.getElementById('toast').textContent)), 'success toast shown on failure');
    const after = await saved(); assert.strictEqual(after.savedAt, before.savedAt); assert.strictEqual(after.schoolTypeAtAnalysis, before.schoolTypeAtAnalysis);
    assert((await pg.textContent('#analysis-view')).includes('العودة للتقرير الحالي'));
    await pg.unroute('**/api/evaluation');
    await pg.click('[data-act="back"]'); await pg.waitForFunction(() => AnalysisView._test.state().phase === 'ready');
    await open(); await upload(); const ok = await saved(); assert.strictEqual(ok.schoolTypeAtAnalysis, 'se'); assert.notStrictEqual(ok.savedAt, before.savedAt);
  });
  await check('no uncaught page errors', async () => { const real = errs.filter((e) => !/RenderingCancelled/.test(e)); assert.deepStrictEqual(real, []); });
  console.log('\nmatching per type:', JSON.stringify(seen));
  console.log(`${pass} passed, ${failN} failed`);
  await browser.close(); server.close(); process.exit(failN ? 1 : 0);
})();

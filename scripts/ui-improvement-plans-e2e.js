'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لقسم «خطط التحسين لكل مؤشر» (قائمة + بحث + مرشحات + لوحة الخطة + تقرير التحقق + تصدير فعلي)
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-plans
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
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; } });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && typeof ImprovementPlans !== 'undefined' && document.querySelector('.ind-row'));
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-plans', { timeout: 20000 });
  const rows = () => pg.$$eval('.an-pl-r', (e) => e.length);
  await check('private school: the plans card lists 52 indicators with 52 linked plans (3 without a result in the report)', async () => {
    assert.strictEqual(await rows(), 52); const t = await pg.textContent('#an-plans'); assert(t.includes('52 من 52') || t.includes('ربط كامل بالنص الرسمي: 52 من 52'), t.slice(0, 200));
    const c = await pg.$$eval('.an-pl-c b', (e) => e.map((x) => +x.textContent)); assert.strictEqual(c.reduce((a, b) => a + b, 0), 52, JSON.stringify(c));
  });
  await check('rows are grouped by domain and standard in program order, each under its full official name', async () => {
    const heads = await pg.$$eval('.an-pl-dh', (e) => e.map((x) => x.textContent.trim())); assert(heads.length === 4, heads.join('|'));
    const codes = await pg.$$eval('.an-pl-r .cd', (e) => e.map((x) => x.textContent.trim())); const sorted = codes.slice().sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); assert.deepStrictEqual(codes, sorted);
    const first = await pg.textContent('.an-pl-r'); assert(first.includes('تضع المدرسة خطة تشغيلية شاملة وفق أهداف تطويرية محددة.'));
  });
  await check('search by indicator NAME (not number) filters the list; clearing restores 52', async () => {
    await pg.fill('#an-pq', 'الرخصة المهنية'); assert.strictEqual(await rows(), 1);
    await pg.fill('#an-pq', 'المتعلمون'); const n = await rows(); assert(n > 10 && n < 52, String(n));
    await pg.fill('#an-pq', ''); assert.strictEqual(await rows(), 52);
  });
  await check('filters: domain, standard and plan type; mode chips toggle; reset', async () => {
    await pg.selectOption('#an-pd', '4'); assert.strictEqual(await rows(), 7);
    await pg.selectOption('#an-pd', ''); await pg.selectOption('#an-pmode', 'sustain'); const s = await rows(); assert(s > 0);
    const all = await pg.$$eval('.an-pl-r .pt', (e) => e.map((x) => x.textContent.trim())); assert(all.every((t) => /استدامة/.test(t)), all.join('|'));
    await pg.click('[data-act=pclear]'); assert.strictEqual(await rows(), 52);
    await pg.click('.an-pl-c[data-m=remedial]'); const r = await pg.$$eval('.an-pl-r .pt', (e) => e.map((x) => x.textContent.trim())); assert(r.length >= 1 && r.every((t) => /علاجية/.test(t))); await pg.click('[data-act=pclear]');
  });
  await check('opening a plan shows: official text, domain/standard, result, plan type, recommendation, initiative, programs, team, period, evidence, KPI, target «غير متاح»', async () => {
    await pg.click('.an-pl-r[data-id="1-1-1-1"]'); await pg.waitForSelector('.an-panel .an-pl-sec');
    const t = await pg.textContent('.an-panel');
    for (const f of ['خطة تحسين المؤشر 1-1-1-1', 'تضع المدرسة خطة تشغيلية شاملة وفق أهداف تطويرية محددة.', 'المجال', 'المعيار', 'نوع الخطة', 'استدامة وتعزيز', 'التوصية', 'المبادرة: إتقان التخطيط', 'الفريق المكلف', 'الفترة الزمنية', 'الأدلة والشواهد', 'مؤشر القياس', 'افتراضي محسوب', 'غير معتمد من الهيئة', 'مرجع مقارنة وليس مستهدفًا']) assert(t.includes(f), f);
    assert((await pg.$$eval('.an-panel .an-pl-ol li', (e) => e.length)) >= 4); await pg.click('.an-x');
  });
  await check('verification report: 52/52 linked, 3 private-only, no unmatched, no duplicates', async () => {
    await pg.click('[data-act=pverify]'); await pg.waitForSelector('.an-panel table'); const t = await pg.textContent('.an-panel');
    assert(t.includes('سليمة')); assert(/المؤشرات المنطبقة[^0-9]*52/.test(t)); assert(/مؤشرات خاصة بالأهلية[^0-9]*3/.test(t)); assert(/غير مربوطة[^0-9]*0/.test(t)); await pg.click('.an-x');
  });
  await check('real PowerPoint export from the browser contains a plan slide for each of the 52 indicators', async () => {
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 90000 }), pg.click('#an-exp-btn')]);
    await pg.waitForFunction(() => /تم إنشاء العرض/.test(document.getElementById('an-exp-status').textContent), null, { timeout: 90000 });
    const file = path.join(os.tmpdir(), 'plans-' + Date.now() + '.pptx'); await dl.saveAs(file);
    const JSZip = require('jszip'); const zip = await JSZip.loadAsync(fs.readFileSync(file)); const names = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    const txt = await Promise.all(names.map((f) => zip.file(f).async('string'))); const planSlides = txt.filter((x) => /\d+\/52 — خطة المؤشر/.test(x.replace(/<[^>]+>/g, ''))); assert.strictEqual(planSlides.length, 52, 'plan slides ' + planSlides.length);
  });
  await check('real Word export of the analytical report has the new section 12 and no per-indicator plan pages', async () => {
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 90000 }), pg.click('#an-rep-word')]);
    await pg.waitForFunction(() => /✅/.test(document.getElementById('an-rep-status').textContent), null, { timeout: 90000 });
    const file = path.join(os.tmpdir(), 'plans-' + Date.now() + '.docx'); await dl.saveAs(file);
    const JSZip = require('jszip'); const xml = await (await JSZip.loadAsync(fs.readFileSync(file))).file('word/document.xml').async('string');
    const t = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(''); assert.strictEqual(t.split('قياس نتائج المبادرات والبرامج').length - 1, 0); assert(t.includes('التحليل التفصيلي للنتائج والمقارنات') && !t.includes('خطط المؤشرات التفصيلية'));
  });
  await check('switching the school to government and reloading the section shows 49 plans, none of the 3 private-only', async () => {
    assert.strictEqual((await post('/api/school', { school_type: 'gov' })).status, 200);
    await pg.evaluate(() => { try { schoolType = 'gov'; } catch (e) { /* global */ } }); await pg.evaluate(() => AnalysisView.show()); await pg.waitForSelector('#an-plans');
    assert.strictEqual(await rows(), 49); const codes = await pg.$$eval('.an-pl-r .cd', (e) => e.map((x) => x.textContent.trim())); for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) assert(!codes.includes(c), c);
    await pg.click('[data-act=pverify]'); const t = await pg.textContent('.an-panel'); assert(/المؤشرات المنطبقة[^0-9]*49/.test(t) && t.includes('سليمة')); await pg.click('.an-x');
  });
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-plans: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });

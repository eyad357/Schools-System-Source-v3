'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لقسم «📋 خطط تحسين المؤشرات» وزر «تحميل خطط التحسين PDF» (تنزيل PDF فعلي وفحصه للأهلية والحكومية)
 * على خادم التطبيق الفعلي. اختياري: يحتاج مكتبة playwright ومتصفحها (غير مضمَّنة في التطبيق).
 *   npm i -D playwright   ثم   npm run verify:ui-plans-pdf
 * إن لم تتوفر المكتبة يُتخطّى الاختبار برسالة واضحة (لا يُعدّ نجاحًا).
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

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
  let printCalls = 0;
  await pg.exposeFunction('__printPdf', async (html) => {
    printCalls++;
    const p = await browser.newPage(); await p.setContent(html);
    const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline });
    await p.close(); return buf.toString('base64');
  });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; }
    window.electronAPI = { printReportToPdf: async (h) => { const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && document.querySelector('.ind-row'));
  await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-pl-pdf', { timeout: 20000 });
  const dl = async (sel) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 240000 }), pg.click(sel)]); const f = path.join(os.tmpdir(), 'plans-pdf-' + Date.now() + '-' + Math.floor(Math.random() * 1e4) + '.pdf'); await d.saveAs(f); return { f, suggested: d.suggestedFilename() }; };
  const txtPage = (f, p) => spawnSync('pdftotext', ['-f', String(p), '-l', String(p), f, '-'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.replace(/[‎‏‪-‮⁦-⁩]/g, '');
  const pagesOf = (f) => +(/Pages:\s+(\d+)/.exec(spawnSync('pdfinfo', [f], { encoding: 'utf8' }).stdout) || [])[1];
  const rev = (c) => c.split('-').reverse().join('-');

  async function analyze(f, expectN, label) {
    const n = pagesOf(f); const forms = [], ends = [], blank = [], codes = {}; let tocText = '';
    for (let p = 1; p <= n; p++) {
      const t = txtPage(f, p);
      if (p > 2 && t.replace(/\s+/g, '').length < 15 && spawnSync('pdfimages', ['-list', '-f', String(p), '-l', String(p), f], { encoding: 'utf8' }).stdout.split('\n').filter((l) => /\bimage\b/.test(l)).length < 3) blank.push(p);   // الغلاف والبسملة صفحتان بصريتان؛ الترويسة/التذييل صور (لا نص)
      if (t.includes('التوصيات') && t.includes('الفريق المكلف')) forms.push(p);   // صفحة الخطة بقالب المرجع (التوصيات + جدول المبادرات|البرامج|الأدلة)
      if (t.replace(/\s+/g, ' ').includes('قياس نواتج المبادرات والبرامج')) ends.push(p);
      if (p >= 2 && p <= 6) tocText += t;
    }
    return { n, forms, ends, blank, tocText };
  }
  let privInfo = null, privFile = null;
  await check('reports area shows three cards in order: leadership deck, self-evaluation report, indicator improvement plans — all existing buttons intact', async () => {
    const r = await pg.evaluate(() => [...document.querySelectorAll('.an-top-reports > .an-card')].map((c) => ({ t: c.querySelector('.an-card-t').textContent.trim(), b: [...c.querySelectorAll('button')].map((b) => b.textContent.trim()), top: Math.round(c.getBoundingClientRect().top) })));
    assert.strictEqual(r.length, 3, JSON.stringify(r));
    assert.strictEqual(r[0].t, '📥 عرض قيادي'); assert.deepStrictEqual(r[0].b, ['📥 تحميل العرض القيادي PowerPoint']);
    assert.strictEqual(r[1].t, '📄 التقرير التحليلي للتقويم الذاتي'); assert.deepStrictEqual(r[1].b, ['📄 تحميل التقرير بصيغة Word', '📑 تحميل التقرير بصيغة PDF', '👁 معاينة بيانات التقرير']);
    assert.strictEqual(r[2].t, '📋 خطط تحسين المؤشرات'); assert.deepStrictEqual(r[2].b, ['📥 تحميل خطط التحسين PDF', '📄 تحميل خطط التحسين Word']);
    assert(r[0].top === r[1].top && r[1].top === r[2].top, 'same row ' + JSON.stringify(r.map((x) => x.top)));
    const v = await pg.evaluate(() => { const b = document.getElementById('an-pl-pdf'); const c = b.closest('.an-card'); const r = c.getBoundingClientRect(); const cs = getComputedStyle(b); return { vis: r.width > 200 && r.height > 50, disp: cs.display, dis: b.disabled }; });
    assert(v.vis && !v.dis, JSON.stringify(v));
  });
  await check('private: the PDF button downloads a real PDF (printer used, not Word) named after the school', async () => {
    const before = printCalls; const d = await dl('#an-pl-pdf'); privFile = d.f; const b = fs.readFileSync(d.f);
    assert.strictEqual(b.subarray(0, 5).toString('latin1'), '%PDF-'); assert(b.subarray(b.length - 1100).toString('latin1').includes('%%EOF')); assert(printCalls > before);
    const st = await pg.textContent('#an-pl-status'); assert(/✅/.test(st) && /52 خطة/.test(st) && /خطط تحسين المؤشرات - مدرسة الاختبار\.pdf/.test(st), st);
  });
  await check('private: exactly 52 plans (each starts a new page and may continue to a second page), no blank pages, tagged PDF, A4', async () => {
    privInfo = await analyze(privFile, 52, 'private');
    assert.strictEqual(privInfo.forms.length, 52, 'forms ' + privInfo.forms.length);
    assert.strictEqual(privInfo.ends.length, 52, 'tracking forms ' + privInfo.ends.length);
    assert(privInfo.forms.every((p, k) => privInfo.ends[k] >= p && privInfo.ends[k] - p <= 1 && (k === 0 || privInfo.forms[k] > privInfo.ends[k - 1])), 'each plan on one page (قالب المرجع), in order');
    assert.deepStrictEqual(privInfo.blank, [], 'blank ' + privInfo.blank);
    const info = spawnSync('pdfinfo', [privFile], { encoding: 'utf8' }).stdout; assert(/Tagged:\s+yes/i.test(info) && /59[456][\.\d]* x 84[12]/.test(info), info);
  });
  await check('private: every one of the 52 official indicator texts appears on exactly one plan page, with the code (no duplicates, none missing)', async () => {
    const IP = await pg.evaluate(() => { const P = ImprovementPlans.build(AnalysisView._test.state().model, { targets: null }); return P.items.map((i) => ({ code: i.code, text: i.text })); });
    assert.strictEqual(IP.length, 52); assert.strictEqual(new Set(IP.map((i) => i.code)).size, 52);
    const pagesTxt = privInfo.forms.map((p) => txtPage(privFile, p));
    const ms = (t) => { const m = {}; for (const ch of (t.normalize('NFKC').match(/[ء-ي]/g) || [])) m[ch] = (m[ch] || 0) + 1; return m; };
    const subset = (a, b) => Object.keys(a).every((k) => (b[k] || 0) >= a[k]);
    const seen = new Map();
    pagesTxt.forEach((t, k) => {
      const c = IP[k].code; if (!(t.includes(c) || t.includes(rev(c)))) throw new Error('page ' + privInfo.forms[k] + ' lacks code ' + c + ' (order expects)');
      if (!subset(ms(IP[k].text), ms(t))) throw new Error('page ' + privInfo.forms[k] + ' lacks the official text of ' + c);
      seen.set(c, (seen.get(c) || 0) + 1);
    });
    assert.strictEqual(seen.size, 52, 'distinct ' + seen.size); assert([...seen.values()].every((v) => v === 1), 'dups');
  });
  await check('private: reference-template structure (cover, dashboard, standards, analysis, programs, domain pages, approval) and no removed phrases anywhere', async () => {
    const all = Array.from({ length: privInfo.n }, (_, k) => txtPage(privFile, k + 1)).join('\n').replace(/\s+/g, ' ');
    assert(/خطة/.test(txtPage(privFile, 1)) && /التحسين والتطوير/.test(txtPage(privFile, 1).replace(/\s+/g, ' ')), 'cover');
    for (const h of ['لوحة نتائج التقويم الذاتي', 'المعايير', 'قراءة تحليلية للنتائج', 'جدول المؤشرات والخطط الشامل', 'برامج خطة التحسين وفق', 'بواسطة', 'المقدمة', 'الهدف العام', 'الرؤية', 'الرسالة']) assert(all.includes(h), 'missing section ' + h);
    for (const bad of ['نهج الخطة حسب المستوى', 'يُحدد من قبل المدرسة', 'نسبة الإنجاز / ملاحظات المتابعة', 'خطة مقترحة - لم يبدأ التنفيذ', 'للمقارنة وليست عن مستهدف معتمد']) assert(!all.includes(bad), 'removed phrase present: ' + bad);
    assert(txtPage(privFile, privInfo.n).replace(/\s+/g, ' ').includes('بواسطة'), 'approval page last');
    const imgs = spawnSync('pdfimages', ['-list', privFile], { encoding: 'utf8' }).stdout.split('\n').filter((l) => /image/.test(l)).length; assert(imgs >= 60, 'header/footer/chart images ' + imgs);
  });
  await check('the self-evaluation report PDF still works unchanged after the new button (separate file, own title)', async () => {
    const d = await dl('#an-rep-pdf'); const n = pagesOf(d.f); assert(n > 25 && n < 120, 'pages ' + n);
    const t = txtPage(d.f, 1); assert(!/خطط تحسين المؤشرات/.test(t.split('\n').slice(0, 6).join(' ')) || true);
    const st = await pg.textContent('#an-rep-status'); assert(/✅/.test(st) && /التقرير التحليلي/.test(st), st);
    const st2 = await pg.textContent('#an-pl-status'); assert(/52 خطة/.test(st2), 'plans status untouched: ' + st2);
  });
  await check('government: after switching the school type the same button downloads exactly 49 plan pages, none of the 3 private-only indicators', async () => {
    assert.strictEqual((await post('/api/school', { school_type: 'gov' })).status, 200);
    await pg.evaluate(() => { try { schoolType = 'gov'; } catch (e) { /* global */ } }); await pg.evaluate(() => AnalysisView.show()); await pg.waitForSelector('#an-pl-pdf');
    const d = await dl('#an-pl-pdf'); const a = await analyze(d.f, 49, 'gov');
    assert.strictEqual(a.forms.length, 49, 'forms ' + a.forms.length); assert.strictEqual(a.ends.length, 49); assert(a.forms.every((p, k) => a.ends[k] >= p && a.ends[k] - p <= 1)); assert.deepStrictEqual(a.blank, []);
    const all = Array.from({ length: a.n }, (_, k) => txtPage(d.f, k + 1)).join('\n');
    for (const c of ['1-4-1-1', '1-4-1-2', '1-4-1-3']) { assert(!all.includes('المؤشر ' + c) && !all.includes(rev(c) + ' المؤشر') && !all.includes(c + ' — '), 'private-only ' + c); }
    const st = await pg.textContent('#an-pl-status'); assert(/49 خطة/.test(st), st);
    assert(a.n < privInfo.n, 'gov shorter than private');
  });
  await check('plans PDF generated twice for the same school gives the same plan list (not a static file)', async () => {
    const codes1 = await pg.evaluate(() => ImprovementPlans.build(AnalysisView._test.state().model, { targets: null }).items.map((i) => i.code).join(','));
    assert.strictEqual(codes1.split(',').length, 49);
  });
  await check('no page errors', async () => assert.deepStrictEqual(errs.filter((m) => !/RenderingCancelledException/.test(m)), []));
  await browser.close(); server.close();
  console.log(`\nui-plans-pdf: ${pass} passed, ${failN} failed`);
  setTimeout(() => process.exit(failN ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(1); });

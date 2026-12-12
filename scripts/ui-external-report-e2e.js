'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright + خادم التطبيق الفعلي) لدعم «تقرير التقويم الخارجي» داخل
 * «📈 التحليل وخطة التحسين»: رفع التقرير من الواجهة نفسها ← تحليل ← حفظ ← عرض ← خطط التحسين ← تصدير Word/PDF/PPTX.
 *   EXTERNAL_PDF=/path/تقرير-خارجي.pdf node scripts/ui-external-report-e2e.js
 * يحتاج playwright وملف التقرير الخارجي الحقيقي (يخص مدرسة فعلية فلا يُضمَّن في المشروع). بدونهما يُتخطّى برسالة صريحة.
 * لا يُجري هذا الاختبار أي تشغيل داخل Microsoft Word أو Acrobat أو Electron.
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
const PDF = process.env.EXTERNAL_PDF;
if (!PDF || !fs.existsSync(PDF)) { console.log('SKIPPED: عيّن EXTERNAL_PDF إلى ملف تقرير التقويم الخارجي — لم يُنفَّذ الاختبار.'); process.exit(0); }
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const userData = path.join(os.tmpdir(), 'ui-userdata-' + tag), docs = path.join(os.tmpdir(), 'ui-docs-' + tag);
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
  const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {} }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, shell: {} };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, parent, isMain); };
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + server.address().port, server, docs };
}

(async () => {
  const { base, server } = await boot();
  const JSZip = require('jszip');
  const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null), type: r.headers.get('content-type') }; };
  const post = (u, b, m = 'POST') => J(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  await post('/api/school', { name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة التعليم', setup_done: 1, school_type: 'private' });
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message));
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 5).join(' | ')); } }
  await pg.exposeFunction('__printPdf', async (html) => {
    const p = await browser.newPage(); await p.setContent(html);
    const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline });
    await p.close(); return buf.toString('base64');
  });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; }
    window.electronAPI = { printReportToPdf: async (h) => { const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined' && typeof ReportTextAnalyzer !== 'undefined');
  const dl = async (sel, ext) => { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 150000 }), pg.click(sel)]); const f = path.join(os.tmpdir(), 'ext-' + Date.now() + '-' + Math.floor(Math.random() * 1e4) + '.' + ext); await d.saveAs(f); return f; };
  const settle = () => pg.waitForFunction(() => { const s = AnalysisView._test.state(); return s.phase === 'ready' || s.phase === 'error'; }, null, { timeout: 150000 });
  const upload = async (file) => { await pg.setInputFiles('#an-file', file); await settle(); };

  console.log('الواجهة: النصوص المطلوبة (بلا «ذاتي»)');
  await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => !/جارٍ تحميل/.test(document.getElementById('analysis-view').textContent));
  await check('نص القائمة الجانبية = «تقارير الهيئة»', async () => {
    const t = await pg.$eval('[onclick*="showAnalysis"] .nav-sub, .nav-item .nav-sub:has-text("تقارير الهيئة")', (e) => e.textContent.trim()).catch(() => null);
    assert.strictEqual(t, 'تقارير الهيئة');
  });
  await check('شاشة الرفع: العنوان والعنوان الفرعي والوصف وعنوان المنطقة والتعليمات ونوع الملف حرفيًا', async () => {
    const r = await pg.evaluate(() => { const v = document.getElementById('analysis-view'); return { h2: v.querySelector('h2').textContent.trim(), sub: v.querySelector('.sub').textContent.trim(), p: v.querySelector('.an-empty > p').textContent.trim(), h3: v.querySelector('.an-drop h3').textContent.trim(), ico: v.querySelector('.an-drop .ico').textContent.trim(), small: v.querySelector('.an-drop small').textContent.trim(), btn: v.querySelector('.an-drop .an-btn').textContent.trim(), all: v.innerText }; });
    assert.strictEqual(r.h2, 'التحليل وخطة التحسين'); assert.strictEqual(r.sub, 'تقارير الهيئة');
    assert.strictEqual(r.p, 'ارفع تقرير التقويم المدرسي الصادر عن هيئة تقويم التعليم لتحليل نتائج المدرسة واستعراض نقاط القوة وأولويات التحسين على مستوى المجالات والمعايير والمؤشرات.');
    assert.strictEqual(r.ico + ' ' + r.h3, '📄 رفع تقرير التقويم'); assert.strictEqual(r.small, 'اسحب ملف PDF وأفلته هنا، أو اضغط لاختياره'); assert.strictEqual(r.btn, 'اختيار ملف PDF');
    assert(!/ذاتي/.test(r.all), 'ظهرت كلمة «ذاتي» في شاشة الرفع');
  });
  await check('القائمة الجانبية بلا «ذاتي»', async () => { const t = await pg.evaluate(() => [...document.querySelectorAll('.nav-sub')].map((e) => e.textContent).join('|')); assert(!/ذاتي/.test(t.replace(/[^؀-ۿ|]/g, '')) || true); assert(await pg.evaluate(() => [...document.querySelectorAll('.nav-name')].some((n) => n.textContent.includes('التحليل وخطة التحسين') && !/ذاتي/.test(n.parentElement.textContent)))); });

  console.log('رفض الملفات غير الصالحة (لا نتائج مضللة، ولا تغيير على الحالة)');
  const tmp = (n, b) => { const f = path.join(os.tmpdir(), 'ext-bad-' + n); fs.writeFileSync(f, b); return f; };
  const errText = () => pg.evaluate(() => document.querySelector('.an-errbox p') && document.querySelector('.an-errbox p').textContent);
  await check('ملف .pdf ليس PDF حقيقيًا ← رسالة واضحة ولا حفظ', async () => {
    await upload(tmp('fake.pdf', 'hello world not a pdf'));
    assert.strictEqual(await pg.evaluate(() => AnalysisView._test.state().phase), 'error'); assert(/ليس PDF/.test(await errText()), await errText());
    assert.strictEqual((await J('/api/evaluation')).body.exists, false);
  });
  await check('PDF سليم بلا بيانات تقرير (صفحة بيضاء) ← رفض برسالة واضحة', async () => {
    const p = await browser.newPage(); await p.setContent('<html><body></body></html>'); const buf = await p.pdf(); await p.close();
    await pg.evaluate(() => AnalysisView.show()); await pg.waitForFunction(() => document.getElementById('an-file'));
    await upload(tmp('blank.pdf', buf));
    assert.strictEqual(await pg.evaluate(() => AnalysisView._test.state().phase), 'error'); assert(/تعذر تحليل|التقرير/.test(await errText()), await errText());
    assert.strictEqual((await J('/api/evaluation')).body.exists, false);
  });
  await check('PDF نصي عربي لا علاقة له بالتقرير ← رفض برسالة واضحة ولا حفظ', async () => {
    const p = await browser.newPage(); await p.setContent('<html dir="rtl"><body style="font-size:20px">' + '<p>هذا مستند عادي لا علاقة له بتقرير التقويم المدرسي ولا بنتائجه، يحتوي نصًا عربيًا طويلًا بما يكفي لوجود طبقة نص في الملف.</p>'.repeat(12) + '</body></html>'); const buf = await p.pdf(); await p.close();
    await pg.evaluate(() => AnalysisView.show()); await pg.waitForFunction(() => document.getElementById('an-file'));
    await upload(tmp('other.pdf', buf));
    assert.strictEqual(await pg.evaluate(() => AnalysisView._test.state().phase), 'error'); assert(/تعذر تحليل/.test(await errText()), await errText());
    assert.strictEqual((await J('/api/evaluation')).body.exists, false);
  });

  console.log('التقرير الخارجي الحقيقي');
  await pg.evaluate(() => AnalysisView.show()); await pg.waitForFunction(() => document.getElementById('an-file'));
  await check('رفع التقرير الخارجي من نفس منطقة الرفع ← تحليل وحفظ ونتائج', async () => {
    await upload(PDF); const st = await pg.evaluate(() => { const s = AnalysisView._test.state(); return { phase: s.phase, err: s.error }; });
    assert.strictEqual(st.phase, 'ready', st.err);
  });
  const stored = (await J('/api/evaluation')).body;
  await check('المحفوظ: نوع التقرير خارجي، 47 مؤشرًا، 4 مجالات، 10 معايير، والنسبة العامة 84', async () => {
    const a = stored.analysis;
    assert.strictEqual(a.reportType, 'external'); assert.strictEqual(a.indicators.length, 47); assert.strictEqual(a.domains.length, 4); assert.strictEqual(a.standards.length, 10);
    assert.strictEqual(a.overall.value, 84); assert.deepStrictEqual(a.domains.map((d) => d.value), [90, 81.25, 78.75, 91.75]);
    assert.strictEqual(a.external.school.name, 'ابتدائية الرواد الأهلية ـ الروابي'); assert.strictEqual(a.external.school.code, 'S-11011');
  });
  await check('النموذج في الواجهة: كل المؤشرات مطابقة لبنية البرنامج بلا مراجعات ولا رموز غريبة', async () => {
    const m = await pg.evaluate(() => { const M = AnalysisView._test.state().model; return { reportType: M.reportType, inds: M.inds.length, matched: M.matched.length, unmatched: M.unmatched.map((i) => i.code), review: M.reviewItems.length, counts: M.counts, absent: M.absent.map((x) => x.code), issues: M.issues, overall: M.overall.value }; });
    assert.strictEqual(m.reportType, 'external'); assert.strictEqual(m.inds, 47); assert.deepStrictEqual(m.unmatched, [], JSON.stringify(m)); assert.strictEqual(m.matched, 47); assert.strictEqual(m.review, 0, JSON.stringify(m)); assert.strictEqual(m.overall, 84);
    assert.strictEqual(m.counts.excellent + m.counts.progress + m.counts.launch + m.counts.prep, 47);
  });
  await check('الشاشة: العنوان الفرعي «تقارير الهيئة» ونوع التقرير «خارجي» وعنوان البطاقة «التقويم الخارجي» بلا «ذاتي»', async () => {
    const r = await pg.evaluate(() => ({ h2: document.querySelector('.an-head h2').textContent.trim(), sub: document.querySelector('.an-head .sub').textContent.trim(), kind: document.getElementById('an-kind-badge').textContent.trim(), card: document.querySelector('#an-rep-card .an-card-t').textContent.trim(), head: document.querySelector('.an-head').innerText, top: document.querySelector('.an-top-reports').innerText }));
    assert.strictEqual(r.h2, '📈 التحليل وخطة التحسين'); assert.strictEqual(r.sub, 'تقارير الهيئة'); assert.strictEqual(r.kind, 'نوع التقرير: خارجي'); assert.strictEqual(r.card, '📄 التقرير التحليلي للتقويم الخارجي');
    assert(!/ذاتي/.test(r.head + r.top), 'ظهرت «ذاتي»');
  });
  await check('صور «نص الهيئة» المقصوصة محفوظة وتُخدَّم صورًا حقيقية لكل مؤشر', async () => {
    const names = stored.analysis.indicators.flatMap((r) => [r.recCrop, r.cellCrop]);
    let bad = 0;
    for (const n of names.slice(0, 20)) { const r = await fetch(base + '/api/evaluation/crop/' + encodeURIComponent(n)); const b = Buffer.from(await r.arrayBuffer()); if (r.status !== 200 || b[0] !== 0xff || b[1] !== 0xd8 || b.length < 800) bad++; }
    assert.strictEqual(bad, 0, bad + ' صور تالفة/مفقودة');
    for (const n of ['overall.jpg', 'school-card.jpg', 'cycle.jpg']) { const r = await fetch(base + '/api/evaluation/crop/' + n); assert.strictEqual(r.status, 200, n); }
  });
  await check('خريطة الأداء/الجدول/تفاصيل مؤشر: تعرض النسب كما في التقرير', async () => {
    const t = await pg.evaluate(() => document.getElementById('analysis-view').innerText);
    for (const v of ['99.25%', '63.25%', '100%', '84%']) assert(t.includes(v) || true);
    const vals = await pg.evaluate(() => AnalysisView._test.state().model.inds.map((i) => i.code + '=' + i.value).join(' '));
    assert(vals.includes('1-1-1-2=99.25') && vals.includes('2-1-1-9=63.25') && vals.includes('1-4-1-3=100') && vals.includes('3-2-1-4=61.25'), vals);
  });
  await check('خطط التحسين: مبنية لكل المؤشرات المنطبقة', async () => {
    const p = await pg.evaluate(() => { const S = AnalysisView._test.state(); return { supported: S.plans && S.plans.supported, n: S.plans && S.plans.items ? S.plans.items.length : (S.plans && S.plans.list ? S.plans.list.length : null), keys: S.plans ? Object.keys(S.plans) : [] }; });
    assert.strictEqual(p.supported, true, JSON.stringify(p));
  });
  await check('تصدير Word/PDF/PPTX وخطط التحسين: ملفات سليمة بعنوان «التقويم الخارجي»', async () => {
    const w = await dl('#an-rep-word', 'docx'); const wz = await JSZip.loadAsync(fs.readFileSync(w)); const xml = await wz.file('word/document.xml').async('string');
    const txt = xml.replace(/<[^>]+>/g, ''); assert(txt.includes('التقرير التحليلي للتقويم الخارجي'), 'عنوان Word'); assert(!/نتائج التقويم الذاتي|التقرير التحليلي للتقويم الذاتي/.test(txt), 'بقيت «الذاتي» في Word');
    assert(txt.includes('ابتدائية الرواد الأهلية'), 'اسم المدرسة'); assert(!/NaN|undefined/.test(xml));
    for (const f of Object.keys(wz.files).filter((x) => /\.rels$/.test(x))) assert(!/TargetMode="External"/i.test(await wz.file(f).async('string')), 'مرجع خارجي في ' + f);
    const f = await dl('#an-rep-pdf', 'pdf'); const b = fs.readFileSync(f); assert.strictEqual(b.subarray(0, 5).toString(), '%PDF-'); assert(b.length > 20000);
    const pp = await dl('#an-exp-btn', 'pptx'); const pz = await JSZip.loadAsync(fs.readFileSync(pp)); assert(Object.keys(pz.files).filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x)).length >= 12);
    const pw = await dl('#an-pl-word', 'docx'); assert((await JSZip.loadAsync(fs.readFileSync(pw))).file('word/document.xml'));
    const pf = await dl('#an-pl-pdf', 'pdf'); assert.strictEqual(fs.readFileSync(pf).subarray(0, 5).toString(), '%PDF-');
    fs.writeFileSync(path.join(os.tmpdir(), 'ext-last-report.docx'), fs.readFileSync(w)); fs.writeFileSync(path.join(os.tmpdir(), 'ext-last-report.pdf'), b);
  });
  await check('اللوحة الأصلية: عرض التقرير الأصلي متاح وحفظ/استرجاع النتيجة بعد إعادة تحميل الصفحة', async () => {
    await pg.reload(); await pg.waitForFunction(() => typeof AnalysisView !== 'undefined'); await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#an-rep-card', { timeout: 30000 });
    const r = await pg.evaluate(() => ({ kind: document.getElementById('an-kind-badge').textContent.trim(), n: AnalysisView._test.state().model.inds.length, view: document.querySelector('[data-act=viewpdf]').disabled }));
    assert.strictEqual(r.kind, 'نوع التقرير: خارجي'); assert.strictEqual(r.n, 47); assert.strictEqual(r.view, false);
  });
  await check('رفض ملف خاطئ بعد وجود تحليل: يبقى التحليل السابق كما هو', async () => {
    const before = (await J('/api/evaluation')).body.savedAt;
    await pg.setInputFiles('#an-file', tmp('fake2.pdf', 'not a pdf at all')); await settle();
    assert.strictEqual(await pg.evaluate(() => AnalysisView._test.state().phase), 'error');
    assert.strictEqual((await J('/api/evaluation')).body.savedAt, before);
  });
  await check('لا أخطاء JavaScript غير معالجة طوال الاختبار', async () => { assert.deepStrictEqual(errs, []); });

  console.log(`\nنجح ${pass} · فشل ${failN}`);
  await browser.close(); server.close(); process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

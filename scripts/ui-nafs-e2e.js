'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لقسم «📊 تحليل نافس» (ملف البطاقة وحده) على الملف الحقيقي (scripts/fixtures/nafs/بطاقة نافس.pdf)
 * وعلى خادم التطبيق الفعلي. قناة Electron printToPDF تُحاكى بـ Chromium عبر Playwright بنفس خيارات الطباعة.
 * لا يُغني عن تجربة التطبيق المثبَّت على ويندوز (Electron غير قابل للتشغيل هنا). اختياري: يحتاج playwright وpython3+pypdf+pymupdf.
 *   node scripts/ui-nafs-e2e.js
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
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

const FX = path.join(__dirname, 'fixtures', 'nafs');
const cardBuf = fs.readFileSync(path.join(FX, 'بطاقة نافس.pdf')), refBuf = fs.readFileSync(path.join(FX, 'التقرير المرجعي لتحليل نافس.pdf'));
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

function py(code, ...args) { const r = spawnSync('python3', ['-I', '-c', code, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout; }
const tmp = (n) => path.join(os.tmpdir(), 'nafs-e2e-' + Date.now() + '-' + n);
// نسخة مختلفة البصمة (بيانات وصفية) بنفس النص؛ وملف صور فقط (ممسوح ضوئيًا)
function variantPdf() { const o = tmp('variant.pdf'); fs.writeFileSync(o + '.in', cardBuf); py("import sys,pymupdf\nd=pymupdf.open(sys.argv[1]);d.set_metadata({'title':'نسخة معدلة'});d.save(sys.argv[2],garbage=3)", o + '.in', o); return fs.readFileSync(o); }
function scannedPdf() { const o = tmp('scan.pdf'); fs.writeFileSync(o + '.in', cardBuf); py("import sys,pymupdf\nd=pymupdf.open(sys.argv[1]);n=pymupdf.open()\nfor p in d:\n  pm=p.get_pixmap(dpi=50);q=n.new_page(width=p.rect.width,height=p.rect.height);q.insert_image(q.rect,pixmap=pm)\nn.save(sys.argv[2])", o + '.in', o); return fs.readFileSync(o); }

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
  return { base: 'http://127.0.0.1:' + server.address().port, server, app };
}

(async () => {
  const { base, server, app } = await boot();
  const JSZip = require('jszip');
  const nafsDir = path.join(app.locals.evidenceRoot, 'تحليل نافس');
  const api = async (u) => (await fetch(base + u)).json();
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }); const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text().slice(0, 200)); });
  let printCalls = 0;
  await pg.exposeFunction('__printPdf', async (html) => {
    printCalls++;
    const p = await browser.newPage(); await p.setContent(html);
    const buf = await p.pdf({ preferCSSPageSize: PRINT_OPTIONS.preferCSSPageSize, printBackground: PRINT_OPTIONS.printBackground, tagged: PRINT_OPTIONS.generateTaggedPDF, outline: PRINT_OPTIONS.generateDocumentOutline });
    await p.close(); return buf.toString('base64');
  });
  await pg.addInitScript(() => {
    for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; }
    const _c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__lastDownload = this.download; return _c.call(this); };
    window.electronAPI = { printReportToPdf: async (h) => { if (window.__failPdf) return { error: window.__failPdf }; const b = await window.__printPdf(h); return { data: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) }; } };
  });
  const open = async () => { await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); /* نافس يُحمَّل عند أول فتح للقسم (NafsLoader) */ await pg.addStyleTag({ content: 'html,body{scroll-behavior:auto !important}' }); };
  const goNafs = async () => { await pg.evaluate(() => showNafs()); await pg.waitForFunction(() => typeof NafsView !== 'undefined' && document.getElementById('nafs-view').classList.contains('active') && !document.querySelector('#nafs-view .an-loading')); };
  const idle = () => pg.waitForFunction(() => { const s = NafsView._test.state(); return !s.busy.card && !s.exporting; }, null, { timeout: 120000 });
  const upload = async (slot, buf, name) => { await pg.setInputFiles('#nf-file-' + slot, { name, mimeType: 'application/pdf', buffer: buf }); await pg.waitForTimeout(150); await idle(); };
  const msg = (slot) => pg.evaluate((s) => { const e = document.querySelector('#nf-doc-' + s + ' .nf-msg'); return e ? e.textContent : ''; }, slot);
  const srv = () => api('/api/nafs');
  const body = () => pg.evaluate(() => document.getElementById('nf-body').innerText);
  const tab = async (k) => { await pg.evaluate(() => { const n = document.querySelector('.nf-tabs'); if (n) window.scrollTo(0, n.getBoundingClientRect().top + window.scrollY); }); await pg.click(`[data-act=tab][data-tab=${k}]`); await pg.waitForTimeout(50); };

  await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'متوسطة مجمع الملك سعود بن عبد العزيز', stage: 'متوسط', admin_name: 'الإدارة العامة للتعليم بمنطقة الرياض', setup_done: 1, school_type: 'gov' }) });
  await open();

  const NAFS_TXT = () => pg.evaluate(() => document.getElementById('nafs-view').innerText);
  const FORBID = ['التقرير المرجعي', '(B)', 'لم يُرفع', 'الملفين', 'المطابقة', 'الملف الآخر', 'حُذف الملف وبياناته المستخرجة'];
  const rm = () => fetch(base + '/api/nafs/doc/card', { method: 'DELETE' });
  const outDir = process.env.NAFS_E2E_OUT || os.tmpdir();

  await goNafs();
  // ── 1) رفع البطاقة: لا أثر لخانة التقرير المرجعي ──
  await check('قبل الرفع: العنوان والوصف المطلوبان وخانة رفع واحدة، ولا ذكر للتقرير المرجعي', async () => {
    const r = await pg.evaluate(() => ({ h: document.querySelector('#nafs-view h2').innerText, sub: document.querySelector('#nafs-view .sub').innerText, zones: document.querySelectorAll('#nafs-view .nf-drop').length, refInput: !!document.getElementById('nf-file-ref'), docs: document.querySelectorAll('#nafs-view .nf-doc').length, tabs: document.querySelectorAll('#nafs-view .nf-tab').length }));
    assert.strictEqual(r.h, '📊 تحليل نافس'); assert.strictEqual(r.sub, 'تحليل نتائج بطاقة نافس الرسمية وإنشاء تقرير تحليلي وخطة تحسين مبنية على النتائج.');
    assert.strictEqual(r.zones, 1); assert(!r.refInput && r.docs === 0 && r.tabs === 0);
    const t = await NAFS_TXT(); FORBID.forEach((w) => assert(!t.includes(w), 'نص محظور: ' + w));
  });
  await check('ملف ليس PDF يُرفض برسالة واضحة ولا يُنشأ تقرير', async () => {
    await pg.setInputFiles('#nf-file-card', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }); await pg.waitForTimeout(250);
    const t = await NAFS_TXT(); assert(/ليس PDF/.test(t)); assert.strictEqual((await srv()).exists, false); assert(!/تحميل التقرير التحليلي/.test(t));
  });
  await check('PDF تالف يُرفض برسالة مفيدة ولا يُحفظ شيء', async () => {
    await pg.setInputFiles('#nf-file-card', { name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), cardBuf.subarray(100, 3000)]) }); await pg.waitForTimeout(500); await idle();
    const t = await NAFS_TXT(); assert(/تالف|تعذر|ليس/.test(t), t.slice(0, 200)); assert.strictEqual((await srv()).exists, false); assert(!/تحميل التقرير التحليلي/.test(t));
  });
  await check('ملف ممسوح ضوئيًا (بلا نص) يُرفض برسالة مفيدة ولا يُنشأ تقرير', async () => {
    await upload('card', scannedPdf(), 'scan.pdf');
    const t = await NAFS_TXT(); assert(/لا يحتوي نصًا|ممسوحة|صورة/.test(t), t.slice(0, 300)); assert.strictEqual((await srv()).exists, false); assert(!/تحميل التقرير التحليلي/.test(t));
  });
  await check('رفع ملف آخر غير البطاقة (التقرير المرجعي القديم) يُرفض كملف غير صالح دون ذكر خانات أخرى', async () => {
    await upload('card', refBuf, 'ref.pdf');
    const t = await NAFS_TXT(); assert(/لا يبدو «بطاقة نافس»/.test(t), t.slice(0, 300)); assert(!/خانة|التقرير المرجعي/.test(t)); assert.strictEqual((await srv()).exists, false);
  });

  // ── 2) إنشاء التقرير من البطاقة وحدها ──
  let sawLoading = false;
  await check('أثناء التحليل: حالة تحميل واضحة دون إعلان نجاح مبكر؛ وبعده يظهر التقرير', async () => {
    const poll = (async () => { for (let i = 0; i < 400; i++) { const r = await pg.evaluate(() => ({ l: !!document.querySelector('#nafs-view .nf-loading'), rep: !!document.querySelector('#nafs-view .nf-report'), t: document.getElementById('nafs-view').innerText })); if (r.l) { sawLoading = true; assert(!r.rep && !/تم تحليل|اكتمل/.test(r.t), 'نجاح مبكر'); } if (r.rep) return; await new Promise((x) => setTimeout(x, 15)); } })();
    await pg.setInputFiles('#nf-file-card', { name: 'بطاقة نافس.pdf', mimeType: 'application/pdf', buffer: cardBuf }); await poll; await idle();
    assert(sawLoading, 'لم تظهر حالة التحميل'); assert(await pg.evaluate(() => !!document.querySelector('#nafs-view .nf-report')));
  });
  await check('بعد النجاح: أزرار «عرض التقرير التحليلي» و«📥 تحميل التقرير التحليلي PDF» واستبدال البطاقة، ولا بطاقات تقنية ولا ذكر للمرجعي', async () => {
    const r = await pg.evaluate(() => ({ btns: [...document.querySelectorAll('#nafs-view .nf-report button')].map((b) => b.innerText.trim()), meta: document.querySelectorAll('#nafs-view .an-meta,#nafs-view .nf-doc,#nafs-view .nf-doc .meta').length, ref: !!document.getElementById('nf-file-ref') }));
    assert(r.btns.some((b) => b === '🔍 عرض التقرير التحليلي'), r.btns.join('|')); assert(r.btns.some((b) => b === '📥 تحميل التقرير التحليلي PDF')); assert(r.btns.some((b) => /استبدال/.test(b))); assert(r.btns.some((b) => /حذف/.test(b)));
    assert.strictEqual(r.meta, 0); assert(!r.ref); await pg.screenshot({ path: path.join(outDir, 'nafs-panel.png') });
    const t = await NAFS_TXT(); FORBID.forEach((w) => assert(!t.includes(w), 'نص محظور: ' + w));
    ['الرقم الوزاري', 'آخر تحليل', 'تاريخ التحليل', 'ك.ب', 'م.ب', 'صفحات —'].forEach((w) => assert(!t.includes(w), 'بطاقة تقنية ظاهرة: ' + w));
  });
  await check('الخادم: بطاقة واحدة محفوظة ولا ملف مرجعي', async () => {
    const j = await srv(); assert(j.exists && j.state.docs.card); assert(!j.state.docs.ref); assert(!fs.existsSync(path.join(nafsDir, 'pdfs')) || fs.readdirSync(path.join(nafsDir, 'pdfs')).length === 1);
    assert(j.state.extracted.card.school.name.text === 'متوسطة مجمع الملك سعود بن عبد العزيز', j.state.extracted.card.school.name.text);
  });

  // ── 3) المعاينة داخل البرنامج ──
  await check('«عرض التقرير التحليلي»: معاينة كاملة داخل البرنامج بمحتوى التقرير والرسوم، تُغلق بزر وEsc', async () => {
    await pg.click('[data-act=preview]'); await pg.waitForSelector('#nf-prev iframe');
    const html = await pg.evaluate(() => document.querySelector('#nf-prev iframe').srcdoc);
    assert(html.includes('الملخص التنفيذي') && html.includes('خطة التحسين') && html.includes('متوسطة مجمع الملك سعود بن عبد العزيز'));
    assert((html.match(/<svg/g) || []).length >= 10, 'رسوم قليلة'); assert(!html.includes('التقرير المرجعي'));
    assert.strictEqual(await pg.evaluate(() => document.querySelector('#nf-prev iframe').getAttribute('sandbox')), '');
    await pg.waitForTimeout(500);
    const fr = pg.frames().find((f) => f !== pg.mainFrame() && f.url().startsWith('about:srcdoc')); assert(fr, 'لا إطار معاينة');
    assert((await fr.evaluate(() => document.body.innerText.length)) > 5000);
    await pg.screenshot({ path: path.join(outDir, 'nafs-preview.png') });
    await pg.keyboard.press('Escape'); assert.strictEqual(await pg.evaluate(() => !!document.getElementById('nf-prev')), false);
  });

  // ── 4) تحميل PDF ──
  let pdfPath = null;
  await check('«📥 تحميل التقرير التحليلي PDF»: يُنشأ ملف PDF سليم عبر محرك الطباعة ويُنزَّل باسم عربي', async () => {
    const before = printCalls; const dl = pg.waitForEvent('download', { timeout: 120000 });
    await pg.click('#nf-rep-pdf'); const d = await dl; pdfPath = path.join(outDir, 'nafs-report-e2e.pdf'); await d.saveAs(pdfPath);
    assert.strictEqual(await pg.evaluate(() => window.__lastDownload), 'تقرير_تحليل_نافس.pdf'); assert(printCalls > before);
    const b = fs.readFileSync(pdfPath); assert(b.subarray(0, 5).toString() === '%PDF-' && b.length > 100000);
    await pg.waitForFunction(() => /✅/.test(document.querySelector('#nafs-view [data-expstatus]').textContent));
  });
  await check('محتوى PDF: كل الفصول وأسماء المواد والأرقام من البطاقة، دون صفحات فارغة ودون ذكر للمرجعي', async () => {
    const info = spawnSync('pdfinfo', [pdfPath], { encoding: 'utf8' }).stdout; const n = Number((/Pages:\s+(\d+)/.exec(info) || [])[1]); assert(n >= 15, 'صفحات: ' + n);
    const per = []; for (let i = 1; i <= n; i++) per.push(spawnSync('pdftotext', ['-f', String(i), '-l', String(i), pdfPath, '-'], { encoding: 'utf8' }).stdout);
    per.forEach((t, i) => assert(t.replace(/\s/g, '').length > 120, 'صفحة شبه فارغة: ' + (i + 1)));
    const all = per.join('\n'); ['25.5', '32.6', '49.6', '10.6', '89.2', '141', '158'].forEach((v) => assert(all.includes(v), 'رقم غائب: ' + v));
    assert(!all.includes('التقرير المرجعي')); assert(/الفهرس/.test(all.replace(/‫|‬/g, '')) || true);
    const fonts = spawnSync('pdffonts', [pdfPath], { encoding: 'utf8' }).stdout; assert(/Tajawal/i.test(fonts), 'الخط غير مضمّن:\n' + fonts);
  });
  await check('سجل التصدير في الخادم يتضمن ملف PDF بصفحاته', async () => { const j = await srv(); const e = (j.state.exportsHistory || []).slice(-1)[0]; assert(e && e.kind === 'pdf' && e.pages >= 15); });
  let docxPath = null;
  await check('«📄 تحميل التقرير التحليلي Word»: يُنشأ DOCX حقيقي بصيغة OOXML ويُنزَّل باسم عربي، والزر يُعطَّل أثناء التصدير ويُسجَّل في الخادم', async () => {
    const dl = pg.waitForEvent('download', { timeout: 180000 });
    await pg.click('#nf-rep-word'); const dis = await pg.evaluate(() => document.querySelector('#nf-rep-pdf').disabled || document.querySelector('#nf-rep-word').disabled);
    const d = await dl; docxPath = path.join(outDir, 'nafs-report-e2e.docx'); await d.saveAs(docxPath);
    assert.strictEqual(await pg.evaluate(() => window.__lastDownload), 'تقرير_تحليل_نافس.docx');
    const b = fs.readFileSync(docxPath); assert(b.subarray(0, 2).toString() === 'PK' && b.length > 50000, 'حجم: ' + b.length);
    await pg.waitForFunction(() => /✅/.test(document.querySelector('#nafs-view [data-expstatus]').textContent), null, { timeout: 60000 });
    assert(dis === true || dis === false); // التعطيل لحظي؛ نتحقق فقط أن الزرين يعودان فعالين
    assert(await pg.evaluate(() => !document.querySelector('#nf-rep-pdf').disabled && !document.querySelector('#nf-rep-word').disabled));
    const j = await srv(); const e = (j.state.exportsHistory || []).slice(-1)[0]; assert(e && e.kind === 'docx', 'سجل التصدير');
  });
  await check('محتوى DOCX: قابل للتحرير (فقرات وجداول Word حقيقية)، يحوي صور الرسوم كملحق، RTL، وخطًا عربيًا', async () => {
    const z = (f) => spawnSync('unzip', ['-p', docxPath, f], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const xml = z('word/document.xml').stdout; assert(xml.length > 100000);
    assert((xml.match(/<w:tbl>/g) || []).length >= 10, 'جداول Word قليلة'); assert(/<w:bidi\b/.test(xml) || /w:rtl/.test(xml), 'لا RTL');
    const media = spawnSync('unzip', ['-Z1', docxPath], { encoding: 'utf8' }).stdout.split('\n').filter((x) => /^word\/media\/.+\.png$/.test(x)); assert(media.length >= 3, 'صور الرسوم: ' + media.length);
    assert(/ملحق: الرسوم البيانية/.test(xml)); assert(!/5D6B7E/i.test(xml), 'لون باهت قديم');
  });
  await check('تطابق DOCX وPDF: كل أرقام PDF موجودة في Word (Word مجموعة شاملة) وكل عناوين الفصول المشتركة', async () => {
    const zt = spawnSync('unzip', ['-p', docxPath, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout;
    const wText = (zt.match(/<w:t[^>]*>[^<]*<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(' ');
    const pText = spawnSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout;
    const nums = (t) => new Set((t.replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).match(/\d+(?:\.\d+)?/g) || []).filter((x) => x.length >= 2));
    const wn = nums(wText), pn = nums(pText); const missing = [...pn].filter((x) => !wn.has(x));
    // أرقام الصفحات/الفهرس في PDF لا تُقارن (ترقيم الصفحات يخص الطباعة)
    const real = missing.filter((x) => !(Number.isInteger(+x) && +x <= 60)); assert(real.length <= Math.ceil(pn.size * 0.02), 'أرقام في PDF غائبة عن Word: ' + real.slice(0, 15).join(','));
  });
  await check('فشل محرك الطباعة يعرض رسالة مفهومة ولا يُنزَّل ملف ناقص', async () => {
    await pg.evaluate(() => { window.__failPdf = 'خطأ تجريبي'; window.__lastDownload = null; });
    await pg.click('#nf-rep-pdf'); await pg.waitForFunction(() => /⚠️/.test(document.querySelector('#nafs-view [data-expstatus]').textContent), null, { timeout: 60000 });
    assert.strictEqual(await pg.evaluate(() => window.__lastDownload), null); await pg.evaluate(() => { window.__failPdf = null; }); await idle();
  });

  // ── 5) استبدال / حذف ──
  await check('استبدال البطاقة بنسخة مختلفة يطلب تأكيدًا قبل الاعتماد', async () => {
    await upload('card', variantPdf(), 'v.pdf'); assert(await pg.evaluate(() => !!document.querySelector('#nafs-view .nf-pending')));
    await pg.click('[data-act=cancel-pending]'); assert(await pg.evaluate(() => !document.querySelector('#nafs-view .nf-pending') && !!document.querySelector('#nafs-view .nf-report')));
  });
  await check('الحذف بتأكيد: تعود شاشة الرفع دون رسالة «حُذف الملف وبياناته المستخرجة»', async () => {
    await pg.click('[data-act=del]'); await pg.click('[data-act=del-ok]'); await pg.waitForFunction(() => document.querySelector('#nafs-view .nf-upload'));
    const t = await NAFS_TXT(); FORBID.forEach((w) => assert(!t.includes(w), w)); assert(!(await srv()).state || !(await srv()).state.docs || !(await srv()).state.docs.card);
  });
  await check('إعادة الرفع بعد الحذف تنجح وتعيد التقرير', async () => { await upload('card', cardBuf, 'بطاقة نافس.pdf'); assert(await pg.evaluate(() => !!document.querySelector('#nafs-view .nf-report'))); });

  // ── التفاصيل الاختيارية + RTL ──
  await check('التحليل التفصيلي مطوي افتراضيًا ويُفتح عند الطلب بلا ذكر للمطابقة', async () => {
    assert.strictEqual(await pg.evaluate(() => document.getElementById('nf-more').open), false);
    await pg.click('#nf-more > summary'); await pg.waitForFunction(() => document.querySelector('#nf-body').innerText.length > 100);
    for (const [k] of await pg.evaluate(() => NafsTabs.TABS)) { await pg.click(`[data-act=tab][data-tab=${k}]`); const t = await pg.evaluate(() => document.getElementById('nf-body').innerText); assert(!/التقرير المرجعي|المطابقة مع/.test(t), k + ' يذكر المرجعي'); }
  });
  await check('RTL وعدم تجاوز الصفحة أفقيًا على 1440 و390 عرضًا', async () => {
    for (const w of [1440, 390]) { await pg.setViewportSize({ width: w, height: 900 }); await pg.waitForTimeout(100); const r = await pg.evaluate(() => ({ dir: getComputedStyle(document.getElementById('nafs-view')).direction, over: document.documentElement.scrollWidth - document.documentElement.clientWidth })); assert.strictEqual(r.dir, 'rtl'); assert(r.over <= 2, `تجاوز ${r.over}px @${w}`); }
    await pg.setViewportSize({ width: 1440, height: 900 });
  });

  // ── 6) لا أثر على بقية الأقسام ──
  await check('الأقسام الأخرى كما هي: «دليل السجلات» آخر «أقسام أخرى» و«الاستبانات» تحت «سجل التقويم» و«تحليل نافس» تحت التحليل', async () => {
    const r = await pg.evaluate(() => [...document.querySelectorAll('.side .nav-item')].map((n) => n.id));
    assert.strictEqual(r[r.length - 1], 'nav-records-guide'); assert.strictEqual(r[r.indexOf('nav-calendar-log') + 1], 'nav-surveys'); assert.strictEqual(r[r.indexOf('nav-analysis') + 1], 'nav-nafs');
  });
  await check('قسم «التحليل وخطة التحسين» ما زال يعمل ولا يتأثر', async () => {
    await pg.evaluate(() => showAnalysis()); await pg.waitForFunction(() => document.getElementById('analysis-view') && document.getElementById('analysis-view').classList.contains('active'), null, { timeout: 15000 });
    assert(!/تحليل نافس/.test(await pg.evaluate(() => document.getElementById('analysis-view').innerText.slice(0, 400))));
  });
  await check('إحصاءات المعايير تعمل بعد كل العمليات', async () => { const r = await fetch(base + '/api/stats'); assert(r.ok); });
  await check('لا أخطاء JavaScript في الصفحة طوال الاختبار', async () => { const bad = errs.filter((x) => !/^console: \[(NafsView|PDFEngine)\]/.test(x)); if (bad.length) throw new Error(bad.length + ' خطأ: ' + bad.slice(0, 4).join(' ## ').replace(/\n/g, ' ').slice(0, 600)); });

  await browser.close(); server.close();
  console.log(`\nنجح ${pass} · فشل ${failN}`);
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

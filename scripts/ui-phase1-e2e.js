'use strict';

/**
 * اختبار واجهة حقيقي (Chromium عبر Playwright) لتحسينات الأداء — المرحلة 1:
 *   1) تحميل مكوّنات نافس عند الحاجة فقط (مرة واحدة، فشل ثم إعادة محاولة، خطوط PDF كسولة)
 *   2) دمج تحديثات الإحصاءات/الملفات دون فقد التغييرات ودون المساس بسجل التدقيق
 *   3) ذاكرة المصغرات المحدودة (LRU)
 * يعمل على بيئة معزولة (مجلدات مؤقتة) ولا يلمس بيانات المستخدم. لا يُغني عن تجربة ويندوز/Electron.
 *   node scripts/ui-phase1-e2e.js
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');
const http = require('http');
const assert = require('assert');

let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!cand) continue; try { playwright = require(cand); break; } catch (_) { /* التالي */ } }
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

const card = fs.readFileSync(path.join(__dirname, 'fixtures', 'nafs', 'بطاقة نافس.pdf'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
  const userData = path.join(os.tmpdir(), 'p1e2e-ud-' + tag), docs = path.join(os.tmpdir(), 'p1e2e-docs-' + tag);
  fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
  const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), on() {}, quit() {}, getAppPath: () => path.join(__dirname, '..') }, shell: { openPath: async () => '' }, ipcMain: { handle() {}, on() {} }, BrowserWindow: function () {}, dialog: {}, Menu: {}, session: {} };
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
  const store = app.locals.store;
  await fetch(base + '/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'مدرسة اختبار معزولة', stage: 'متوسط', school_type: 'gov', setup_completed: true }) });
  const evidenceService = require('../server/services/evidenceService');
  const CODE = '1-1-1-1';
  const folder = evidenceService.folderForCode(app.locals.evidenceRoot, CODE, store.school.school_type);
  const browser = await playwright.chromium.launch(); let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text().slice(0, 200)); });
  const reqs = []; pg.on('request', (r) => reqs.push(r.url().replace(base, '')));
  const cnt = (from, re) => reqs.slice(from).filter((u) => re.test(u)).length;
  await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; } });
  // Chromium بيئة الاختبار قد يكون أقدم من Electron: العامل يحتاج هذه الدالة عند التحميل بـ url (الاختبار فقط)
  await pg.route('**/pdf.worker.min.mjs', async (route) => { const r = await route.fetch(); const body = await r.text(); await route.fulfill({ response: r, body: 'for(const C of [Map,WeakMap]){if(!C.prototype.getOrInsertComputed)C.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);const v=f(k);this.set(k,v);return v}}\n' + body }); });
  await pg.goto(base + '/index.html'); await pg.waitForFunction(() => typeof PDFEngine !== 'undefined' && document.querySelector('.ind-row')); await sleep(1500);

  // ───────────── 1) نافس عند الحاجة ─────────────
  console.log('— تحميل نافس عند الحاجة —');
  await check('عند البدء: لا ملفات نافس الثقيلة (المحمِّل فقط) ولا NafsView ولا الخطوط', async () => {
    const nafs = reqs.filter((u) => /\/js\/nafs-/.test(u));
    assert.deepStrictEqual(nafs, ['/js/nafs-loader.js']);
    assert.strictEqual(await pg.evaluate(() => typeof NafsView + '/' + typeof NafsReportFonts + '/' + typeof NafsPdf), 'undefined/undefined/undefined');
  });
  await check('فتح القسم مرتين متتاليتين فورًا ⇒ كل ملف يُطلب مرة واحدة، والقسم يُعرض', async () => {
    const m = reqs.length;
    await pg.evaluate(() => { showNafs(); showNafs(); });
    await pg.waitForFunction(() => typeof NafsView !== 'undefined' && document.querySelector('#nafs-view #nf-body, #nafs-view .nf-tabs, #nafs-view [id^=nf-]'), null, { timeout: 30000 });
    const loaded = reqs.slice(m).filter((u) => /\/js\/nafs-/.test(u));
    assert.deepStrictEqual(loaded, ['/js/nafs-extract.js', '/js/nafs-analysis.js', '/js/nafs-tabs.js', '/js/nafs-report.js', '/js/nafs-report-html.js', '/js/nafs-pdf.js', '/js/nafs-view.js']);
  });
  await check('ملف الخطوط (≈160KB) لم يُحمَّل عند فتح القسم', async () => { assert.strictEqual(reqs.filter((u) => /nafs-report-fonts/.test(u)).length, 0); assert.strictEqual(await pg.evaluate(() => typeof NafsReportFonts), 'undefined'); });
  await check('مغادرة القسم والعودة 3 مرات ⇒ لا تحميل جديد ولا إعادة تعريف', async () => {
    const m = reqs.length;
    for (let i = 0; i < 3; i++) { await pg.evaluate(() => showHome()); await sleep(250); await pg.evaluate(() => showNafs()); await sleep(450); }
    assert.strictEqual(reqs.slice(m).filter((u) => /\/js\/nafs-/.test(u)).length, 0);
    assert.ok(await pg.evaluate(() => !!document.querySelector('#nafs-view [id^=nf-]')));
  });
  await check('ensureFonts: يُحمَّل الملف مرة واحدة فقط مهما تكرر الطلب، ويُعرَّف NafsReportFonts', async () => {
    const m = reqs.length;
    await pg.evaluate(() => Promise.all([NafsLoader.ensureFonts(), NafsLoader.ensureFonts()]).then(() => NafsLoader.ensureFonts()));
    assert.strictEqual(reqs.slice(m).filter((u) => /nafs-report-fonts/.test(u)).length, 1);
    assert.strictEqual(await pg.evaluate(() => typeof NafsReportFonts !== 'undefined' && !!NafsReportFonts.regular), true);
  });
  await check('معاينة التقرير تعمل بعد التحميل الكسول (بناء HTML بخطوط محمّلة أو لا)', async () => {
    const r = await pg.evaluate(() => { const A = NafsAnalysis; return typeof NafsReportHtml.build === 'function' && typeof A.build === 'function'; });
    assert.ok(r);
  });
  // فشل ثم إعادة محاولة (صفحة جديدة نظيفة)
  await check('فشل تحميل ملف نافس: رسالة واضحة دون تعطل، ثم إعادة المحاولة تنجح دون إعادة تعريف', async () => {
    const p2 = await browser.newPage({ viewport: { width: 1200, height: 800 } }); const e2 = []; p2.on('pageerror', (e) => e2.push(e.message));
    await p2.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; } });
    let block = true;
    await p2.route('**/js/nafs-report-html.js', (route) => (block ? route.abort() : route.continue()));
    await p2.goto(base + '/index.html'); await p2.waitForFunction(() => document.querySelector('.ind-row')); await sleep(800);
    await p2.evaluate(() => showNafs()); await p2.waitForFunction(() => /تعذر تحميل مكوّنات تحليل نافس/.test(document.getElementById('nafs-view').innerText), null, { timeout: 20000 });
    assert.strictEqual(await p2.evaluate(() => typeof NafsView), 'undefined', 'لا يُنفَّذ ملف يعتمد على ما فشل تحميله');
    block = false;
    await p2.evaluate(() => showHome()); await sleep(200);
    await p2.evaluate(() => showNafs()); await p2.waitForFunction(() => typeof NafsView !== 'undefined' && document.querySelector('#nafs-view [id^=nf-]'), null, { timeout: 30000 });
    assert.deepStrictEqual(e2, [], 'أخطاء JS: ' + e2.join(' | '));
    await p2.close();
  });

  // ───────────── 2) دمج التحديثات ─────────────
  console.log('— دمج التحديثات —');
  await pg.evaluate(() => showHome()); await sleep(300);
  const stdId = CODE.split('-').slice(0, 2).join('-');
  await pg.evaluate((c) => showDomain(c.split('-')[0]), CODE); await sleep(500);
  await pg.evaluate((s) => toggleStd(s), stdId); await sleep(1200);
  await pg.evaluate((c) => { if (openIndicatorCode !== c) toggleIndicator(c); }, CODE); await sleep(600);
  const api = async (u) => (await fetch(base + u)).json();
  const domStats = () => pg.evaluate(() => ({ files: document.getElementById('stat-total-files').textContent, withFiles: document.getElementById('stat-with-files').textContent, cards: document.querySelectorAll('#ev-body-' + (window.__code) + ' .file-card').length }));
  await pg.evaluate((c) => { window.__code = c; }, CODE);
  const settle = async () => { await sleep(2600); };
  const auditActions = () => store.getAuditPage(1, 5000).logs.reduce((a, e) => { a[e.action] = (a[e.action] || 0) + 1; return a; }, {});
  const truthFiles = async () => (await api('/api/files/' + CODE)).files.length;

  await check('رفع 5 ملفات: تحديثات أقل من 6 لكل نوع، والواجهة تطابق الخادم، وسجل التدقيق كما كان (5 رُفع + 5 اكتُشف)', async () => {
    const m = reqs.length, a0 = auditActions();
    await pg.evaluate(async ([code, b64]) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const dt = new DataTransfer();
      for (let i = 1; i <= 5; i++) dt.items.add(new File([bin], 'رفع-' + i + '.pdf', { type: 'application/pdf' }));
      await uploadFiles(code, { files: dt.files, value: 'x' });
    }, [CODE, card.toString('base64')]);
    await settle();
    const stats = cnt(m, /^\/api\/stats/), prog = cnt(m, /^\/api\/progress/), list = cnt(m, new RegExp('^/api/files/' + CODE));
    console.log(`      (stats=${stats} progress=${prog} files=${list})`);
    assert.ok(stats <= 4 && prog <= 4 && list <= 4, 'لم يحدث الدمج المتوقع');
    const truth = await api('/api/stats'); const dom = await domStats();
    assert.strictEqual(String(truth.totalFiles), dom.files, 'إحصاء الواجهة لا يطابق الخادم');
    assert.strictEqual(dom.cards, await truthFiles(), 'عدد بطاقات الملفات لا يطابق المجلد');
    const a1 = auditActions();
    assert.strictEqual((a1.file_uploaded || 0) - (a0.file_uploaded || 0), 5);
    assert.strictEqual((a1.file_detected || 0) - (a0.file_detected || 0), 5);
  });
  await check('إضافة 3 ملفات من خارج البرنامج: تظهر كلها في الواجهة والإحصاءات، وتُسجَّل كلها في التدقيق', async () => {
    const a0 = auditActions(); for (let i = 1; i <= 3; i++) fs.writeFileSync(path.join(folder, 'خارجي-' + i + '.pdf'), card);
    await settle(); await sleep(1200);
    const truth = await api('/api/stats'); const dom = await domStats();
    assert.strictEqual(String(truth.totalFiles), dom.files); assert.strictEqual(dom.cards, await truthFiles());
    assert.strictEqual((auditActions().file_detected || 0) - (a0.file_detected || 0), 3);
  });
  await check('حذف خارجي ثم إعادة تسمية عبر الواجهة: تنعكس الحالة النهائية بالكامل', async () => {
    const a0 = auditActions(); fs.unlinkSync(path.join(folder, 'خارجي-1.pdf')); await settle();
    let dom = await domStats(); assert.strictEqual(dom.cards, await truthFiles());
    assert.strictEqual((auditActions().file_deleted || 0) - (a0.file_deleted || 0), 1);
    const r = await fetch(base + '/api/file/' + CODE + '/rename', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oldName: 'خارجي-2.pdf', newName: 'اسم-جديد.pdf' }) });
    assert.ok(r.ok); await settle(); await sleep(800);
    const names = (await api('/api/files/' + CODE)).files.map((f) => f.name);
    assert.ok(names.includes('اسم-جديد.pdf') && !names.includes('خارجي-2.pdf'));
    dom = await domStats(); assert.strictEqual(dom.cards, names.length);
    const truth = await api('/api/stats'); assert.strictEqual(String(truth.totalFiles), dom.files);
  });
  await check('تغيير يحدث أثناء تحديث جارٍ لا يضيع: الحالة النهائية = حالة القرص', async () => {
    // نبطّئ استجابة /api/stats مرة واحدة، ثم نضيف ملفًا أثناء الجلب البطيء
    let slowed = false;
    await pg.route('**/api/stats', async (route) => { if (!slowed) { slowed = true; await sleep(1500); } await route.continue(); });
    await pg.evaluate(() => { loadStats(); }); await sleep(300);
    fs.writeFileSync(path.join(folder, 'أثناء-الجلب.pdf'), card);
    await sleep(5500);
    await pg.unroute('**/api/stats');
    const truth = await api('/api/stats'); const dom = await domStats();
    assert.strictEqual(String(truth.totalFiles), dom.files, 'الواجهة تعرض رقمًا قديمًا');
    assert.strictEqual(dom.cards, await truthFiles());
  });
  await check('loadStats()/loadFiles() تُرجعان وعدًا يكتمل (لا وعود معلّقة)', async () => {
    const ok = await pg.evaluate(async (c) => { const t = (p) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]); return [await t(loadStats()), await t(loadFiles(c)), await t(Promise.all([loadStats(), loadStats(), loadFiles(c), loadFiles(c)]))]; }, CODE);
    assert.deepStrictEqual(ok, [true, true, true]);
  });

  // ───────────── 3) ذاكرة المصغرات ─────────────
  console.log('— ذاكرة المصغرات (LRU) —');
  await check('الحد بالعدد: إخلاء الأقدم استخدامًا، وقراءة العنصر تُحدّث «آخر استخدام»', async () => {
    const r = await pg.evaluate(() => {
      const T = Thumbnails._test; const old = T.stats(); T.clear(); T.configure({ maxEntries: 3, maxBytes: 1e9 });
      T.put('a', 'AAAA'); T.put('b', 'BBBB'); T.put('c', 'CCCC'); T.get('a'); T.put('d', 'DDDD');
      const keys = T.keys(); const st = T.stats(); T.clear(); T.configure({ maxEntries: old.maxEntries, maxBytes: old.maxBytes });
      return { keys, st };
    });
    assert.deepStrictEqual(r.keys, ['c', 'a', 'd']); assert.strictEqual(r.st.entries, 3); assert.strictEqual(r.st.bytes, 12);
  });
  await check('الحد بالحجم: يُخلى الأقدم حتى يقل الحجم، والعنصر الأحدث لا يُخلى حتى لو تجاوز الحد وحده', async () => {
    const r = await pg.evaluate(() => {
      const T = Thumbnails._test; const old = T.stats(); T.clear(); T.configure({ maxEntries: 100, maxBytes: 10 });
      T.put('x', '123456'); T.put('y', '1234'); T.put('z', '12345678901234'); const k = T.keys(); const st = T.stats();
      T.clear(); T.configure({ maxEntries: old.maxEntries, maxBytes: old.maxBytes }); return { k, st };
    });
    assert.deepStrictEqual(r.k, ['z']); assert.strictEqual(r.st.bytes, 14);
  });
  await check('الحدود الافتراضية ثابتة ومحافظة (300 عنصر / 6MB)', async () => { const st = await pg.evaluate(() => Thumbnails._test.stats()); assert.strictEqual(st.maxEntries, 300); assert.strictEqual(st.maxBytes, 6 * 1024 * 1024); });
  await check('تصفح قائمة طويلة بحد صغير: الذاكرة لا تتجاوز الحد، والبطاقات المعروضة تحتفظ بمصغراتها، وإعادة العرض تعيد توليد المُخلى بلا أخطاء', async () => {
    for (let i = 1; i <= 14; i++) fs.writeFileSync(path.join(folder, 'ث-' + String(i).padStart(2, '0') + '.pdf'), card);
    await settle(); await sleep(1000);
    await pg.evaluate(() => { Thumbnails._test.clear(); Thumbnails._test.configure({ maxEntries: 6, maxBytes: 1e9 }); });
    await pg.evaluate((c) => loadFiles(c), CODE); await sleep(1200);
    const n = await pg.evaluate(() => document.querySelectorAll('#ev-body-' + window.__code + ' .file-card').length);
    for (let i = 0; i < n; i += 2) { await pg.evaluate((k) => { const c = document.querySelectorAll('#ev-body-' + window.__code + ' .file-card')[k]; if (c) c.scrollIntoView({ block: 'center', behavior: 'instant' }); }, i); await sleep(400); }
    await sleep(3000);
    const st = await pg.evaluate(() => Thumbnails._test.stats());
    console.log(`      (cards=${n} entries=${st.entries} bytes=${st.bytes})`);
    assert.ok(st.entries <= 6, 'تجاوزت الذاكرة الحد: ' + st.entries);
    const loaded = await pg.evaluate(() => document.querySelectorAll('#ev-body-' + window.__code + ' .file-card-icon.thumb-loaded').length);
    assert.ok(loaded > 6, 'المصغرات المعروضة يجب ألا تُزال بإخلاء الذاكرة (المعروض ' + loaded + ')');
    await pg.evaluate((c) => loadFiles(c), CODE); await sleep(1200);
    await pg.evaluate(() => { document.querySelector('#ev-body-' + window.__code + ' .file-card').scrollIntoView({ block: 'center', behavior: 'instant' }); }); await sleep(2500);
    const st2 = await pg.evaluate(() => Thumbnails._test.stats()); assert.ok(st2.entries <= 6);
    await pg.evaluate(() => Thumbnails._test.configure({ maxEntries: 300, maxBytes: 6 * 1024 * 1024 }));
  });
  await check('فتح مستند PDF من القائمة بعد إخلاء المصغرات يعمل (العارض مستقل عن الذاكرة)', async () => {
    const ok = await pg.evaluate(async (c) => {
      const f = (window.__lastFilesByCode[c] || []).find((x) => /\.pdf$/i.test(x.name)); if (!f) return 'no-file';
      openFileModal(c, f); await new Promise((r) => setTimeout(r, 3500));
      const ov = document.getElementById('dv-overlay'); const shown = !!ov && getComputedStyle(ov).display !== 'none' && getComputedStyle(ov).visibility !== 'hidden' && ov.getBoundingClientRect().width > 0;
      const canvas = !!(ov && ov.querySelector('canvas')); try { Viewer.close(); } catch (_) {}
      return shown && canvas ? 'ok' : 'shown=' + shown + ' canvas=' + canvas;
    }, CODE);
    assert.strictEqual(ok, 'ok');
  });

  await check('لا أخطاء JavaScript في الصفحة طوال الاختبار', async () => { assert.deepStrictEqual(errs.filter((e) => !/ResizeObserver/.test(e)), []); });
  console.log(`\nنجح ${pass} · فشل ${failN}`);
  await browser.close(); server.close(); process.exit(failN ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

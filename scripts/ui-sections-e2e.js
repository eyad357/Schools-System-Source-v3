'use strict';

/**
 * اختبار «الاستبانات» (قسم رئيسي مستقل أسفل «سجل التقويم») و«دليل السجلات» (بلا مصدر محتوى) والتسميات الجديدة —
 * على خادم التطبيق الفعلي (في نفس العملية، electron مُحاكى) + واجهة حقيقية في Chromium عبر Playwright.
 * «إعادة التشغيل» هنا = إنشاء createApp() جديد على نفس مجلد البيانات (لا يثبت سلوك المثبَّت الحقيقي).
 * يتطلب playwright وpdftotext وpython3 مع pymupdf (أدوات اختبار فقط).
 */
const path = require('path'), os = require('os'), fs = require('fs'), Module = require('module'), http = require('http'), assert = require('assert');
const { spawnSync } = require('child_process');
let playwright = null;
for (const cand of ['playwright', process.env.PLAYWRIGHT_MODULE, '/opt/npm-tools/node_modules/playwright']) { if (!cand) continue; try { playwright = require(cand); break; } catch (_) {} }
if (!playwright) { console.log('SKIPPED: مكتبة playwright غير متوفرة — لم يُنفَّذ اختبار الواجهة.'); process.exit(0); }

const tag = Date.now() + '-' + Math.floor(Math.random() * 1e5);
const userData = path.join(os.tmpdir(), 'sec-userdata-' + tag), docs = path.join(os.tmpdir(), 'sec-docs-' + tag);
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(docs, { recursive: true });
process.env.SCHOOL_APP_TEST_INSTALL_DIR = docs;
const fakeElectron = { app: { isPackaged: false, getPath: (n) => (n === 'userData' ? userData : n === 'documents' ? docs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on() {}, quit() {} }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: class {}, ipcMain: { handle() {} }, ipcRenderer: {}, contextBridge: { exposeInMainWorld() {} }, screen: {} };
const origLoad = Module._load;
Module._load = function (r, p, m) { if (r === 'electron') return fakeElectron; return origLoad.call(this, r, p, m); };
async function boot() {
  for (const k of Object.keys(require.cache)) if (k.includes(path.sep + 'server' + path.sep) && !k.includes('node_modules')) delete require.cache[k];
  const { createApp } = require('../server/app');
  const app = await createApp(); const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + server.address().port, server };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  let { base, server } = await boot();
  const J = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, body: await r.json().catch(() => null), r }; };
  const up = (sec, name, buf) => J(`/api/sections/${sec}/upload`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-filename': encodeURIComponent(name) }, body: buf });
  let pass = 0, failN = 0;
  async function check(n, fn) { try { await fn(); pass++; console.log('  ✔', n); } catch (e) { failN++; console.log('  ✘', n, '→', (e.message || '').split('\n').slice(0, 4).join(' | ')); } }
  const pdfBuf = fs.readFileSync(path.join(__dirname, '..', 'server', 'data', 'evidence-guide', 'guide-d1.pdf')); // ملف PDF محلي حقيقي يُستخدم مدخلًا للرفع فقط

  console.log('API — «الاستبانات»');
  await J('/api/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'مدرسة الاختبار', stage: 'ابتدائي', admin_name: 'إدارة', setup_done: 1, school_type: 'gov' }) });
  await check('«الاستبانات» folder physically exists right after startup (before any upload) and the API sees it (no «المجلد غير موجود»)', async () => {
    const dir = path.join(docs, 'معايير التقويم والاعتماد المدرسي', 'الاستبانات');
    assert.ok(fs.existsSync(dir) && fs.statSync(dir).isDirectory());
    const l = (await J('/api/sections/surveys/files')).body; assert.strictEqual(l.folderExists, true); assert.deepStrictEqual(l.files, []);
  });
  await check('multi upload to surveys (pdf + png + txt) succeeds; each listed with name/ext/size', async () => {
    for (const [n, b] of [['استبانة-أولياء-الأمور.pdf', pdfBuf], ['صورة.png', PNG], ['ملاحظات.txt', Buffer.from('نص حقيقي')]]) assert.strictEqual((await up('surveys', n, b)).status, 200, n);
    const l = (await J('/api/sections/surveys/files')).body; assert.strictEqual(l.files.length, 3);
    for (const f of l.files) { assert.ok(f.name && f.ext && f.size && f.modified); }
  });
  await check('uploads to surveys do NOT appear in «سجل التقويم» nor «من نحن؟»', async () => {
    assert.strictEqual((await J('/api/sections/calendar-log/files')).body.files.length, 0);
    assert.strictEqual((await J('/api/sections/about/files')).body.files.length, 0);
  });
  await check('files uploaded to calendar-log/about remain separate; deleting a survey leaves them untouched', async () => {
    assert.strictEqual((await up('calendar-log', 'cal.png', PNG)).status, 200); assert.strictEqual((await up('about', 'ab.png', PNG)).status, 200);
    assert.strictEqual((await J('/api/sections/surveys/file/' + encodeURIComponent('صورة.png'), { method: 'DELETE' })).status, 200);
    assert.strictEqual((await J('/api/sections/surveys/files')).body.files.length, 2);
    assert.strictEqual((await J('/api/sections/calendar-log/files')).body.files.length, 1);
    assert.strictEqual((await J('/api/sections/about/files')).body.files.length, 1);
    assert.strictEqual((await J('/api/sections/surveys/file/' + encodeURIComponent('cal.png'))).status, 404, 'a calendar-log file must not be reachable/deletable via surveys');
    assert.strictEqual((await J('/api/sections/surveys/file/' + encodeURIComponent('cal.png'), { method: 'DELETE' })).status, 404);
  });
  await check('validation unchanged: executable / empty / traversal names rejected', async () => {
    assert.ok([400, 415].includes((await up('surveys', 'x.exe', Buffer.from('MZ....'))).status));
    assert.ok([400, 415].includes((await up('surveys', 'e.pdf', Buffer.alloc(0))).status));
    const t = await J('/api/sections/surveys/file/' + encodeURIComponent('../cal.png')); assert.ok([404, 400].includes(t.status));
  });
  await check('storage is independent: surveys live in their own folder, a sibling of «من نحن» / «سجل التقويم» (not inside either)', async () => {
    const root = path.join(docs, 'معايير التقويم والاعتماد المدرسي');
    assert.ok(fs.existsSync(path.join(root, 'الاستبانات')), 'own folder');
    assert.ok(!fs.existsSync(path.join(root, 'سجل التقويم', 'الاستبانات')), 'not inside calendar-log');
    assert.ok(fs.readdirSync(path.join(root, 'الاستبانات')).some((f) => f.endsWith('.pdf')));
  });
  await check('legacy migration: a survey folder left inside «سجل التقويم» by the previous build is moved, not lost', async () => {
    const paths = require('../electron/utils/paths'); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    fs.mkdirSync(path.join(tmp, 'سجل التقويم', 'الاستبانات'), { recursive: true }); fs.writeFileSync(path.join(tmp, 'سجل التقويم', 'الاستبانات', 'قديم.txt'), 'x');
    const d = paths.getSurveysDir(tmp); assert.ok(fs.existsSync(path.join(d, 'قديم.txt'))); assert.ok(!fs.existsSync(path.join(tmp, 'سجل التقويم', 'الاستبانات')));
  });
  await check('an unknown section is still 404', async () => { assert.strictEqual((await J('/api/sections/nope/files')).status, 404); });

  await check('cleanup of API-phase files (so the UI phase starts from an empty surveys list) while keeping 1 file each in calendar-log/about', async () => {
    for (const f of (await J('/api/sections/surveys/files')).body.files) assert.strictEqual((await J('/api/sections/surveys/file/' + encodeURIComponent(f.name), { method: 'DELETE' })).status, 200);
    assert.strictEqual((await J('/api/sections/surveys/files')).body.files.length, 0);
    assert.strictEqual((await J('/api/sections/calendar-log/files')).body.files.length, 1);
  });

  const browser = await playwright.chromium.launch();
  const newPage = async () => {
    const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await pg.addInitScript(() => { for (const C of [Map, WeakMap]) { if (!C.prototype.getOrInsertComputed) C.prototype.getOrInsertComputed = function (k, f) { if (this.has(k)) return this.get(k); const v = f(k); this.set(k, v); return v; }; if (!C.prototype.getOrInsert) C.prototype.getOrInsert = function (k, v) { if (this.has(k)) return this.get(k); this.set(k, v); return v; }; } });
    pg.errs = []; pg.on('pageerror', (e) => pg.errs.push(e.message));
    pg.on('dialog', (d) => d.accept());
    await pg.goto(base + '/index.html'); await pg.waitForFunction(() => document.querySelector('#nav-records-guide')); await pg.waitForTimeout(400);
    return pg;
  };
  const clean = (s) => s.replace(/\s+/g, ' ').trim();

  console.log('UI');
  let pg = await newPage();
  await check('sidebar: «الاستبانات» is a MAIN nav item directly after «سجل التقويم»; «دليل السجلات» is the LAST item of «أقسام أخرى»', async () => {
    const r = await pg.evaluate(() => {
      const kids = [...document.querySelectorAll('.side-nav-scroll > *')];
      const ids = kids.filter((k) => k.classList.contains('nav-item')).map((k) => k.id);
      const hi = kids.findIndex((k) => k.classList.contains('side-hdr') && k.textContent.trim() === 'أقسام أخرى');
      const after = kids.slice(hi + 1).filter((k) => k.classList.contains('nav-item')).map((k) => k.id);
      const sHdr = kids.slice(0, kids.findIndex((k) => k.id === 'nav-surveys')).filter((k) => k.classList.contains('side-hdr')).map((k) => k.textContent.trim());
      return { ids, after, lastId: kids[kids.length - 1].id, sHdr, inGroup: kids.findIndex((k) => k.id === 'nav-surveys') < hi, name: document.querySelector('#nav-surveys .nav-name').textContent.trim() };
    });
    assert.strictEqual(r.ids[r.ids.indexOf('nav-calendar-log') + 1], 'nav-surveys', r.ids.join(','));
    assert.ok(r.inGroup && r.sHdr.length === 1 && r.sHdr[0] === 'التنقل', 'surveys is in the main group, not «أقسام أخرى»: ' + r.sHdr);
    assert.ok(r.name.includes('الاستبانات'));
    assert.deepStrictEqual(r.after, ['nav-settings', 'nav-audit', 'nav-backup', 'nav-records-guide']);
    assert.strictEqual(r.lastId, 'nav-records-guide');
  });
  await check('rename: sidebar shows «التحليل وخطة التحسين» + «تقارير الهيئة» (بلا «ذاتي»); old names are gone from visible text', async () => {
    const t = clean(await pg.textContent('#nav-analysis')); assert.ok(t.includes('التحليل وخطة التحسين') && t.includes('تقارير الهيئة') && !/ذاتي/.test(t), t);
    assert.ok(!/التحليل والتقييم|تقرير الهيئة ونتائجه/.test(await pg.evaluate(() => document.body.innerText)));
    await pg.evaluate(() => showAnalysis()); await pg.waitForSelector('#analysis-view.active'); await pg.waitForTimeout(500);
    const v = clean(await pg.evaluate(() => document.getElementById('analysis-view').innerText));
    assert.ok(v.includes('التحليل وخطة التحسين') && v.includes('تقارير الهيئة') && !/ذاتي/.test(v), v.slice(0, 200));
    assert.ok(!/التحليل والتقييم|تقرير الهيئة ونتائجه/.test(v));
  });
  await check('click «الاستبانات» opens its OWN page directly (no need to open «سجل التقويم»); calendar-log page has no surveys UI; empty state shown', async () => {
    await pg.click('#nav-surveys'); await pg.waitForTimeout(600);
    const r = await pg.evaluate(() => ({ active: document.getElementById('section-view-surveys').classList.contains('active'), nav: document.getElementById('nav-surveys').classList.contains('active'), calActive: document.getElementById('section-view-calendar-log').classList.contains('active'), empty: (document.querySelector('#section-view-surveys .evidence-empty-text') || {}).innerText || '', calHas: !!document.getElementById('section-view-calendar-log').querySelector('#sec-body-surveys,[id*=surveys]') }));
    assert.ok(r.active && r.nav && !r.calActive && !r.calHas); assert.ok(/لا توجد/.test(r.empty), 'empty state: ' + r.empty);
  });
  await check('UI multi-upload to «الاستبانات» (3 files), list shows name + type + size; success toast; calendar-log list unchanged', async () => {
    const calBefore = JSON.stringify((await J('/api/sections/calendar-log/files')).body.files.map((f) => f.name));
    const dir = path.join(os.tmpdir(), 'up-' + tag); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'استبانة-المعلمين.pdf'), pdfBuf); fs.writeFileSync(path.join(dir, 'استبانة-الطلاب.png'), PNG); fs.writeFileSync(path.join(dir, 'ملاحظات-2.txt'), 'نص');
    await pg.setInputFiles('#section-view-surveys input[type=file]', [{ name: 'استبانة-المعلمين.pdf', mimeType: 'application/pdf', buffer: pdfBuf }, { name: 'استبانة-الطلاب.png', mimeType: 'image/png', buffer: PNG }, { name: 'ملاحظات-2.txt', mimeType: 'text/plain', buffer: Buffer.from('نص') }]);
    try { await pg.waitForFunction(() => document.querySelectorAll('#sec-body-surveys .file-card').length === 3, null, { timeout: 8000 }); } catch (e) { throw new Error('DEBUG toasts=' + (await pg.evaluate(() => document.getElementById('subsection-surveys').innerText.slice(0,500).replace(/\n/g,' ~ ') + '|TOAST:' + [...document.querySelectorAll('.toast')].map(t=>t.innerText).join('~'))) + ' api=' + JSON.stringify((await J('/api/sections/surveys/files')).body.files.map((f) => f.name)) + ' errs=' + pg.errs.join(';')); }
    const toast = await pg.evaluate(() => document.body.innerText.includes('تم رفع 3/3'));
    assert.ok(toast, 'success toast');
    const cards = await pg.evaluate(() => [...document.querySelectorAll('#sec-body-surveys .file-card')].map((c) => c.innerText.replace(/\s+/g, ' ')));
    assert.ok(cards.some((c) => c.includes('استبانة-المعلمين.pdf') && /PDF/.test(c)) && cards.some((c) => /PNG/.test(c)) && cards.some((c) => /TXT/.test(c)), cards.join(' || '));
    assert.strictEqual(JSON.stringify((await J('/api/sections/calendar-log/files')).body.files.map((f) => f.name)), calBefore);
  });
  await check('a rejected file shows a failure message and nothing is stored', async () => {
    await pg.setInputFiles('#section-view-surveys input[type=file]', [{ name: 'bad.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }]); await pg.waitForTimeout(800);
    assert.strictEqual(await pg.evaluate(() => document.querySelectorAll('#sec-body-surveys .file-card').length), 3);
    assert.ok(await pg.evaluate(() => /غير مدعوم|مرفوض|لم يُرفع|لا يمكن|مسموح/.test(document.body.innerText)), 'a visible rejection message');
  });
  await check('open a survey PDF in the in-app viewer (real pages rendered); close', async () => {
    await pg.evaluate(() => { const c = [...document.querySelectorAll('#sec-body-surveys .file-card')].find((x) => x.innerText.includes('استبانة-المعلمين.pdf')); c.click(); });
    await pg.waitForSelector('#dv-overlay.open', { timeout: 8000 });
    await pg.waitForFunction(() => document.querySelectorAll('#dv-pdf-pages canvas').length >= 1, null, { timeout: 20000 });
    assert.ok((await pg.textContent('#dv-filename')).includes('استبانة-المعلمين'));
    await pg.evaluate(() => Viewer.close()); await pg.waitForTimeout(200);
  });
  await check('delete one survey from the UI: only it disappears; calendar-log/about untouched', async () => {
    await pg.evaluate(() => { const c = [...document.querySelectorAll('#sec-body-surveys .file-card')].find((x) => x.innerText.includes('ملاحظات-2.txt')); c.querySelector('.file-card-del').click(); });
    await pg.waitForFunction(() => document.querySelectorAll('#sec-body-surveys .file-card').length === 2, null, { timeout: 5000 });
    assert.strictEqual((await J('/api/sections/calendar-log/files')).body.files.length, 1); assert.strictEqual((await J('/api/sections/about/files')).body.files.length, 1);
  });
  await pg.close();

  console.log('Restart persistence (new createApp on the same data dir)');
  await new Promise((r) => server.close(r)); ({ base, server } = await boot());
  await check('after restart the 2 surveys are still listed, valid, and viewable in the UI', async () => {
    const l = (await J('/api/sections/surveys/files')).body.files; assert.strictEqual(l.length, 2);
    const f = l.find((x) => x.name.includes('المعلمين')); const r = await fetch(`${base}/api/sections/surveys/file/${encodeURIComponent(f.name)}`); assert.strictEqual(r.status, 200); assert.ok(Buffer.from(await r.arrayBuffer()).equals(pdfBuf));
    const p2 = await newPage(); await p2.evaluate(() => showSection('surveys')); await p2.waitForFunction(() => document.querySelectorAll('#sec-body-surveys .file-card').length === 2, null, { timeout: 8000 });
    await p2.evaluate(() => { [...document.querySelectorAll('#sec-body-surveys .file-card')].find((x) => x.innerText.includes('المعلمين')).click(); });
    await p2.waitForFunction(() => document.querySelectorAll('#dv-pdf-pages canvas').length >= 1, null, { timeout: 20000 }); await p2.close();
  });

  console.log('UI — «دليل السجلات»');
  pg = await newPage();
  const GUIDE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'data', 'records-guide', 'records-guide.json'), 'utf8'));
  await check('API /api/records-guide serves the structured data read-only (POST/PUT/DELETE refused)', async () => {
    const r = await J('/api/records-guide'); assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body.meta, GUIDE.meta);
    for (const m of ['POST', 'PUT', 'DELETE']) assert.strictEqual((await J('/api/records-guide', { method: m })).status, 405, m);
  });
  const reqs = []; pg.on('request', (q) => reqs.push(q.url()));
  await check('«دليل السجلات» page: starts at «خطة المدرسة التشغيلية» (nothing before), RTL, every record is one unit with its codes + ALL bullets, none dropped', async () => {
    await pg.click('#nav-records-guide'); await pg.waitForSelector('#records-guide-body .rg-rec', { timeout: 8000 });
    const r = await pg.evaluate(() => ({
      on: document.getElementById('section-view-records-guide').classList.contains('active'),
      nav: document.getElementById('nav-records-guide').classList.contains('active'),
      first: document.querySelector('#records-guide-body .rg-doc-h').textContent,
      firstRec: document.querySelector('#records-guide-body .rg-rec h4').textContent,
      recs: [...document.querySelectorAll('#records-guide-body .rg-rec')].map((c) => ({ n: c.querySelector('h4').textContent.replace('🗂️', '').trim(), codes: [...c.querySelectorAll('.rg-code')].map((x) => x.textContent), b: [...c.querySelectorAll('li')].map((x) => x.textContent) })),
      docs: document.querySelectorAll('#records-guide-body .rg-doc').length,
      text: document.getElementById('records-guide-body').innerText,
      dir: getComputedStyle(document.getElementById('records-guide-body')).direction,
      avoid: getComputedStyle(document.querySelector('.rg-rec')).breakInside,
      imgs: document.querySelectorAll('#records-guide-body img, #records-guide-body canvas').length, hasFoot: !!document.querySelector('#records-guide-body .rg-foot'),
      upload: !!document.querySelector('#section-view-records-guide input[type=file]'), viewer: !!document.querySelector('#dv-overlay.open'),
    }));
    assert.ok(r.on && r.nav && !r.upload && !r.viewer && r.imgs === 0);
    assert.ok(r.first.includes('خطة المدرسة التشغيلية')); assert.ok(r.firstRec.includes('سجل الخطة التشغيلية'));
    for (const pre of ['الوثائق الأساسية بالإدارة المدرسية', 'منهجية بناء هذا المرجع', 'المصدر الأول', 'المصدر الثاني', 'مؤشرات 2026']) assert.ok(!r.text.includes(pre), 'content before the start is shown: ' + pre);
    const exp = GUIDE.groups.flatMap((g) => g.documents.flatMap((d) => d.records));
    assert.strictEqual(r.docs, GUIDE.meta.documents); assert.strictEqual(r.recs.length, exp.length);
    r.recs.forEach((c, i) => { assert.strictEqual(c.n, exp[i].name); assert.deepStrictEqual(c.codes, exp[i].codes); assert.deepStrictEqual(c.b, exp[i].bullets); });
    assert.strictEqual(r.dir, 'rtl'); assert.strictEqual(r.avoid, 'avoid');
    assert.ok(!reqs.some((u) => /fawazhs/.test(u)), 'no request to any external source');
    // آخر ما في الملف ظاهر
    assert.ok(r.recs[r.recs.length - 1].n.includes('العمل التطوعي')); for (const bad of ['فكرة وإعداد وتصميم وتطوير الأداة', 'فاطمة', 'الأحساء', 'أداة تحليل الوثائق', 'الدليل الإجرائي للتقويم المدرسي الذاتي']) assert.ok(!r.text.includes(bad), 'attribution still shown: ' + bad); assert.ok(!r.hasFoot, 'no empty footer container');
  });
  await check('search filters records and restores them; empty query shows all', async () => {
    await pg.fill('#rg-search', 'الحالات الطارئة'); const n = await pg.evaluate(() => document.querySelectorAll('#records-guide-body .rg-rec:not(.rg-hide)').length);
    assert.ok(n >= 1 && n < 77, 'filtered ' + n); await pg.fill('#rg-search', ''); assert.strictEqual(await pg.evaluate(() => document.querySelectorAll('#records-guide-body .rg-rec:not(.rg-hide)').length), 77);
    await pg.screenshot({ path: process.env.RG_SHOT || path.join(os.tmpdir(), 'rg-page.png') });
  });
  await check('other sections still switch normally from «دليل السجلات»', async () => {
    await pg.evaluate(() => showSection('about')); assert.ok(await pg.evaluate(() => !document.getElementById('section-view-records-guide').classList.contains('active') && document.getElementById('section-view-about').classList.contains('active')));
    await pg.evaluate(() => showSection('calendar-log')); await pg.evaluate(() => showSettings()); await pg.evaluate(() => showHome());
  });
  await check('no page errors during the whole UI run', async () => { assert.deepStrictEqual(pg.errs, []); });
  await browser.close(); await new Promise((r) => server.close(r));
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

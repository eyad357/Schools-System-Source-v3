'use strict';
// «تحليل نافس» — اختبار الخادم: رفع مرحلي، اعتماد، استبدال مستقل، نسخة قديمة (409)، تغيّر الملف على القرص، سجل التصدير، الاستمرارية.
const path = require('path');
const os = require('os');
const Module = require('module');
const fakeUserData = path.join(os.tmpdir(), 'nafs-test-userdata-' + Date.now());
const fakeDocs = path.join(os.tmpdir(), 'nafs-test-docs-' + Date.now());
require('fs').mkdirSync(fakeUserData, { recursive: true });
require('fs').mkdirSync(fakeDocs, { recursive: true });
process.env.SCHOOL_APP_TEST_INSTALL_DIR = fakeDocs;
const fakeElectron = {
  app: { isPackaged: false, getPath: (n) => (n === 'userData' ? fakeUserData : n === 'documents' ? fakeDocs : os.tmpdir()), getVersion: () => '1.0.0-test', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on: () => {}, quit: () => {} },
  shell: { openPath: async () => {} }, dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showErrorBox: () => {} },
  BrowserWindow: class { constructor() {} loadURL() {} loadFile() {} once() {} on() {} show() {} focus() {} }, ipcMain: { handle: () => {} }, ipcRenderer: {}, contextBridge: { exposeInMainWorld: () => {} }, screen: {},
};
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) { if (request === 'electron') return 'electron-mock-virtual'; return origResolve.call(this, request, ...rest); };
require.cache['electron-mock-virtual'] = { id: 'electron-mock-virtual', filename: 'electron-mock-virtual', loaded: true, exports: fakeElectron };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) { if (request === 'electron') return fakeElectron; return origLoad.call(this, request, parent, isMain); };

(async () => {
  const fs = require('fs'), http = require('http'), assert = require('assert');
  const NE = require('../app/js/nafs-extract.js');
  const FX = path.join(__dirname, 'fixtures', 'nafs');
  const cardPdf = fs.readFileSync(path.join(FX, 'بطاقة نافس.pdf')), refPdf = fs.readFileSync(path.join(FX, 'التقرير المرجعي لتحليل نافس.pdf'));
  const card = NE.parseCard(JSON.parse(fs.readFileSync(path.join(FX, 'card.items.json'))));
  const ref = NE.parseReference(JSON.parse(fs.readFileSync(path.join(FX, 'ref.items.json'))));
  const cross = NE.crossCheck(card, ref);
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = path.join(app.locals.evidenceRoot, 'تحليل نافس');
  let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', e.message); } }
  const j = async (method, url, body, headers) => {
    const r = await fetch(base + url, { method, headers: Object.assign(body && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}, headers || {}), body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined });
    let data = null; try { data = await r.json(); } catch (_) { /* no body */ }
    return { status: r.status, data };
  };
  const stage = (slot, buf, name) => j('POST', '/api/nafs/stage/' + slot, buf, { 'x-filename': encodeURIComponent(name), 'content-type': 'application/pdf' });
  const cardExtract = () => ({ card: JSON.parse(JSON.stringify(card)), cross });
  const refExtract = () => ({ ref: JSON.parse(JSON.stringify(ref)), cross });
  let rev = 0;

  await check('المجلد الفعلي «تحليل نافس» موجود من لحظة التشغيل وملفا القسم الآخران لم يتأثرا', async () => {
    assert(fs.existsSync(dir) && fs.statSync(dir).isDirectory());
    assert(fs.existsSync(path.join(app.locals.evidenceRoot, 'تقرير التقويم المدرسي')));
  });
  await check('GET بلا تحليل → exists:false', async () => { const r = await j('GET', '/api/nafs'); assert.strictEqual(r.status, 200); assert.strictEqual(r.data.exists, false); });
  await check('رفض ملف غير PDF (امتداد) وPDF تالف (محتوى)', async () => {
    assert.strictEqual((await stage('card', Buffer.from('hello'), 'x.txt')).status, 415);
    const r = await stage('card', Buffer.from('not a pdf at all, long enough content'), 'x.pdf'); assert.strictEqual(r.status, 415); assert(r.data.error);
    assert.strictEqual((await stage('zzz', cardPdf, 'x.pdf')).status, 400);
  });
  let st1;
  await check('رفع مرحلي لا يغيّر الحالة المعتمدة', async () => {
    st1 = await stage('card', cardPdf, 'بطاقة نافس.pdf'); assert.strictEqual(st1.status, 200); assert(st1.data.staged && st1.data.sha256);
    assert.strictEqual((await j('GET', '/api/nafs')).data.exists, false);
    assert(!fs.existsSync(path.join(dir, 'بطاقة نافس.pdf')));
  });
  await check('اعتماد البطاقة: يحفظ الملف والبيانات ويرفع النسخة', async () => {
    const r = await j('PUT', '/api/nafs/commit', { slot: 'card', staged: st1.data.staged, originalName: 'بطاقة نافس.pdf', extracted: cardExtract(), baseRevision: 0, pages: 8 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data)); assert.strictEqual(r.data.state.revision, 1); rev = 1;
    assert(fs.existsSync(path.join(dir, 'بطاقة نافس.pdf')));
    assert.strictEqual(r.data.state.extracted.card.register.length, 111);
  });
  await check('رفض الاعتماد بنسخة قديمة (409) دون تغيير شيء', async () => {
    const s = await stage('ref', refPdf, 'ref.pdf');
    const r = await j('PUT', '/api/nafs/commit', { slot: 'ref', staged: s.data.staged, originalName: 'ref.pdf', extracted: refExtract(), baseRevision: 0 });
    assert.strictEqual(r.status, 409); assert.strictEqual(r.data.reason, 'STALE');
    assert(!fs.existsSync(path.join(dir, 'ref.pdf')));
  });
  await check('اعتماد التقرير المرجعي مستقلًا — البطاقة ثابتة', async () => {
    const s = await stage('ref', refPdf, 'التقرير المرجعي لتحليل نافس.pdf');
    const r = await j('PUT', '/api/nafs/commit', { slot: 'ref', staged: s.data.staged, originalName: 'التقرير المرجعي لتحليل نافس.pdf', extracted: refExtract(), baseRevision: rev });
    assert.strictEqual(r.status, 200); rev = r.data.state.revision; assert.strictEqual(rev, 2);
    assert(r.data.state.docs.card && r.data.state.docs.ref); assert.strictEqual(r.data.state.docs.card.originalName, 'بطاقة نافس.pdf');
  });
  await check('رفض اعتماد بيانات غير صالحة (بطاقة فاشلة) ولا يُمسّ التحليل السابق', async () => {
    const s = await stage('card', cardPdf, 'bad.pdf');
    const r = await j('PUT', '/api/nafs/commit', { slot: 'card', staged: s.data.staged, originalName: 'bad.pdf', extracted: { card: { ok: false } }, baseRevision: rev });
    assert.strictEqual(r.status, 400);
    const g = await j('GET', '/api/nafs'); assert.strictEqual(g.data.state.revision, rev); assert.strictEqual(g.data.state.docs.card.originalName, 'بطاقة نافس.pdf');
    assert(!fs.existsSync(path.join(dir, 'bad.pdf')));
  });
  await check('استبدال البطاقة بالاسم نفسه يتم في المكان (بلا نسخة مكررة)', async () => {
    const s = await stage('card', cardPdf, 'بطاقة نافس.pdf');
    const r = await j('PUT', '/api/nafs/commit', { slot: 'card', staged: s.data.staged, originalName: 'بطاقة نافس.pdf', extracted: cardExtract(), baseRevision: rev });
    assert.strictEqual(r.status, 200); rev = r.data.state.revision; assert.strictEqual(r.data.replaced, true);
    const pdfs = fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)); assert.strictEqual(pdfs.length, 2, pdfs.join(','));
  });
  await check('استبدال البطاقة باسم مختلف يحذف القديمة بعد نجاح الحفظ ويُبقي المرجعي', async () => {
    const s = await stage('card', cardPdf, 'بطاقة جديدة.pdf');
    const r = await j('PUT', '/api/nafs/commit', { slot: 'card', staged: s.data.staged, originalName: 'بطاقة جديدة.pdf', extracted: cardExtract(), baseRevision: rev });
    assert.strictEqual(r.status, 200); rev = r.data.state.revision;
    const pdfs = fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).sort(); assert.deepStrictEqual(pdfs, ['التقرير المرجعي لتحليل نافس.pdf', 'بطاقة جديدة.pdf'].sort());
  });
  await check('اسم ملف المرجعي لا يطابق اسم البطاقة (لا تصادم بين الخانتين)', async () => {
    const s = await stage('ref', refPdf, 'بطاقة جديدة.pdf');
    const r = await j('PUT', '/api/nafs/commit', { slot: 'ref', staged: s.data.staged, originalName: 'بطاقة جديدة.pdf', extracted: refExtract(), baseRevision: rev });
    assert.strictEqual(r.status, 200); rev = r.data.state.revision;
    assert.notStrictEqual(r.data.state.docs.ref.filename, r.data.state.docs.card.filename);
    assert(fs.existsSync(path.join(dir, r.data.state.docs.card.filename)) && fs.existsSync(path.join(dir, r.data.state.docs.ref.filename)));
  });
  await check('PATCH: مراجعة + مستهدف مقترح + متابعة + أولوية + حالة مبادرة، وتُحفظ', async () => {
    const r = await j('PATCH', '/api/nafs/state', { baseRevision: rev, patch: { reviews: { 'math.tgt.2023': { action: 'confirm', baseValue: 21 } }, proposed: { math: 30, reading: null }, importance: { 'math|الجبر': 'high' }, followups: { math: [{ id: 'f1', value: 27.5, label: 'قياس أول' }] }, initiatives: { 'math-1': { status: 'doing' } } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data)); rev = r.data.revision;
    const g = await j('GET', '/api/nafs'); assert.strictEqual(g.data.state.proposed.math, 30); assert.strictEqual(g.data.state.followups.math[0].value, 27.5);
  });
  await check('PATCH يرفض قيمًا غير صالحة ونسخة قديمة ومفاتيح غريبة', async () => {
    assert.strictEqual((await j('PATCH', '/api/nafs/state', { baseRevision: rev, patch: { proposed: { math: 140 } } })).status, 400);
    assert.strictEqual((await j('PATCH', '/api/nafs/state', { baseRevision: rev, patch: { importance: { a: 'x' } } })).status, 400);
    assert.strictEqual((await j('PATCH', '/api/nafs/state', { baseRevision: rev, patch: { docs: {} } })).status, 400);
    assert.strictEqual((await j('PATCH', '/api/nafs/state', { baseRevision: rev - 1, patch: { proposed: { math: 31 } } })).status, 409);
    assert.strictEqual((await j('PATCH', '/api/nafs/state', { baseRevision: rev, patch: { followups: { math: [{ value: 'abc' }] } } })).status, 400);
  });
  await check('الاستمرارية: إعادة تشغيل الخادم على المجلد نفسه تُرجع الحالة نفسها', async () => {
    const svc = require('../server/services/nafsService');
    const again = svc.read(dir); assert.strictEqual(again.revision, rev); assert.strictEqual(again.proposed.math, 30); assert.strictEqual(again.extracted.card.register.length, 111);
  });
  await check('تغيّر الملف على القرص يُكتشف (changed) ولا يُحلَّل بصمت', async () => {
    const g0 = (await j('GET', '/api/nafs')).data; assert.strictEqual(g0.files.card.changed, false);
    const p = path.join(dir, g0.state.docs.card.filename); fs.writeFileSync(p, Buffer.concat([cardPdf, Buffer.from('\n%tampered\n')]));
    const g = (await j('GET', '/api/nafs')).data; assert.strictEqual(g.files.card.changed, true); assert.strictEqual(g.files.ref.changed, false);
    // إعادة التحليل بلا sha مطابق مرفوضة
    const bad = await j('PUT', '/api/nafs/commit', { slot: 'card', staged: null, extracted: cardExtract(), baseRevision: rev, sha256: 'deadbeef' });
    assert.strictEqual(bad.status, 409);
    const ok = await j('PUT', '/api/nafs/commit', { slot: 'card', staged: null, extracted: cardExtract(), baseRevision: rev, sha256: g.files.card.currentSha256 });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data)); rev = ok.data.state.revision;
    assert.strictEqual((await j('GET', '/api/nafs')).data.files.card.changed, false);
  });
  await check('الملف الناقص من القرص يُبلَّغ عنه (missing)', async () => {
    const g0 = (await j('GET', '/api/nafs')).data; const p = path.join(dir, g0.state.docs.ref.filename); const keep = fs.readFileSync(p); fs.unlinkSync(p);
    assert.strictEqual((await j('GET', '/api/nafs')).data.files.ref.missing, true); fs.writeFileSync(p, keep);
  });
  await check('سجل التصدير: يُسجَّل Word وPDF ولا يرفع النسخة', async () => {
    const a = await j('POST', '/api/nafs/exports', { kind: 'docx', filename: 'تقرير نافس التحليلي وخطة التحسين.docx', size: 12345, revision: rev });
    const b = await j('POST', '/api/nafs/exports', { kind: 'pdf', filename: 'تقرير نافس التحليلي وخطة التحسين.pdf', size: 54321, pages: 20, revision: rev });
    assert.strictEqual(a.status, 200); assert.strictEqual(b.data.exportsHistory.length, 2);
    assert.strictEqual((await j('GET', '/api/nafs')).data.state.revision, rev);
  });
  await check('عرض الملف عبر مسار الأقسام الحالي (للعارض الداخلي)', async () => {
    const g = (await j('GET', '/api/nafs')).data; const r = await fetch(`${base}/api/sections/nafs/file/${encodeURIComponent(g.state.docs.card.filename)}`);
    assert.strictEqual(r.status, 200); const buf = Buffer.from(await r.arrayBuffer()); assert.strictEqual(buf.subarray(0, 5).toString(), '%PDF-');
  });
  await check('حذف أحد الملفين يُبقي الآخر وبياناته', async () => {
    const r = await j('DELETE', '/api/nafs/doc/ref'); assert.strictEqual(r.status, 200);
    assert(!r.data.state.docs.ref && r.data.state.docs.card && r.data.state.extracted.card && !r.data.state.extracted.cross);
    assert.strictEqual((await j('DELETE', '/api/nafs/doc/ref')).status, 404);
  });
  await check('لا أثر على مؤشرات المعايير أو الإحصاءات (GET /api/stats يعمل)', async () => { const r = await j('GET', '/api/stats'); assert.strictEqual(r.status, 200); });
  await check('الأحداث في سجل الأحداث', async () => {
    const r = await j('GET', '/api/audit?page=1'); const txt = JSON.stringify(r.data); assert(/nafs_analyzed/.test(txt), 'لم يُسجَّل nafs_analyzed');
  });

  server.close();
  console.log(`\nنجح ${pass} · فشل ${failN}`);
  server.close(); process.exit(failN ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';

// Mock the 'electron' module BEFORE anything requires it.
const path = require('path');
const os = require('os');
const Module = require('module');

const fakeUserData = path.join(os.tmpdir(), 'smoke-test-userdata-' + Date.now());
const fakeDocs = path.join(os.tmpdir(), 'smoke-test-docs-' + Date.now());
require('fs').mkdirSync(fakeUserData, { recursive: true });
require('fs').mkdirSync(fakeDocs, { recursive: true });

// Evidence root now lives next to the "install directory" instead of
// Documents — point that at a throwaway tmp folder for this test run.
process.env.SCHOOL_APP_TEST_INSTALL_DIR = fakeDocs;

const fakeElectron = {
  app: {
    isPackaged: false,
    getPath: (name) => (name === 'userData' ? fakeUserData : name === 'documents' ? fakeDocs : os.tmpdir()),
    getVersion: () => '1.0.0-test',
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    on: () => {},
    quit: () => {},
  },
  shell: { openPath: async () => {} },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showErrorBox: () => {} },
  BrowserWindow: class { constructor() {} loadURL() {} loadFile() {} once() {} on() {} show() {} focus() {} },
  ipcMain: { handle: () => {} },
  ipcRenderer: {},
  contextBridge: { exposeInMainWorld: () => {} },
  screen: {},
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return 'electron-mock-virtual';
  return origResolve.call(this, request, ...rest);
};
require.cache['electron-mock-virtual'] = { id: 'electron-mock-virtual', filename: 'electron-mock-virtual', loaded: true, exports: fakeElectron };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return origLoad.call(this, request, parent, isMain);
};

// ── Now actually exercise the app ──
(async () => {
  const fs = require('fs');
  const http = require('http');
  const assert = require('assert');
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = path.join(app.locals.evidenceRoot, 'تقرير التقويم المدرسي');

  let pass = 0, failN = 0;
  async function check(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '→', e.message); } }
  const pdf = (tag) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
  const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString('base64');
  const analysis = {
    overall: { value: 86, colorStatus: 'progress', issues: [] },
    domains: [{ id: '1', value: 92.25, colorStatus: 'excellent', issues: [] }],
    standards: [{ id: '1-1', domainId: '1', value: 99.75, colorStatus: 'excellent', issues: [] }],
    indicators: [{ code: '1-1-1-1', value: 99.25, colorStatus: 'excellent', issues: [], page: 2, recCrop: 'rec-2-0.jpg', cellCrop: 'cell-2-0.jpg' }],
    issues: [],
  };
  const upload = (buf, name) => fetch(`${base}/api/evaluation/report`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent(name) }, body: buf });
  const put = (body) => fetch(`${base}/api/evaluation`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const statsBefore = await (await fetch(`${base}/api/stats`)).json();
  const progBefore = JSON.stringify(await (await fetch(`${base}/api/progress`)).json());
  console.log('evaluation API');
  await check('folder is created at startup inside the evidence root', () => assert(fs.existsSync(dir)));
  await check('GET with nothing saved → exists:false', async () => { const d = await (await fetch(`${base}/api/evaluation`)).json(); assert.strictEqual(d.exists, false); });
  await check('rejects a non-PDF (renamed .pdf) upload', async () => { const r = await upload(Buffer.from('not a pdf at all'), 'x.pdf'); assert.strictEqual(r.status, 415); });
  await check('rejects a non-.pdf extension', async () => { const r = await upload(pdf('a'), 'x.docx'); assert.strictEqual(r.status, 415); });
  let first;
  await check('uploads a PDF', async () => { const r = await upload(pdf('one'), 'تقرير.pdf'); const d = await r.json(); assert(d.success); first = d.filename; assert(fs.existsSync(path.join(dir, first))); });
  await check('PUT rejects malformed analysis', async () => { const r = await put({ report: { filename: first }, analysis: { indicators: [] }, crops: {} }); assert.strictEqual(r.status, 400); });
  await check('PUT rejects a crop with a traversal name', async () => { const r = await put({ report: { filename: first }, analysis, crops: { '../evil.jpg': jpeg } }); assert.strictEqual(r.status, 400); });
  await check('PUT rejects non-JPEG crop data', async () => { const r = await put({ report: { filename: first }, analysis, crops: { 'a.jpg': 'data:image/jpeg;base64,AAAA' } }); assert.strictEqual(r.status, 400); });
  await check('PUT rejects a report file that was never uploaded', async () => { const r = await put({ report: { filename: 'ghost.pdf' }, analysis, crops: {} }); assert.strictEqual(r.status, 400); });
  await check('a rejected PUT discards its own uploaded PDF (no stray file); a fresh upload then commits', async () => {
    assert(!fs.existsSync(path.join(dir, first)), 'the rejected upload was left behind');
    const d = await (await upload(pdf('one'), 'تقرير.pdf')).json(); first = d.filename; assert(fs.existsSync(path.join(dir, first)));
  });
  await check('PUT commits analysis + crops', async () => { const r = await put({ report: { filename: first, originalName: 'تقرير.pdf', size: 99, pageCount: 13 }, analysis, crops: { 'rec-2-0.jpg': jpeg } }); assert((await r.json()).success); });
  await check('GET returns the saved analysis (survives a fresh read from disk)', async () => { const d = await (await fetch(`${base}/api/evaluation`)).json(); assert(d.exists && d.pdfPresent); assert.strictEqual(d.analysis.overall.value, 86); assert.strictEqual(d.report.pageCount, 13); });
  await check('crop is served as image/jpeg; bad names 404', async () => { const r = await fetch(`${base}/api/evaluation/crop/rec-2-0.jpg`); assert.strictEqual(r.headers.get('content-type'), 'image/jpeg'); assert.strictEqual((await fetch(`${base}/api/evaluation/crop/..%2Fanalysis.json`)).status, 404); });
  await check('the report PDF is served through the existing section route (Viewer path)', async () => { const r = await fetch(`${base}/api/sections/evaluation-report/file/${encodeURIComponent(first)}`); assert.strictEqual(r.status, 200); });
  await check('corrections validated and saved', async () => {
    assert.strictEqual((await fetch(`${base}/api/evaluation/corrections`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ indicators: { '1-1-1-1': 150 } }) })).status, 400);
    const r = await fetch(`${base}/api/evaluation/corrections`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ indicators: { '1-1-1-1': 88.5 } }) });
    assert((await r.json()).success);
    const d = await (await fetch(`${base}/api/evaluation`)).json(); assert.strictEqual(d.corrections.indicators['1-1-1-1'], 88.5);
  });
  await check('replacing the report removes the old PDF and resets corrections', async () => {
    const up = await (await upload(pdf('two'), 'جديد.pdf')).json();
    const r = await put({ report: { filename: up.filename, originalName: 'جديد.pdf', size: 5 }, analysis, crops: { 'rec-2-0.jpg': jpeg } });
    assert((await r.json()).replaced === true);
    assert(!fs.existsSync(path.join(dir, first)), 'old PDF still present'); assert(fs.existsSync(path.join(dir, up.filename)));
    const d = await (await fetch(`${base}/api/evaluation`)).json(); assert.deepStrictEqual(d.corrections.indicators, {});
  });
  await check('a failed replacement never destroys the current report', async () => {
    const before = await (await fetch(`${base}/api/evaluation`)).json();
    await upload(pdf('orphan'), 'orphan.pdf');
    const bad = await put({ report: { filename: 'orphan.pdf' }, analysis: { indicators: [] }, crops: {} });
    assert.strictEqual(bad.status, 400);
    assert(!fs.existsSync(path.join(dir, 'orphan.pdf')), 'the rejected upload was left behind');
    const after = await (await fetch(`${base}/api/evaluation`)).json();
    assert.strictEqual(after.report.filename, before.report.filename); assert(fs.existsSync(path.join(dir, after.report.filename)));
  });
  // ── إعادة التحليل بعد تغيير نوع المدرسة (و«ويندوز» الذي يمنع استبدال مجلد مفتوح) ──
  const typeAtStart = (await (await fetch(`${base}/api/school`)).json()).school_type;
  const setType = (t) => fetch(`${base}/api/school`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ school_type: t }) });
  const reanalyze = async (name, crops) => { const up = await (await upload(pdf(name + Date.now()), name)).json(); return { up, r: await put({ report: { filename: up.filename, originalName: name, size: 5, pageCount: 13 }, analysis, crops }) }; };
  const analysisDirP = path.join(dir, 'analysis');
  const cropFolders = () => fs.readdirSync(analysisDirP).filter((f) => /^crops/.test(f));
  const eperm = () => Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  await check('type change se→gov→se: each re-analysis is saved with the CURRENT type and is retrievable', async () => {
    for (const t of ['se', 'gov', 'se', 'private', 'ec']) {
      await setType(t);
      const { r } = await reanalyze('same-report.pdf', { 'rec-2-0.jpg': jpeg });
      const j = await r.json(); assert(r.ok && j.success, t + ' → ' + JSON.stringify(j));
      const d = await (await fetch(`${base}/api/evaluation`)).json();
      assert.strictEqual(d.schoolTypeAtAnalysis, t); assert.strictEqual(d.currentSchoolType, t);
      assert.strictEqual((await fetch(`${base}/api/evaluation/crop/rec-2-0.jpg`)).status, 200);
    }
    assert.strictEqual(fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).length, 1, 'only the latest report PDF must remain');
    assert.strictEqual(cropFolders().length, 1, 'stale crop folders: ' + cropFolders());
  });
  await check('Windows-style lock on the LIVE crops folder (EPERM on remove/rename) does not break re-analysis', async () => {
    const realRm = fs.rmSync, realRename = fs.renameSync;
    const live = cropFolders()[0];
    fs.rmSync = function (p, ...a) { if (String(p).includes(path.join('analysis', live))) throw eperm(); return realRm.call(this, p, ...a); };
    fs.renameSync = function (a, b, ...r) { if (String(a).includes(path.join('analysis', live)) || String(b).includes(path.join('analysis', live))) throw eperm(); return realRename.call(this, a, b, ...r); };
    try {
      await setType('gov');
      const { r } = await reanalyze('same-report.pdf', { 'rec-2-0.jpg': jpeg, 'cell-2-0.jpg': jpeg });
      const j = await r.json(); assert(r.ok && j.success, JSON.stringify(j));
      const d = await (await fetch(`${base}/api/evaluation`)).json(); assert.strictEqual(d.schoolTypeAtAnalysis, 'gov');
      assert.strictEqual((await fetch(`${base}/api/evaluation/crop/cell-2-0.jpg`)).status, 200, 'new crops must be served');
    } finally { fs.rmSync = realRm; fs.renameSync = realRename; }
    // the locked leftover is cleaned by the next successful save
    await setType('se'); const { r } = await reanalyze('same-report.pdf', { 'rec-2-0.jpg': jpeg }); assert((await r.json()).success);
    assert.strictEqual(cropFolders().length, 1, 'leftover crop folders: ' + cropFolders());
  });
  await check('analysis.json that cannot be replaced (EPERM on rename) is still saved', async () => {
    const realRename = fs.renameSync;
    fs.renameSync = function (a, b, ...r) { if (String(b).endsWith('analysis.json')) throw eperm(); return realRename.call(this, a, b, ...r); };
    try { await setType('gov'); const { r } = await reanalyze('same-report.pdf', { 'rec-2-0.jpg': jpeg }); assert((await r.json()).success); } finally { fs.renameSync = realRename; }
    const d = await (await fetch(`${base}/api/evaluation`)).json(); assert.strictEqual(d.schoolTypeAtAnalysis, 'gov'); assert(!fs.existsSync(path.join(analysisDirP, 'analysis.json.tmp')));
  });
  await check('a save that really fails keeps the previous analysis, crops and PDF intact and leaves no stray files', async () => {
    const before = await (await fetch(`${base}/api/evaluation`)).json();
    const foldersBefore = cropFolders().join(',');
    const realWrite = fs.writeFileSync;
    fs.writeFileSync = function (p, ...a) { if (/analysis[\\/]crops-[^\\/]+[\\/]/.test(String(p))) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return realWrite.call(this, p, ...a); };
    let res, j;
    try { await setType('se'); ({ r: res } = await reanalyze('another.pdf', { 'rec-2-0.jpg': jpeg })); j = await res.json(); } finally { fs.writeFileSync = realWrite; }
    assert.strictEqual(res.status, 500); assert(/لم يتغير التحليل السابق/.test(j.error), j.error);
    const after = await (await fetch(`${base}/api/evaluation`)).json();
    assert.strictEqual(after.savedAt, before.savedAt); assert.strictEqual(after.report.filename, before.report.filename); assert(after.pdfPresent);
    assert.strictEqual(after.schoolTypeAtAnalysis, 'gov', 'the previous analysis keeps ITS type');
    assert.strictEqual((await fetch(`${base}/api/evaluation/crop/rec-2-0.jpg`)).status, 200);
    assert.strictEqual(cropFolders().join(','), foldersBefore); assert(!fs.existsSync(path.join(dir, 'another.pdf')), 'orphan upload left behind');
    assert.strictEqual(fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).length, 1);
  });
  await check('an old-layout analysis (crops/ folder, no cropsFolder field) is still served', async () => {
    const f = path.join(analysisDirP, 'analysis.json'); const cur = JSON.parse(fs.readFileSync(f, 'utf8'));
    const live = cropFolders()[0]; fs.renameSync(path.join(analysisDirP, live), path.join(analysisDirP, 'crops')); delete cur.cropsFolder; fs.writeFileSync(f, JSON.stringify(cur));
    assert.strictEqual((await fetch(`${base}/api/evaluation/crop/rec-2-0.jpg`)).status, 200);
    const { r } = await reanalyze('same-report.pdf', { 'rec-2-0.jpg': jpeg }); assert((await r.json()).success);
    assert.strictEqual(cropFolders().length, 1); assert(!fs.existsSync(path.join(analysisDirP, 'crops')), 'legacy folder not cleaned');
  });
  await setType(typeAtStart);
  await check('backup archive includes the report folder', async () => {
    const r = await (await fetch(`${base}/api/backup`, { method: 'POST' })).json(); assert(r.success);
    const zip = fs.readFileSync(path.join(fakeUserData, 'backups', r.filename)).toString('latin1');
    assert(zip.includes('evidence/') );
  });
  await check('indicator stats are not affected by the report layer', async () => {
    const strip = (x) => JSON.stringify({ ...x, recentFiles: undefined, execRecentClearedAt: undefined });
    const s1 = strip(await (await fetch(`${base}/api/stats`)).json());
    const p1 = JSON.stringify(await (await fetch(`${base}/api/progress`)).json());
    assert.strictEqual(strip(statsBefore), s1); assert.strictEqual(progBefore, p1);
  });
  await check('DELETE removes report + analysis only', async () => {
    assert((await (await fetch(`${base}/api/evaluation`, { method: 'DELETE' })).json()).success);
    const d = await (await fetch(`${base}/api/evaluation`)).json(); assert.strictEqual(d.exists, false);
    assert.strictEqual(fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).length, 0);
  });

  console.log(`\n${pass} passed, ${failN} failed`);
  server.close();
  process.exit(failN ? 1 : 0);
})();

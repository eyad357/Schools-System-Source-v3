'use strict';

/**
 * Sections-parity test — الأقسام المستقلة الثلاثة («من نحن؟» / «سجل
 * التقويم» / «الاستبانات») يجب أن تملك نفس مميزات المؤشرات:
 *   1. رفع مجلد بتقسيمته (x-relpath) وظهور المجلد ككارت مجلد (dirs)
 *   2. مدرجة متداخلة: files بـ rel/base/dir + dirs بـ rel/name/parent/files
 *   3. بحث/فلترة/ترتيب يدوي: حفظ order عبر PUT files-order + إعادة قراءته
 *   4. حذف مجلد بكل محتوياته (DELETE .../folder/:rel) + تنظيف order
 *   5. فتح/حذف ملف داخل مجلد فرعي بمسار نسبي
 *   6. إعادة تسمية ملف داخل مجلد فرعي + تحديث order
 *   7. رفض مسارات خطر (../) ورفض حذف جذر القسم
 *   8. لا تؤثر أبدًا على إحصائيات المؤشرات (totalFiles يبقى 0 هنا)
 *
 * Same electron mock + tmp install dir approach as scripts/smoke-test.js.
 * Run: npm run verify:sections-parity  (node scripts/sections-parity-test.js)
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

const fakeUserData = path.join(os.tmpdir(), 'sections-parity-userdata-' + Date.now());
const fakeInstall = path.join(os.tmpdir(), 'sections-parity-install-' + Date.now());
fs.mkdirSync(fakeUserData, { recursive: true });
fs.mkdirSync(fakeInstall, { recursive: true });
process.env.SCHOOL_APP_TEST_INSTALL_DIR = fakeInstall;

const fakeElectron = {
  app: {
    isPackaged: false,
    getPath: (name) => (name === 'userData' ? fakeUserData : os.tmpdir()),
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
Module._resolveFilename = ((orig) => function (request, ...rest) {
  if (request === 'electron') return 'electron-mock-virtual';
  return orig.call(this, request, ...rest);
})(Module._resolveFilename);
require.cache['electron-mock-virtual'] = { id: 'electron-mock-virtual', filename: 'electron-mock-virtual', loaded: true, exports: fakeElectron };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return origLoad.call(this, request, parent, isMain);
};

(async () => {
  const http = require('http');
  const { createApp } = require('../server/app');
  const app = await createApp();
  const server = http.createServer(app);
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${server.address().port}`;

  const results = [];
  async function check(name, fn) {
    try { await fn(); results.push([name, 'OK']); }
    catch (err) { results.push([name, 'FAIL: ' + err.message]); }
  }
  const api = (p, opts) => fetch(base + p, opts);
  const up = (sec, name, relDir) => api(`/api/sections/${sec}/upload`, {
    method: 'POST',
    headers: {
      'x-filename': encodeURIComponent(name),
      ...(relDir ? { 'x-relpath': encodeURIComponent(relDir) } : {}),
      'Content-Type': 'text/plain',
    },
    body: Buffer.from('section parity bytes ' + name),
  });

  const SECTIONS = ['about', 'calendar-log', 'surveys'];

  await check('setup school', async () => {
    const r = await api('/api/school', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'مدرسة الاختبار', stage: 'ثانوي', admin_name: 'أ', ministry_num: '1', school_type: 'private', setup_done: 1 }),
    });
    const d = await r.json();
    if (!d.success) throw new Error('setup failed: ' + JSON.stringify(d));
  });

  for (const sec of SECTIONS) {
    await check(`[${sec}] رفع مجلد بتقسيمته (x-relpath) + ملف في الجذر`, async () => {
      for (const [name, rel] of [['root.txt', ''], ['a.txt', 'مجلد فرعي'], ['b.txt', 'مجلد فرعي/داخلي']]) {
        const r = await up(sec, name, rel);
        const d = await r.json();
        if (!d.success) throw new Error(`upload ${rel}/${name} failed: ` + JSON.stringify(d));
        const expect = rel ? `${rel}/${name}` : name;
        if (d.filename !== expect) throw new Error(`expected filename ${expect}, got ${d.filename}`);
      }
    });

    await check(`[${sec}] قائمة متداخلة: files(rel/base/dir) + dirs(rel/name/parent/files)`, async () => {
      const r = await api(`/api/sections/${sec}/files`);
      const d = await r.json();
      if (!d.folderExists) throw new Error('folder missing: ' + JSON.stringify(d));
      const names = (d.files || []).map((f) => f.name).sort();
      const expected = ['root.txt', 'مجلد فرعي/a.txt', 'مجلد فرعي/داخلي/b.txt'].sort();
      if (JSON.stringify(names) !== JSON.stringify(expected)) throw new Error('files mismatch: ' + JSON.stringify(names));
      const nested = d.files.find((f) => f.name === 'مجلد فرعي/داخلي/b.txt');
      if (nested.base !== 'b.txt' || nested.dir !== 'مجلد فرعي/داخلي') throw new Error('nested file shape wrong: ' + JSON.stringify(nested));
      const dirs = {};
      (d.dirs || []).forEach((x) => { dirs[x.rel] = x; });
      if (!dirs['مجلد فرعي'] || dirs['مجلد فرعي'].name !== 'مجلد فرعي' || dirs['مجلد فرعي'].parent !== '' || dirs['مجلد فرعي'].files !== 2) {
        throw new Error('outer dir shape wrong: ' + JSON.stringify(dirs['مجلد فرعي']));
      }
      if (!dirs['مجلد فرعي/داخلي'] || dirs['مجلد فرعي/داخلي'].parent !== 'مجلد فرعي' || dirs['مجلد فرعي/داخلي'].files !== 1) {
        throw new Error('inner dir shape wrong: ' + JSON.stringify(dirs['مجلد فرعي/داخلي']));
      }
      if (!Array.isArray(d.order)) throw new Error('order missing');
    });

    await check(`[${sec}] حذف ملف داخل مجلد فرعي بمسار نسبي + فتحه`, async () => {
      const rel = 'مجلد فرعي/داخلي/b.txt';
      const fr = await api(`/api/sections/${sec}/file/${encodeURIComponent(rel)}`);
      if (!fr.ok) throw new Error('GET nested file failed: HTTP ' + fr.status);
      const dr = await api(`/api/sections/${sec}/file/${encodeURIComponent(rel)}`, { method: 'DELETE' });
      const dd = await dr.json();
      if (!dd.success) throw new Error('delete nested failed: ' + JSON.stringify(dd));
      const lr = await api(`/api/sections/${sec}/files`);
      const ld = await lr.json();
      if ((ld.files || []).some((f) => f.name === rel)) throw new Error('file still listed after delete');
      if (!(ld.dirs || []).some((x) => x.rel === 'مجلد فرعي/داخلي')) throw new Error('empty inner dir should still exist');
    });

    await check(`[${sec}] ترتيب يدوي PUT files-order يُحفظ ويُعاد`, async () => {
      const order = ['مجلد فرعي/a.txt', 'root.txt', 'مجلد فرعي'];
      const r = await api(`/api/sections/${sec}/files-order`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order }),
      });
      const d = await r.json();
      if (!d.success) throw new Error('PUT order failed: ' + JSON.stringify(d));
      const lr = await api(`/api/sections/${sec}/files`);
      const ld = await lr.json();
      if (JSON.stringify(ld.order) !== JSON.stringify(order)) throw new Error('order not persisted: ' + JSON.stringify(ld.order));
    });

    await check(`[${sec}] إعادة تسمية ملف داخل مجلد فرعي تحدّث الترتيب`, async () => {
      const r = await api(`/api/sections/${sec}/file/rename`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldName: 'مجلد فرعي/a.txt', newName: 'renamed.txt' }),
      });
      const d = await r.json();
      if (!d.success) throw new Error('rename failed: ' + JSON.stringify(d));
      if (d.filename !== 'مجلد فرعي/renamed.txt') throw new Error('rename returned wrong name: ' + d.filename);
      const lr = await api(`/api/sections/${sec}/files`);
      const ld = await lr.json();
      if (!ld.order.includes('مجلد فرعي/renamed.txt') || ld.order.includes('مجلد فرعي/a.txt')) {
        throw new Error('order not updated on rename: ' + JSON.stringify(ld.order));
      }
    });

    await check(`[${sec}] حذف مجلد بكل محتوياته + تنظيف الترتيب منه`, async () => {
      const dr = await api(`/api/sections/${sec}/folder/${encodeURIComponent('مجلد فرعي')}`, { method: 'DELETE' });
      const dd = await dr.json();
      if (!dd.success) throw new Error('folder delete failed: ' + JSON.stringify(dd));
      // b.txt حُذف في خطوة سابقة، فالباقي داخل الشجرة الآن renamed.txt فقط.
      if (dd.files !== 1) throw new Error('expected 1 file in deleted tree, got ' + dd.files);
      const lr = await api(`/api/sections/${sec}/files`);
      const ld = await lr.json();
      if ((ld.files || []).length !== 1 || ld.files[0].name !== 'root.txt') throw new Error('tree not fully deleted: ' + JSON.stringify(ld.files));
      if ((ld.dirs || []).length !== 0) throw new Error('dirs still listed: ' + JSON.stringify(ld.dirs));
      if ((ld.order || []).some((n) => n.startsWith('مجلد فرعي'))) throw new Error('order still references deleted tree: ' + JSON.stringify(ld.order));
    });

    await check(`[${sec}] رفض حذف جذر القسم ومسارات الخروج (../)`, async () => {
      const root = await api(`/api/sections/${sec}/folder/${encodeURIComponent('.')}`, { method: 'DELETE' });
      if (root.ok) throw new Error('deleting section root must be refused');
      const trav = await api(`/api/sections/${sec}/upload`, {
        method: 'POST',
        headers: { 'x-filename': encodeURIComponent('evil.txt'), 'x-relpath': encodeURIComponent('../خارج'), 'Content-Type': 'text/plain' },
        body: Buffer.from('x'),
      });
      if (trav.ok) throw new Error('x-relpath ../ must be refused');
      const travFile = await api(`/api/sections/${sec}/file/${encodeURIComponent('../evil.txt')}`);
      if (travFile.ok) throw new Error('path traversal file read must be refused');
    });
  }

  await check('الأقسام لا تؤثر على إحصائيات المؤشرات (totalFiles = 0)', async () => {
    const r = await api('/api/stats');
    const d = await r.json();
    if (d.totalFiles !== 0) throw new Error('section files leaked into indicator stats: ' + d.totalFiles);
  });

  console.log('\n=== SECTIONS PARITY TEST RESULTS ===');
  let failed = 0;
  for (const [name, status] of results) {
    console.log(`${status.startsWith('OK') ? '✅' : '❌'} ${name} — ${status}`);
    if (!status.startsWith('OK')) failed++;
  }
  console.log(`\n${results.length - failed}/${results.length} passed`);
  server.close();
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('FATAL', err); process.exit(1); });

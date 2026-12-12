'use strict';

/**
 * يختبر معالج الطباعة إلى PDF في العملية الرئيسية بـ electron مُحاكى: يُنشئ نافذة معزولة بلا JavaScript/Node،
 * يستدعي printToPDF بالخيارات المشتركة، يرفض الناتج غير الصالح، ويحذف الملف المؤقت دائمًا. (Electron الحقيقي لا يعمل في بيئة الاختبار.)
 */
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const handlers = {}; let lastWin = null, nextBuf = null, reqFilter = null;
const fake = {
  app: { isPackaged: false, getPath: () => os.tmpdir(), getVersion: () => '0', on() {} },
  dialog: { showSaveDialog: async (w, o) => ({ canceled: false, filePath: global.__savePath }), showOpenDialog: async () => ({}) },
  ipcMain: { handle: (n, f) => { handlers[n] = f; } },
  session: { fromPartition: () => ({ webRequest: { onBeforeRequest: (f) => { reqFilter = f; } } }) },
  BrowserWindow: class { constructor(o) { this.o = o; lastWin = this; this.destroyed = false; this.webContents = { printToPDF: async (opts) => { this.printOpts = opts; return nextBuf; } }; } async loadFile(f) { this.file = f; this.html = fs.readFileSync(f, 'utf8'); } static fromWebContents() { return null; } isDestroyed() { return this.destroyed; } destroy() { this.destroyed = true; } },
};
const orig = Module._load; Module._load = function (r, p, m) { return r === 'electron' ? fake : orig.call(this, r, p, m); };
const { registerPdfHandlers } = require('../electron/ipc/pdfHandlers');
const { registerDialogHandlers } = require('../electron/ipc/dialogHandlers');
const { PRINT_OPTIONS } = require('../electron/utils/pdfOptions');

const goodPdf = () => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 32), Buffer.from('\n%%EOF\n')]);
(async () => {
  let pass = 0, bad = 0; const check = async (n, f) => { try { await f(); pass++; console.log('  ✔', n); } catch (e) { bad++; console.log('  ✘', n, '→', e.message); } };
  registerPdfHandlers(); const h = handlers['report:printToPdf'];
  console.log('pdf print handler (main process, mocked electron)');
  await check('handler registered', () => assert.strictEqual(typeof h, 'function'));
  await check('valid HTML → PDF bytes; isolated hidden window; shared options; temp file removed', async () => {
    nextBuf = goodPdf(); const r = await h({}, '<html><body>مرحبا</body></html>');
    assert(r.data instanceof Uint8Array && Buffer.from(r.data).subarray(0, 5).toString() === '%PDF-');
    const w = lastWin.o.webPreferences; assert(lastWin.o.show === false && w.javascript === false && w.sandbox === true && w.nodeIntegration === false && w.contextIsolation === true);
    assert.deepStrictEqual(lastWin.printOpts, PRINT_OPTIONS); assert(lastWin.destroyed); assert(!fs.existsSync(path.dirname(lastWin.file))); assert(lastWin.html.includes('مرحبا'));
  });
  await check('network blocked: only file:/data: requests allowed', () => { let c; reqFilter({ url: 'https://example.com/x' }, (x) => { c = x; }); assert.strictEqual(c.cancel, true); reqFilter({ url: 'data:image/png;base64,AA' }, (x) => { c = x; }); assert.strictEqual(c.cancel, false); });
  await check('invalid engine output is rejected (not a PDF / too small)', async () => {
    for (const b of [Buffer.from('PK\x03\x04 zip'), Buffer.alloc(5000, 65), Buffer.alloc(0)]) { nextBuf = b; const r = await h({}, '<p>x</p>'); assert(r.error && !r.data, r.error); assert(lastWin.destroyed); }
  });
  await check('bad input rejected without opening a window', async () => { lastWin = null; for (const x of [null, '', 42, {}]) { const r = await h({}, x); assert(r.error); } assert.strictEqual(lastWin, null); });
  await check('saveFile verifies the written file (size + %PDF header for .pdf) and never reports a false success', async () => {
    registerDialogHandlers(); const sv = handlers['dialog:saveFile'];
    global.__savePath = path.join(os.tmpdir(), 'save-test-' + Date.now() + '.pdf');
    const ok = await sv({ sender: {} }, { defaultName: 'x.pdf', data: new Uint8Array(goodPdf()), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    assert(!ok.error && ok.filePath === global.__savePath && fs.statSync(ok.filePath).size === goodPdf().length); fs.unlinkSync(ok.filePath);
    const bad = await sv({ sender: {} }, { defaultName: 'x.pdf', data: new Uint8Array(Buffer.from('PK\x03\x04' + 'x'.repeat(100))) }); assert(bad.error && /PDF/.test(bad.error), JSON.stringify(bad)); try { fs.unlinkSync(global.__savePath); } catch (_) {}
    global.__savePath = path.join(os.tmpdir(), 'save-test-' + Date.now() + '.docx');
    const JSZip = require('jszip'); const realZip = await new JSZip().file('a.txt', 'x').generateAsync({ type: 'uint8array' });
    const dx = await sv({ sender: {} }, { defaultName: 'x.docx', data: realZip }); assert(!dx.error, JSON.stringify(dx)); fs.unlinkSync(global.__savePath);
    // (بعد الكتابة الذرّية) حزمة Office مبتورة/غير مكتملة تُرفض ولا يبقى ملف ولا مؤقت
    const trunc = await sv({ sender: {} }, { defaultName: 'x.docx', data: new Uint8Array(Buffer.from('PK\x03\x04abc')) }); assert(trunc.error && /غير مكتمل/.test(trunc.error), JSON.stringify(trunc));
    assert(!fs.existsSync(global.__savePath) && !fs.readdirSync(os.tmpdir()).some((x) => x.endsWith('.tmp') && x.includes('save-test')));
  });
  console.log(`\npdf-handler: ${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();

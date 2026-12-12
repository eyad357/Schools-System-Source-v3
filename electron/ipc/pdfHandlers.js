'use strict';

const { ipcMain, BrowserWindow, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const log = require('../utils/logger');
const { PRINT_OPTIONS, MAX_HTML_BYTES, looksLikePdf } = require('../utils/pdfOptions');

const LOAD_TIMEOUT_MS = 90 * 1000;

/**
 * يطبع HTML إلى PDF بمحرك Chromium المدمج في Electron — لا يحتاج Microsoft Word ولا أي برنامج خارجي.
 * النافذة مخفية ومعزولة: بلا JavaScript ولا Node ولا شبكة (file:/data: فقط)، وتُدمَّر بعد الطباعة.
 */
async function printHtmlToPdf(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-report-'));
  const file = path.join(dir, 'report.html');
  fs.writeFileSync(file, html, 'utf8');
  const partition = 'report-pdf-' + crypto.randomBytes(6).toString('hex'); // جلسة مؤقتة غير محفوظة
  const ses = session.fromPartition(partition);
  ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !/^(file|data):/i.test(details.url) }));
  const win = new BrowserWindow({
    show: false, width: 1000, height: 1400,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true, session: ses, spellcheck: false, devTools: false },
  });
  try {
    await Promise.race([
      win.loadFile(file),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'PDF_TIMEOUT' })), LOAD_TIMEOUT_MS)),
    ]);
    const buf = await win.webContents.printToPDF(Object.assign({}, PRINT_OPTIONS));
    if (!looksLikePdf(buf)) throw Object.assign(new Error('invalid pdf'), { code: 'PDF_INVALID' });
    return new Uint8Array(buf);
  } finally {
    try { if (!win.isDestroyed()) win.destroy(); } catch (_) { /* ignore */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

function registerPdfHandlers() {
  ipcMain.handle('report:printToPdf', async (_event, html) => {
    try {
      if (typeof html !== 'string' || !html.length || Buffer.byteLength(html) > MAX_HTML_BYTES) return { error: 'محتوى التقرير غير صالح للتحويل إلى PDF.' };
      const data = await printHtmlToPdf(html);
      return { data };
    } catch (err) {
      log.error('[pdf] printToPDF failed:', err);
      const code = err && err.code;
      if (code === 'PDF_TIMEOUT') return { error: 'استغرق إنشاء PDF وقتًا أطول من المسموح. أعد المحاولة.' };
      if (code === 'ENOSPC') return { error: 'لا توجد مساحة كافية لإنشاء PDF.' };
      if (code === 'PDF_INVALID') return { error: 'أنتج المحرك ملف PDF غير سليم.' };
      return { error: 'تعذر إنشاء PDF من محرك الطباعة في البرنامج.' };
    }
  });
}

module.exports = { registerPdfHandlers, printHtmlToPdf };

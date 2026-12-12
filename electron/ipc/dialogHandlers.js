'use strict';

const { ipcMain, dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const log = require('../utils/logger');
const { safeWrite, userMessage } = require('../utils/safeSave');

const MAX_SAVE_BYTES = 200 * 1024 * 1024;

function registerDialogHandlers() {
  ipcMain.handle('dialog:openDirectory', async (event, options = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(win, {
      properties: options.properties || ['openDirectory'],
      title: options.title || 'اختر مجلدًا',
    });
    return result;
  });

  // «حفظ باسم»: يعرض نافذة اختيار المكان ثم يكتب الملف. المسار يختاره المستخدم
  // وحده من النافذة؛ الـrenderer لا يمرّر مسارًا. يُستخدم لتصدير العرض التقديمي.
  ipcMain.handle('dialog:saveFile', async (event, options = {}) => {
    try {
      const data = options.data;
      if (!(data instanceof Uint8Array) || !data.length || data.length > MAX_SAVE_BYTES) return { error: 'بيانات الملف غير صالحة.' };
      const win = BrowserWindow.fromWebContents(event.sender);
      const safe = path.basename(String(options.defaultName || 'file')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim() || 'file';
      const filters = Array.isArray(options.filters) ? options.filters.slice(0, 3).map((f) => ({ name: String(f.name || ''), extensions: (f.extensions || []).map(String).filter((e) => /^[A-Za-z0-9]{1,8}$/.test(e)) })) : [];
      const result = await dialog.showSaveDialog(win, { title: options.title || 'حفظ الملف', defaultPath: safe, filters });
      if (result.canceled || !result.filePath) return { canceled: true };
      await safeWrite(result.filePath, data); // مؤقت ← تحقق ← استبدال: لا يُستبدل ملف سليم بملف ناقص
      return { canceled: false, filePath: result.filePath };
    } catch (err) {
      try { log.error('[saveFile] failed:', err && err.code, err && err.message); } catch (_) { /* السجل اختياري */ }
      return { error: userMessage(err) };
    }
  });
}

module.exports = { registerDialogHandlers };

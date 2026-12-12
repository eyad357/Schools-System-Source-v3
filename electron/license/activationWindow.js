'use strict';

const path = require('path');
const { BrowserWindow } = require('electron');
const { secureWebPreferences, hardenWindow } = require('../security/security');

function createActivationWindow(preloadPath) {
  const win = new BrowserWindow({
    width: 480,
    height: 560,
    resizable: false,
    minimizable: true,
    maximizable: false,
    show: false,
    backgroundColor: '#0a3d6b',
    autoHideMenuBar: true,
    webPreferences: secureWebPreferences(preloadPath),
  });

  hardenWindow(win);
  win.loadFile(path.join(__dirname, 'activation', 'activation.html'));
  win.once('ready-to-show', () => win.show());
  return win;
}

module.exports = { createActivationWindow };

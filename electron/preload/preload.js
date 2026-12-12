'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Everything exposed here is reachable from the renderer's `window.electronAPI`.
 * Keep this surface tiny and specific — never expose ipcRenderer itself,
 * fs, or any other raw Node API to the renderer.
 */
contextBridge.exposeInMainWorld('electronAPI', {
  openFileDialog: (options) => ipcRenderer.invoke('dialog:openDirectory', options),
  saveFile: (options) => ipcRenderer.invoke('dialog:saveFile', options),
  printReportToPdf: (html) => ipcRenderer.invoke('report:printToPdf', html),
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),

  license: {
    getStatus: () => ipcRenderer.invoke('license:getStatus'),
    activate: (licenseKey) => ipcRenderer.invoke('license:activate', licenseKey),
    deactivate: () => ipcRenderer.invoke('license:deactivate'),
    revalidate: () => ipcRenderer.invoke('license:revalidate'),
    onStatusChanged: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('license:statusChanged', listener);
      return () => ipcRenderer.removeListener('license:statusChanged', listener);
    },
  },
});

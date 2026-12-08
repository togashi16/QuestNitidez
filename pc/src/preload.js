'use strict';

// Puente minimo y seguro entre la ventana y el proceso principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('capturadora', {
  recOpen: (ext) => ipcRenderer.invoke('rec:open', ext),
  recWrite: (id, data) => ipcRenderer.invoke('rec:write', id, data),
  recClose: (id) => ipcRenderer.invoke('rec:close', id),
  savePicture: (ext, data) => ipcRenderer.invoke('pic:save', ext, data),
  openFolder: (kind) => ipcRenderer.invoke('open-folder', kind),
  showFile: (file) => ipcRenderer.invoke('show-file', file),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  info: () => ipcRenderer.invoke('app-info'),
  setRecording: (on) => ipcRenderer.send('recording-state', !!on),
  keepAwake: (on) => ipcRenderer.send('keep-awake', !!on),
  setFullScreen: (on) => ipcRenderer.send('set-fullscreen', !!on),
  toggleDevTools: () => ipcRenderer.send('devtools'),
  relaunch: () => ipcRenderer.send('relaunch'),
  quitNow: () => ipcRenderer.send('quit-now'),
  onClosing: (cb) => ipcRenderer.on('app-closing', () => cb()),
  onFullScreen: (cb) => ipcRenderer.on('fullscreen', (_e, on) => cb(!!on)),
});

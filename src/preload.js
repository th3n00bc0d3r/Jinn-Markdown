'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (name) => (...args) => ipcRenderer.invoke(name, ...args);

contextBridge.exposeInMainWorld('jinn', {
  start: call('start'),
  takePending: call('take-pending'),
  newDoc: call('new'),
  openDialog: call('open-dialog'),
  openPath: call('open-path'),
  openFolder: call('open-folder'),
  listFolder: call('list-folder'),
  save: call('save'),
  draft: call('draft'),
  forget: call('forget'),
  imageData: call('image-data'),
  exportDoc: call('export'),
  saveImage: call('save-image'),
  askSave: call('ask-save'),
  openLink: call('open-link'),
  closeNow: call('close-now'),
  onCommand: (fn) => ipcRenderer.on('command', (_e, cmd, arg) => fn(cmd, arg)),
});

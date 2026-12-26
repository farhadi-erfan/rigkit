// What the home page can ask of the desktop app: native folder pickers.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rigkitDesktop', {
  pickProject: () => ipcRenderer.invoke('pick-project'),
  pickFolder: (start) => ipcRenderer.invoke('pick-folder', start),
});

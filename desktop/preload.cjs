const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('usDesktop', { quit: () => ipcRenderer.send('quit') });

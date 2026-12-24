const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pglensWindow', {
  isDesktop: true,
  platform: process.platform,
  minimize: () => {
    ipcRenderer.send('pglens:win-minimize');
  },
  toggleMaximize: () => ipcRenderer.invoke('pglens:win-toggle-maximize'),
  close: () => {
    ipcRenderer.send('pglens:win-close');
  },
  isMaximized: () => ipcRenderer.invoke('pglens:win-is-maximized'),
  getBounds: () => ipcRenderer.invoke('pglens:win-get-bounds'),
  setBounds: (bounds) => {
    ipcRenderer.send('pglens:win-set-bounds', bounds);
  },
  onMaximizeChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, maximized) => callback(Boolean(maximized));
    ipcRenderer.on('pglens:win-maximize-changed', handler);
    return () => {
      ipcRenderer.removeListener('pglens:win-maximize-changed', handler);
    };
  },
  getVersion: () => ipcRenderer.invoke('pglens:app-version'),
  checkForUpdates: () => {
    ipcRenderer.send('pglens:app-check-updates');
  },
  getPendingUpdate: () => ipcRenderer.invoke('pglens:app-pending-update'),
  openUpdateDownload: (url) => {
    ipcRenderer.send('pglens:app-open-update', url);
  },
  onUpdateAvailable: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, notice) => callback(notice);
    ipcRenderer.on('pglens:update-available', handler);
    return () => {
      ipcRenderer.removeListener('pglens:update-available', handler);
    };
  },
});

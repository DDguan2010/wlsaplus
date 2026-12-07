const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wlsaplus', {
  platform: { os: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux' },
  system: {
    openExternal: (url) => ipcRenderer.invoke('system:open-external', url),
  },
  credentials: {
    get: () => ipcRenderer.invoke('credentials:get'),
    set: (value) => ipcRenderer.invoke('credentials:set', value),
    clear: () => ipcRenderer.invoke('credentials:clear'),
  },
  powerschool: {
    request: (options) => ipcRenderer.invoke('powerschool:request', options),
    clearSession: (baseUrl) => ipcRenderer.invoke('powerschool:clear-session', baseUrl),
  },
  desktopCards: {
    list: () => ipcRenderer.invoke('cards:list'),
    add: (type) => ipcRenderer.invoke('cards:add', type),
    remove: (id) => ipcRenderer.invoke('cards:remove', id),
    closeAll: () => ipcRenderer.invoke('cards:close-all'),
    getSettings: () => ipcRenderer.invoke('cards:get-settings'),
    setSettings: (value) => ipcRenderer.invoke('cards:set-settings', value),
  },
  vpn: {
    subscription: () => ipcRenderer.invoke('vpn:subscription'),
    importSubscription: (url) => ipcRenderer.invoke('vpn:import', url),
    selectNode: (name) => ipcRenderer.invoke('vpn:select-node', name),
    status: () => ipcRenderer.invoke('vpn:status'),
    connect: (mode, sourceId) => ipcRenderer.invoke('vpn:connect', mode, sourceId),
    disconnect: () => ipcRenderer.invoke('vpn:disconnect'),
    restartElevated: (mode, sourceId) => ipcRenderer.invoke('vpn:restart-elevated', mode, sourceId),
    onStatus: (callback) => {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('vpn:status', handler);
      return () => ipcRenderer.removeListener('vpn:status', handler);
    },
  },
  updater: {
    status: () => ipcRenderer.invoke('updater:status'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    onStatus: (callback) => {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('updater:status', handler);
      return () => ipcRenderer.removeListener('updater:status', handler);
    },
  },
  translator: {
    translate: (text, source, target) => ipcRenderer.invoke('translator:translate', text, source, target),
    captureRegion: () => process.platform === 'win32'
      ? ipcRenderer.invoke('translator:capture-region')
      : Promise.reject(new Error('Screen translation is available on Windows only.')),
  },
  phone: {
    networkStatus: () => ipcRenderer.invoke('phone:network-status'),
    onNetworkStatus: callback => {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('phone:network-status', handler);
      return () => ipcRenderer.removeListener('phone:network-status', handler);
    },
    status: () => ipcRenderer.invoke('phone:status'),
    connect: (options) => ipcRenderer.invoke('phone:connect', options),
    start: (options) => ipcRenderer.invoke('phone:start', options),
    stop: () => ipcRenderer.invoke('phone:stop'),
    disconnect: () => ipcRenderer.invoke('phone:disconnect'),
    control: (action) => ipcRenderer.invoke('phone:control', action),
    onStatus: (callback) => {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('phone:status', handler);
      return () => ipcRenderer.removeListener('phone:status', handler);
    },
  },
});

const { contextBridge, ipcRenderer, webUtils, clipboard } = require('electron');

contextBridge.exposeInMainWorld('sshAPI', {
  // Clipboard (reliable native access without browser permission prompts)
  readClipboard: () => clipboard.readText(),
  writeClipboard: (text) => clipboard.writeText(String(text || '')),

  // Hosts
  listHosts: () => ipcRenderer.invoke('hosts:list'),
  getHost: (id) => ipcRenderer.invoke('hosts:get', id),
  saveHost: (payload) => ipcRenderer.invoke('hosts:save', payload),
  renameHost: (id, name) => ipcRenderer.invoke('hosts:rename', { id, name }),
  moveHostToGroup: (hostId, groupId) => ipcRenderer.invoke('hosts:move-group', { hostId, groupId }),
  deleteHost: (id) => ipcRenderer.invoke('hosts:delete', id),

  // Groups (Folders)
  listGroups: () => ipcRenderer.invoke('groups:list'),
  createGroup: (name) => ipcRenderer.invoke('groups:create', name),
  renameGroup: (id, name) => ipcRenderer.invoke('groups:rename', { id, name }),
  deleteGroup: (id) => ipcRenderer.invoke('groups:delete', id),

  // SSH sessions
  connectHost: (hostId, cols, rows) =>
    ipcRenderer.invoke('ssh:connect-host', { hostId, cols, rows }),
  connectDirect: (config, cols, rows) =>
    ipcRenderer.invoke('ssh:connect-direct', { config, cols, rows }),
  write: (sessionId, data) => ipcRenderer.send('ssh:write', { sessionId, data }),
  resize: (sessionId, cols, rows) => ipcRenderer.send('ssh:resize', { sessionId, cols, rows }),
  disconnect: (sessionId) => ipcRenderer.invoke('ssh:disconnect', sessionId),
  getCwd: (sessionId) => ipcRenderer.invoke('ssh:get-cwd', sessionId),
  probeCwd: (sessionId) => ipcRenderer.invoke('ssh:probe-cwd', sessionId),
  syncCwd: (sessionId) => ipcRenderer.invoke('ssh:sync-cwd', sessionId),

  // SFTP
  listDirectory: (sessionId, remotePath) =>
    ipcRenderer.invoke('sftp:list', { sessionId, remotePath }),
  createDirectory: (sessionId, parentDir, folderName) =>
    ipcRenderer.invoke('sftp:mkdir', { sessionId, parentDir, folderName }),
  pickAndUpload: (sessionId, remoteDir) =>
    ipcRenderer.invoke('sftp:pick-and-upload', { sessionId, remoteDir }),
  uploadPaths: (sessionId, remoteDir, filePaths) =>
    ipcRenderer.invoke('sftp:upload-paths', { sessionId, remoteDir, filePaths }),
  downloadFile: (sessionId, remotePath, fileName) =>
    ipcRenderer.invoke('sftp:download', { sessionId, remotePath, fileName }),

  // Window size & fullscreen controls
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowMaximizedChanged: (callback) => {
    const listener = (_event, isMax) => callback(isMax);
    ipcRenderer.on('window:maximized-changed', listener);
    return () => ipcRenderer.removeListener('window:maximized-changed', listener);
  },
  setFullscreen: (enable) => ipcRenderer.invoke('window:set-fullscreen', enable),
  isWindowFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  onWindowFullscreenChanged: (callback) => {
    const listener = (_event, isFs) => callback(isFs);
    ipcRenderer.on('window:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('window:fullscreen-changed', listener);
  },

  // Remote Desktop (VNC over SSH tunnel)
  startVnc: (sessionId, vncPort) => ipcRenderer.invoke('vnc:start', { sessionId, vncPort }),
  stopVnc: (bridgeId) => ipcRenderer.invoke('vnc:stop', bridgeId),

  // Drag & drop helper for Electron 32+ (replaces File.path)
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file.path || '';
    }
  },

  // Events from main process
  onSSHData: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ssh:data', listener);
    return () => ipcRenderer.removeListener('ssh:data', listener);
  },
  onSSHStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ssh:status', listener);
    return () => ipcRenderer.removeListener('ssh:status', listener);
  },
  onSSHCwd: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ssh:cwd', listener);
    return () => ipcRenderer.removeListener('ssh:cwd', listener);
  },
  onUploadProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('sftp:upload-progress', listener);
    return () => ipcRenderer.removeListener('sftp:upload-progress', listener);
  },
});

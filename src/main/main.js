const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const hostStore = require('./hostStore');
const SSHManager = require('./sshManager');

let mainWindow = null;
let sshManager = null;

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

const DEFAULT_WIN_WIDTH = 1220;
const DEFAULT_WIN_HEIGHT = 780;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: DEFAULT_WIN_WIDTH,
    height: DEFAULT_WIN_HEIGHT,
    minWidth: 880,
    minHeight: 560,
    title: 'SimpleSSH',
    backgroundColor: '#11161d',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Hide default menu bar on Windows for a cleaner native look
  if (process.platform === 'win32') {
    Menu.setApplicationMenu(null);
  }

  mainWindow.on('maximize', () => {
    sendToRenderer('window:maximized-changed', true);
  });

  mainWindow.on('unmaximize', () => {
    sendToRenderer('window:maximized-changed', false);
  });

  mainWindow.on('enter-full-screen', () => {
    sendToRenderer('window:fullscreen-changed', true);
  });

  mainWindow.on('leave-full-screen', () => {
    sendToRenderer('window:fullscreen-changed', false);
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  // Host CRUD
  ipcMain.handle('hosts:list', () => hostStore.listHosts());
  ipcMain.handle('hosts:save', (_event, payload) => hostStore.saveHost(payload));
  ipcMain.handle('hosts:rename', (_event, { id, name }) => hostStore.renameHost(id, name));
  ipcMain.handle('hosts:move-group', (_event, { hostId, groupId }) =>
    hostStore.moveHostToGroup(hostId, groupId)
  );
  ipcMain.handle('hosts:delete', (_event, id) => hostStore.deleteHost(id));
  ipcMain.handle('hosts:get', (_event, id) => {
    const full = hostStore.getHostWithCredentials(id);
    if (!full) return null;
    // Return host info without exposing plaintext password unless needed;
    // here we only send metadata for edit form (password field stays blank to keep unchanged).
    return {
      id: full.id,
      name: full.name,
      host: full.host,
      port: full.port,
      username: full.username,
      hasPassword: Boolean(full.password),
      enableVnc: Boolean(full.enableVnc),
      vncPort: full.vncPort || 5900,
      hasVncPassword: Boolean(full.vncPassword),
      groupId: full.groupId || null,
      jumpHostId: full.jumpHostId || null,
      customJump: full.customJump
        ? {
            host: full.customJump.host,
            port: full.customJump.port,
            username: full.customJump.username,
            hasPassword: Boolean(full.customJump.password),
          }
        : null,
    };
  });

  // Group (Folder) CRUD
  ipcMain.handle('groups:list', () => hostStore.listGroups());
  ipcMain.handle('groups:create', (_event, name) => hostStore.createGroup(name));
  ipcMain.handle('groups:rename', (_event, { id, name }) => hostStore.renameGroup(id, name));
  ipcMain.handle('groups:delete', (_event, id) => hostStore.deleteGroup(id));

  // Window size controls (maximize / restore default size)
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      mainWindow.setSize(DEFAULT_WIN_WIDTH, DEFAULT_WIN_HEIGHT);
      mainWindow.center();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('window:is-maximized', () => {
    return mainWindow ? mainWindow.isMaximized() : false;
  });

  ipcMain.handle('window:set-fullscreen', (_event, enable) => {
    if (!mainWindow) return false;
    const next = Boolean(enable);
    mainWindow.setFullScreen(next);
    return next;
  });

  ipcMain.handle('window:is-fullscreen', () => {
    return mainWindow ? mainWindow.isFullScreen() : false;
  });

  // Remote Desktop (VNC over SSH tunnel)
  ipcMain.handle('vnc:start', async (_event, { sessionId, vncPort }) => {
    const hostId = sshManager.getSessionHostId(sessionId);
    const hostCfg = hostId ? hostStore.getHostWithCredentials(hostId) : null;
    const port = Number(vncPort) || (hostCfg && hostCfg.vncPort) || 5900;
    const bridge = await sshManager.startVncBridge(sessionId, port);
    return {
      ...bridge,
      vncPassword: (hostCfg && hostCfg.vncPassword) || '',
    };
  });

  ipcMain.handle('vnc:stop', (_event, bridgeId) => {
    sshManager.stopVncBridge(bridgeId);
    return true;
  });

  // SSH lifecycle (automatically resolves jump host chain if configured)
  ipcMain.handle('ssh:connect-host', async (_event, { hostId, cols, rows }) => {
    const chain = hostStore.resolveJumpChain(hostId);
    const targetConfig = chain[chain.length - 1];
    const jumpConfigs = chain.slice(0, -1);
    return sshManager.connect(targetConfig, { cols, rows, jumpConfigs });
  });

  ipcMain.handle('ssh:connect-direct', async (_event, { config, cols, rows }) => {
    return sshManager.connect(config, { cols, rows });
  });

  ipcMain.on('ssh:write', (_event, { sessionId, data }) => {
    sshManager.write(sessionId, data);
  });

  ipcMain.on('ssh:resize', (_event, { sessionId, cols, rows }) => {
    sshManager.resize(sessionId, cols, rows);
  });

  ipcMain.handle('ssh:disconnect', (_event, sessionId) => {
    sshManager.disconnect(sessionId);
    return true;
  });

  ipcMain.handle('ssh:get-cwd', (_event, sessionId) => {
    return sshManager.getCwd(sessionId);
  });

  ipcMain.handle('ssh:probe-cwd', async (_event, sessionId) => {
    return sshManager.probeCwd(sessionId);
  });

  ipcMain.handle('ssh:sync-cwd', async (_event, sessionId) => {
    return sshManager.syncCwdFromTerminal(sessionId);
  });

  // SFTP remote directory & upload/download
  ipcMain.handle('sftp:list', async (_event, { sessionId, remotePath }) => {
    return sshManager.listDirectory(sessionId, remotePath);
  });

  ipcMain.handle('sftp:mkdir', async (_event, { sessionId, parentDir, folderName }) => {
    return sshManager.createDirectory(sessionId, parentDir, folderName);
  });

  ipcMain.handle('sftp:pick-and-upload', async (_event, { sessionId, remoteDir }) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: `选择要上传到 ${remoteDir} 的文件`,
      properties: ['openFile', 'multiSelections'],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, results: [] };
    }
    const results = await sshManager.uploadFiles(sessionId, remoteDir, result.filePaths);
    return { canceled: false, results };
  });

  ipcMain.handle('sftp:upload-paths', async (_event, { sessionId, remoteDir, filePaths }) => {
    if (!Array.isArray(filePaths) || !filePaths.length) {
      return { results: [] };
    }
    const results = await sshManager.uploadFiles(sessionId, remoteDir, filePaths);
    return { results };
  });

  ipcMain.handle('sftp:download', async (_event, { sessionId, remotePath, fileName }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存远程文件',
      defaultPath: fileName,
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    await sshManager.downloadFile(sessionId, remotePath, result.filePath);
    return { canceled: false, localPath: result.filePath };
  });
}

app.whenReady().then(() => {
  sshManager = new SSHManager(sendToRenderer);
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (sshManager) {
    sshManager.disconnectAll();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

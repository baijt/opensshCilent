const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');

const STORE_FILENAME = 'hosts.json';

function getStorePath() {
  // Portable mode: store data next to the executable so the app is truly green/portable
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) {
    return path.join(portableDir, 'SimpleSSH-data', STORE_FILENAME);
  }
  if (app.isPackaged && process.platform === 'win32') {
    const exeDir = path.dirname(process.execPath);
    const localDataDir = path.join(exeDir, 'data');
    try {
      fs.mkdirSync(localDataDir, { recursive: true });
      fs.accessSync(localDataDir, fs.constants.W_OK);
      return path.join(localDataDir, STORE_FILENAME);
    } catch {
      // Fallback to userData if placed in a read-only directory (e.g. Program Files)
    }
  }
  return path.join(app.getPath('userData'), STORE_FILENAME);
}

function encryptSecret(plainText) {
  if (!plainText) return { encrypted: false, value: '' };
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    const buf = safeStorage.encryptString(plainText);
    return { encrypted: true, value: buf.toString('base64') };
  }
  // Fallback when OS keyring is unavailable
  return { encrypted: false, value: Buffer.from(plainText, 'utf8').toString('base64') };
}

function decryptSecret(secretObj) {
  if (!secretObj || !secretObj.value) return '';
  try {
    if (secretObj.encrypted && safeStorage && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(secretObj.value, 'base64');
      return safeStorage.decryptString(buf);
    }
    return Buffer.from(secretObj.value, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function readRawHosts() {
  const filePath = getStorePath();
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRawHosts(hosts) {
  const filePath = getStorePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(hosts, null, 2), 'utf8');
}

function toPublicHost(raw) {
  return {
    id: raw.id,
    name: raw.name,
    host: raw.host,
    port: raw.port || 22,
    username: raw.username,
    hasPassword: Boolean(raw.password && raw.password.value),
    enableVnc: Boolean(raw.enableVnc),
    vncPort: Number(raw.vncPort) || 5900,
    hasVncPassword: Boolean(raw.vncPassword && raw.vncPassword.value),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function listHosts() {
  return readRawHosts().map(toPublicHost);
}

function getHostWithCredentials(id) {
  const raw = readRawHosts().find((item) => item.id === id);
  if (!raw) return null;
  return {
    id: raw.id,
    name: raw.name,
    host: raw.host,
    port: Number(raw.port) || 22,
    username: raw.username,
    password: decryptSecret(raw.password),
    enableVnc: Boolean(raw.enableVnc),
    vncPort: Number(raw.vncPort) || 5900,
    vncPassword: decryptSecret(raw.vncPassword),
  };
}

function saveHost(payload) {
  const hosts = readRawHosts();
  const now = Date.now();
  const hostAddr = String(payload.host || '').trim();
  const username = String(payload.username || '').trim();
  const port = Math.max(1, Math.min(65535, Number(payload.port) || 22));
  const displayName = String(payload.name || '').trim() || `${username}@${hostAddr}`;
  const enableVnc = Boolean(payload.enableVnc);
  const vncPort = Math.max(1, Math.min(65535, Number(payload.vncPort) || 5900));

  if (!hostAddr || !username) {
    throw new Error('主机地址和用户名不能为空');
  }

  if (payload.id) {
    const idx = hosts.findIndex((h) => h.id === payload.id);
    if (idx === -1) {
      throw new Error('未找到要修改的主机配置');
    }
    const existing = hosts[idx];
    const nextPassword =
      payload.password !== undefined && payload.password !== null && payload.password !== ''
        ? encryptSecret(String(payload.password))
        : payload.clearPassword
          ? encryptSecret('')
          : existing.password;

    const nextVncPassword =
      payload.vncPassword !== undefined && payload.vncPassword !== null && payload.vncPassword !== ''
        ? encryptSecret(String(payload.vncPassword))
        : payload.clearVncPassword
          ? encryptSecret('')
          : existing.vncPassword;

    hosts[idx] = {
      ...existing,
      name: displayName,
      host: hostAddr,
      port,
      username,
      password: nextPassword,
      enableVnc,
      vncPort,
      vncPassword: nextVncPassword,
      updatedAt: now,
    };
    writeRawHosts(hosts);
    return toPublicHost(hosts[idx]);
  }

  const newHost = {
    id: crypto.randomUUID(),
    name: displayName,
    host: hostAddr,
    port,
    username,
    password: encryptSecret(String(payload.password || '')),
    enableVnc,
    vncPort,
    vncPassword: encryptSecret(String(payload.vncPassword || '')),
    createdAt: now,
    updatedAt: now,
  };
  hosts.unshift(newHost);
  writeRawHosts(hosts);
  return toPublicHost(newHost);
}

function renameHost(id, newName) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) {
    throw new Error('显示名称不能为空');
  }
  const hosts = readRawHosts();
  const idx = hosts.findIndex((h) => h.id === id);
  if (idx === -1) {
    throw new Error('未找到对应的主机');
  }
  hosts[idx].name = trimmed;
  hosts[idx].updatedAt = Date.now();
  writeRawHosts(hosts);
  return toPublicHost(hosts[idx]);
}

function deleteHost(id) {
  const hosts = readRawHosts();
  const filtered = hosts.filter((h) => h.id !== id);
  writeRawHosts(filtered);
  return true;
}

module.exports = {
  listHosts,
  getHostWithCredentials,
  saveHost,
  renameHost,
  deleteHost,
};

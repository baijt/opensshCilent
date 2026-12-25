const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');

const STORE_FILENAME = 'hosts.json';
const GROUPS_FILENAME = 'groups.json';

function getDataDir() {
  // Portable mode: store data next to the executable so the app is truly green/portable
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) {
    return path.join(portableDir, 'SimpleSSH-data');
  }
  if (app.isPackaged && process.platform === 'win32') {
    const exeDir = path.dirname(process.execPath);
    const localDataDir = path.join(exeDir, 'data');
    try {
      fs.mkdirSync(localDataDir, { recursive: true });
      fs.accessSync(localDataDir, fs.constants.W_OK);
      return localDataDir;
    } catch {
      // Fallback to userData if placed in a read-only directory (e.g. Program Files)
    }
  }
  return app.getPath('userData');
}

function getStorePath() {
  return path.join(getDataDir(), STORE_FILENAME);
}

function getGroupsPath() {
  return path.join(getDataDir(), GROUPS_FILENAME);
}

function encryptSecret(plainText) {
  if (!plainText) return { encrypted: false, value: '' };
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    const buf = safeStorage.encryptString(plainText);
    return { encrypted: true, value: buf.toString('base64') };
  }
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

function readJsonArray(filePath) {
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

function writeJsonArray(filePath, list) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf8');
}

function readRawHosts() {
  return readJsonArray(getStorePath());
}

function writeRawHosts(hosts) {
  writeJsonArray(getStorePath(), hosts);
}

function readRawGroups() {
  return readJsonArray(getGroupsPath());
}

function writeRawGroups(groups) {
  writeJsonArray(getGroupsPath(), groups);
}

function toPublicCustomJump(rawJump) {
  if (!rawJump || !rawJump.host) return null;
  return {
    host: rawJump.host,
    port: Number(rawJump.port) || 22,
    username: rawJump.username || 'root',
    hasPassword: Boolean(rawJump.password && rawJump.password.value),
  };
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
    groupId: raw.groupId || null,
    jumpHostId: raw.jumpHostId || null,
    customJump: toPublicCustomJump(raw.customJump),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function toHostWithCredentials(raw) {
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
    groupId: raw.groupId || null,
    jumpHostId: raw.jumpHostId || null,
    customJump:
      raw.customJump && raw.customJump.host
        ? {
            name: `中转 ${raw.customJump.host}`,
            host: raw.customJump.host,
            port: Number(raw.customJump.port) || 22,
            username: raw.customJump.username || 'root',
            password: decryptSecret(raw.customJump.password),
          }
        : null,
  };
}

function listHosts() {
  return readRawHosts().map(toPublicHost);
}

function getHostWithCredentials(id) {
  const raw = readRawHosts().find((item) => item.id === id);
  if (!raw) return null;
  return toHostWithCredentials(raw);
}

// Returns ordered hop chain [jump1, jump2, ..., target] with decrypted credentials
function resolveJumpChain(targetId) {
  const all = readRawHosts();
  const byId = new Map(all.map((h) => [h.id, h]));
  const chain = [];
  const visited = new Set();

  let currentId = targetId;
  while (currentId) {
    if (visited.has(currentId)) {
      throw new Error('跳板机配置存在循环引用，请检查中转主机设置');
    }
    visited.add(currentId);
    const raw = byId.get(currentId);
    if (!raw) {
      if (chain.length === 0) {
        throw new Error('找不到该主机配置');
      }
      throw new Error('关联的跳板机（中转主机）不存在或已被删除');
    }
    const creds = toHostWithCredentials(raw);
    chain.unshift(creds);
    if (raw.jumpHostId) {
      currentId = raw.jumpHostId;
    } else {
      if (creds.customJump && creds.customJump.host) {
        chain.unshift(creds.customJump);
      }
      currentId = null;
    }
  }

  return chain;
}

function hasJumpCycle(hosts, selfId, candidateJumpId) {
  if (!candidateJumpId) return false;
  if (selfId && candidateJumpId === selfId) return true;
  const byId = new Map(hosts.map((h) => [h.id, h]));
  const visited = new Set(selfId ? [selfId] : []);
  let cur = candidateJumpId;
  while (cur) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    const h = byId.get(cur);
    cur = h ? h.jumpHostId || null : null;
  }
  return false;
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
  const groupId = payload.groupId ? String(payload.groupId) : null;
  const jumpHostId = payload.jumpHostId ? String(payload.jumpHostId) : null;

  function buildCustomJump(existingJump) {
    if (jumpHostId || !payload.customJump || !String(payload.customJump.host || '').trim()) {
      return null;
    }
    const cj = payload.customJump;
    const cjHost = String(cj.host || '').trim();
    const cjUser = String(cj.username || '').trim();
    if (!cjHost || !cjUser) {
      throw new Error('自定义中转主机的 IP 和用户名不能为空');
    }
    const cjPort = Math.max(1, Math.min(65535, Number(cj.port) || 22));
    const nextJumpPwd =
      cj.password !== undefined && cj.password !== null && cj.password !== ''
        ? encryptSecret(String(cj.password))
        : existingJump && existingJump.password
          ? existingJump.password
          : encryptSecret('');
    return {
      host: cjHost,
      port: cjPort,
      username: cjUser,
      password: nextJumpPwd,
    };
  }

  if (!hostAddr || !username) {
    throw new Error('主机地址和用户名不能为空');
  }

  if (jumpHostId && hasJumpCycle(hosts, payload.id || null, jumpHostId)) {
    throw new Error('跳板机不能选择自身或形成循环中转');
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
      groupId,
      jumpHostId,
      customJump: buildCustomJump(existing.customJump),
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
    groupId,
    jumpHostId,
    customJump: buildCustomJump(null),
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

function moveHostToGroup(hostId, groupId) {
  const hosts = readRawHosts();
  const idx = hosts.findIndex((h) => h.id === hostId);
  if (idx === -1) {
    throw new Error('未找到对应的主机');
  }
  hosts[idx].groupId = groupId ? String(groupId) : null;
  hosts[idx].updatedAt = Date.now();
  writeRawHosts(hosts);
  return toPublicHost(hosts[idx]);
}

function deleteHost(id) {
  const hosts = readRawHosts();
  const filtered = hosts
    .filter((h) => h.id !== id)
    .map((h) => (h.jumpHostId === id ? { ...h, jumpHostId: null } : h));
  writeRawHosts(filtered);
  return true;
}

// ==================== Groups (Folders) ====================
function listGroups() {
  return readRawGroups();
}

function createGroup(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) {
    throw new Error('分组名称不能为空');
  }
  const groups = readRawGroups();
  if (groups.some((g) => g.name === trimmed)) {
    throw new Error('已存在同名分组');
  }
  const now = Date.now();
  const group = {
    id: crypto.randomUUID(),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
  };
  groups.push(group);
  writeRawGroups(groups);
  return group;
}

function renameGroup(id, newName) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) {
    throw new Error('分组名称不能为空');
  }
  const groups = readRawGroups();
  const idx = groups.findIndex((g) => g.id === id);
  if (idx === -1) {
    throw new Error('未找到该分组');
  }
  if (groups.some((g) => g.id !== id && g.name === trimmed)) {
    throw new Error('已存在同名分组');
  }
  groups[idx].name = trimmed;
  groups[idx].updatedAt = Date.now();
  writeRawGroups(groups);
  return groups[idx];
}

function deleteGroup(id) {
  const groups = readRawGroups().filter((g) => g.id !== id);
  writeRawGroups(groups);
  // Move hosts in deleted group back to ungrouped (do not delete hosts)
  const hosts = readRawHosts().map((h) =>
    h.groupId === id ? { ...h, groupId: null } : h
  );
  writeRawHosts(hosts);
  return true;
}

module.exports = {
  listHosts,
  getHostWithCredentials,
  resolveJumpChain,
  saveHost,
  renameHost,
  moveHostToGroup,
  deleteHost,
  listGroups,
  createGroup,
  renameGroup,
  deleteGroup,
};

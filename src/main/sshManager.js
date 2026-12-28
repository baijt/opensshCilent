const path = require('path');
const crypto = require('crypto');
const { Client } = require('ssh2');
const { WebSocketServer } = require('ws');

const ANSI_REGEX = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

class SSHManager {
  constructor(sendEvent) {
    this.sendEvent = sendEvent;
    this.sessions = new Map();
    this.vncBridges = new Map();
  }

  _connectRawClient(config, sock = null) {
    return new Promise((resolve, reject) => {
      const client = new Client();
      let settled = false;

      client.on('ready', () => {
        if (!settled) {
          settled = true;
          resolve(client);
        }
      });

      client.on('error', (err) => {
        if (!settled) {
          settled = true;
          try {
            client.destroy();
          } catch {
            // ignore
          }
          reject(err);
        }
      });

      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        if (prompts.length > 0 && config.password) {
          finish(prompts.map(() => config.password));
        } else {
          finish([]);
        }
      });

      const opts = {
        username: config.username,
        password: config.password,
        readyTimeout: 15000,
        keepaliveInterval: 15000,
        keepaliveCountMax: 3,
        tryKeyboard: true,
      };
      if (sock) {
        opts.sock = sock;
      } else {
        opts.host = config.host;
        opts.port = Number(config.port) || 22;
      }

      try {
        client.connect(opts);
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  }

  _forwardThroughClient(client, targetHost, targetPort) {
    return new Promise((resolve, reject) => {
      client.forwardOut('127.0.0.1', 0, targetHost, Number(targetPort) || 22, (err, stream) => {
        if (err) return reject(err);
        resolve(stream);
      });
    });
  }

  async _establishJumpTunnel(jumpConfigs, targetHost, targetPort) {
    const jumpClients = [];
    let currentSock = null;

    try {
      for (let i = 0; i < jumpConfigs.length; i++) {
        const hop = jumpConfigs[i];
        let hopClient;
        try {
          hopClient = await this._connectRawClient(hop, currentSock);
        } catch (err) {
          throw new Error(`中转主机「${hop.name || hop.host}」连接失败: ${this._formatError(err)}`);
        }
        jumpClients.push(hopClient);

        const nextHost = i + 1 < jumpConfigs.length ? jumpConfigs[i + 1].host : targetHost;
        const nextPort = i + 1 < jumpConfigs.length ? jumpConfigs[i + 1].port : targetPort;
        try {
          currentSock = await this._forwardThroughClient(hopClient, nextHost, nextPort);
        } catch (err) {
          throw new Error(
            `经由「${hop.name || hop.host}」转发到 ${nextHost}:${nextPort || 22} 失败: ${err.message}`
          );
        }
      }
      return { sock: currentSock, jumpClients };
    } catch (err) {
      for (const c of jumpClients.reverse()) {
        try {
          c.destroy();
        } catch {
          // ignore
        }
      }
      throw err;
    }
  }

  async connect(config, { cols = 100, rows = 30, jumpConfigs = [] } = {}) {
    let tunnelSock = null;
    let jumpClients = [];

    if (Array.isArray(jumpConfigs) && jumpConfigs.length > 0) {
      const tunnel = await this._establishJumpTunnel(jumpConfigs, config.host, config.port);
      tunnelSock = tunnel.sock;
      jumpClients = tunnel.jumpClients;
    }

    return new Promise((resolve, reject) => {
      const sessionId = crypto.randomUUID();
      const client = new Client();

      const session = {
        id: sessionId,
        hostId: config.id || null,
        name: config.name || `${config.username}@${config.host}`,
        host: config.host,
        port: config.port || 22,
        username: config.username,
        client,
        jumpClients,
        stream: null,
        sftp: null,
        homeDir: '/',
        cwd: '/',
        status: 'connecting',
        lineBuffer: '',
        inAltBuffer: false,
        outBuf: '',
        outTimer: null,
        cwdTimer: null,
      };

      this.sessions.set(sessionId, session);

      let settled = false;

      client.on('ready', () => {
        session.status = 'connected';

        // Initialize SFTP channel for file browsing/uploading & resolving home dir
        client.sftp((sftpErr, sftp) => {
          if (!sftpErr && sftp) {
            session.sftp = sftp;
            sftp.realpath('.', (rpErr, absPath) => {
              if (!rpErr && absPath) {
                session.homeDir = absPath;
                session.cwd = absPath;
                this.sendEvent('ssh:cwd', { sessionId, cwd: session.cwd });
              }
            });
          }
        });

        client.shell({ term: 'xterm-256color', cols, rows }, (shellErr, stream) => {
          if (shellErr) {
            this.cleanupSession(sessionId);
            if (!settled) {
              settled = true;
              reject(new Error(`打开终端失败: ${shellErr.message}`));
            }
            return;
          }

          session.stream = stream;

          stream.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            this._queueOutput(session, text);
            this._inspectOutputForCwd(session, text);
          });

          stream.stderr.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            this._queueOutput(session, text);
          });

          stream.on('close', () => {
            this.sendEvent('ssh:status', {
              sessionId,
              status: 'disconnected',
              message: '远程终端已关闭',
            });
            this.cleanupSession(sessionId);
          });

          if (!settled) {
            settled = true;
            this.sendEvent('ssh:status', { sessionId, status: 'connected' });
            resolve({
              sessionId,
              name: session.name,
              host: session.host,
              port: session.port,
              username: session.username,
              cwd: session.cwd,
            });
          }
        });
      });

      client.on('error', (err) => {
        const message = this._formatError(err);
        if (!settled) {
          settled = true;
          this.cleanupSession(sessionId);
          reject(new Error(message));
        } else {
          this.sendEvent('ssh:status', {
            sessionId,
            status: 'error',
            message,
          });
          this.cleanupSession(sessionId);
        }
      });

      client.on('close', () => {
        if (this.sessions.has(sessionId)) {
          this.sendEvent('ssh:status', {
            sessionId,
            status: 'disconnected',
            message: '连接已断开',
          });
          this.cleanupSession(sessionId);
        }
      });

      try {
        const connectOpts = {
          username: config.username,
          password: config.password,
          readyTimeout: 15000,
          keepaliveInterval: 15000,
          keepaliveCountMax: 3,
          tryKeyboard: true,
        };
        if (tunnelSock) {
          connectOpts.sock = tunnelSock;
        } else {
          connectOpts.host = config.host;
          connectOpts.port = Number(config.port) || 22;
        }
        client.connect(connectOpts);

        // Support servers that use keyboard-interactive for password auth
        client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
          if (prompts.length > 0 && config.password) {
            finish(prompts.map(() => config.password));
          } else {
            finish([]);
          }
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          this.cleanupSession(sessionId);
          reject(new Error(this._formatError(err)));
        }
      }
    });
  }

  _formatError(err) {
    if (!err) return '未知连接错误';
    if (err.level === 'client-authentication') {
      return '认证失败，请检查用户名或密码';
    }
    if (err.code === 'ECONNREFUSED') {
      return '连接被拒绝，请检查 IP 和端口是否正确';
    }
    if (err.code === 'ETIMEDOUT' || err.level === 'client-timeout') {
      return '连接超时，请检查网络或防火墙设置';
    }
    if (err.code === 'ENOTFOUND') {
      return '无法解析主机地址，请检查 IP 或域名';
    }
    return err.message || 'SSH 连接失败';
  }

  _queueOutput(session, text) {
    session.outBuf += text;
    if (session.outBuf.length >= 16384) {
      this._flushOutput(session);
      return;
    }
    if (!session.outTimer) {
      session.outTimer = setTimeout(() => this._flushOutput(session), 8);
    }
  }

  _flushOutput(session) {
    if (session.outTimer) {
      clearTimeout(session.outTimer);
      session.outTimer = null;
    }
    if (!session.outBuf) return;
    const data = session.outBuf;
    session.outBuf = '';
    this.sendEvent('ssh:data', { sessionId: session.id, data });
  }

  _inspectOutputForCwd(session, text) {
    // Track alternate screen buffer (vi/vim/less/htop) to skip prompt scanning during full-screen apps
    if (/\x1b\[\?(?:1049|1047|47)h/.test(text)) {
      session.inAltBuffer = true;
    }
    if (/\x1b\[\?(?:1049|1047|47)l/.test(text)) {
      session.inAltBuffer = false;
    }
    if (session.inAltBuffer) return;

    // 1. Check OSC 7 sequence: \x1b]7;file://hostname/path\x07
    if (text.includes('\x1b]7;')) {
      const osc7Match = text.match(/\x1b\]7;file:\/\/[^/]*(\/[^\x07\x1b]+)(?:\x07|\x1b\\)/);
      if (osc7Match && osc7Match[1]) {
        try {
          const decoded = decodeURIComponent(osc7Match[1]);
          if (decoded && decoded !== session.cwd) {
            session.cwd = decoded;
            this.sendEvent('ssh:cwd', { sessionId: session.id, cwd: session.cwd });
          }
          return;
        } catch {
          // ignore malformed URI
        }
      }
    }

    // 2. Debounced passive prompt path heuristic (avoids regex/SFTP work during rapid scrolling)
    session.lineBuffer = (session.lineBuffer + text).slice(-400);
    if (session.cwdTimer) clearTimeout(session.cwdTimer);
    session.cwdTimer = setTimeout(() => {
      session.cwdTimer = null;
      if (session.inAltBuffer || !this.sessions.has(session.id)) return;
      const lines = session.lineBuffer.split(/\r?\n/);
      const lastLine = (lines[lines.length - 1] || '').replace(ANSI_REGEX, '').trim();

      const promptMatch = lastLine.match(/[:\s](~(?:\/[^\s#$%>]*)?|\/[^\s#$%>]*)\s*[#$%>]\s*$/);
      if (promptMatch && promptMatch[1]) {
        let candidate = promptMatch[1];
        if (candidate === '~') {
          candidate = session.homeDir;
        } else if (candidate.startsWith('~/')) {
          candidate = path.posix.join(session.homeDir, candidate.slice(2));
        }
        candidate = path.posix.normalize(candidate);
        if (candidate !== session.cwd && session.sftp) {
          session.sftp.stat(candidate, (err, stats) => {
            if (!err && stats && stats.isDirectory()) {
              session.cwd = candidate;
              this.sendEvent('ssh:cwd', { sessionId: session.id, cwd: session.cwd });
            }
          });
        }
      }
    }, 150);
  }

  write(sessionId, data) {
    const session = this.sessions.get(sessionId);
    if (session && session.stream) {
      session.stream.write(data);
    }
  }

  resize(sessionId, cols, rows) {
    const session = this.sessions.get(sessionId);
    if (session && session.stream && cols > 0 && rows > 0) {
      session.stream.setWindow(rows, cols, 0, 0);
    }
  }

  getCwd(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('会话不存在或已断开');
    return session.cwd || session.homeDir || '/';
  }

  // Silently query the live CWD of this SSH session's interactive PTY shell via /proc (zero terminal output)
  probeCwd(sessionId) {
    return new Promise((resolve) => {
      const session = this.sessions.get(sessionId);
      if (!session || !session.client || session.status !== 'connected') {
        return resolve(session ? session.cwd || session.homeDir || '/' : '/');
      }

      const fallback = session.cwd || session.homeDir || '/';
      const cmd = [
        'ppid=$PPID',
        'shell_pid=""',
        'shell_pts=""',
        'for p in /proc/[0-9]*; do',
        '  pid=${p#/proc/}',
        '  [ "$pid" = "$$" ] && continue',
        '  [ -r "$p/stat" ] || continue',
        '  p_ppid=$(awk -F") " \'{print $2}\' "$p/stat" 2>/dev/null | awk \'{print $2}\')',
        '  if [ "$p_ppid" = "$ppid" ]; then',
        '    fd0=$(readlink "$p/fd/0" 2>/dev/null || true)',
        '    case "$fd0" in',
        '      /dev/pts/*|/dev/tty*) shell_pid="$pid"; shell_pts="$fd0"; break ;;',
        '    esac',
        '  fi',
        'done',
        'if [ -n "$shell_pid" ]; then',
        '  cur="$shell_pid"',
        '  for _ in 1 2 3 4 5; do',
        '    next=""',
        '    for p in /proc/[0-9]*; do',
        '      pid=${p#/proc/}',
        '      [ -r "$p/stat" ] || continue',
        '      p_ppid=$(awk -F") " \'{print $2}\' "$p/stat" 2>/dev/null | awk \'{print $2}\')',
        '      if [ "$p_ppid" = "$cur" ]; then',
        '        fd0=$(readlink "$p/fd/0" 2>/dev/null || true)',
        '        if [ "$fd0" = "$shell_pts" ]; then',
        '          comm=$(cat "$p/comm" 2>/dev/null || true)',
        '          case "$comm" in',
        '            bash|zsh|sh|dash|ash|fish|ksh|csh|tcsh|su|sudo) next="$pid"; break ;;',
        '          esac',
        '        fi',
        '      fi',
        '    done',
        '    [ -z "$next" ] && break',
        '    cur="$next"',
        '  done',
        '  cwd=$(readlink -f "/proc/$cur/cwd" 2>/dev/null || readlink -f "/proc/$shell_pid/cwd" 2>/dev/null || true)',
        '  [ -n "$cwd" ] && printf "%s\\n" "$cwd"',
        'fi',
      ].join('\n');

      let settled = false;
      const finish = (detectedPath) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (detectedPath && detectedPath.startsWith('/')) {
          session.cwd = detectedPath;
          this.sendEvent('ssh:cwd', { sessionId, cwd: session.cwd });
          resolve(session.cwd);
        } else {
          resolve(fallback);
        }
      };

      const timer = setTimeout(() => finish(null), 3000);

      try {
        session.client.exec(cmd, (err, stream) => {
          if (err || !stream) return finish(null);
          let out = '';
          stream.on('data', (chunk) => {
            out += chunk.toString('utf8');
          });
          stream.stderr.on('data', () => {});
          stream.on('close', () => {
            const line = out.trim().split(/\r?\n/).pop() || '';
            finish(line.trim());
          });
          stream.on('error', () => finish(null));
        });
      } catch {
        finish(null);
      }
    });
  }

  // Internal helper returning null when /proc probe is unavailable
  _probeCwdStrict(sessionId) {
    return new Promise((resolve) => {
      const session = this.sessions.get(sessionId);
      if (!session || !session.client || session.status !== 'connected') {
        return resolve(null);
      }
      const prev = session.cwd;
      // Reuse probeCwd by checking whether /proc produced a real path
      const origSend = this.sendEvent;
      let gotDetected = false;
      const wrappedSend = (ch, payload) => {
        if (ch === 'ssh:cwd' && payload && payload.sessionId === sessionId) {
          gotDetected = true;
        }
        return origSend(ch, payload);
      };
      this.sendEvent = wrappedSend;
      this.probeCwd(sessionId)
        .then((res) => {
          this.sendEvent = origSend;
          resolve(gotDetected ? res : null);
        })
        .catch(() => {
          this.sendEvent = origSend;
          resolve(null);
        });
    });
  }

  // Explicitly sync CWD: try silent /proc probe first, fall back to shell $PWD query
  async syncCwdFromTerminal(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session || !session.stream) {
      throw new Error('当前连接未就绪');
    }

    const probed = await this._probeCwdStrict(sessionId);
    if (probed) {
      return probed;
    }

    // Fallback when /proc is unavailable (e.g. macOS/BSD remote)
    return new Promise((resolve) => {
      const marker = `__SSH_CWD_${Date.now()}__`;
      let collected = '';
      let done = false;

      const onData = (chunk) => {
        collected += chunk.toString('utf8');
        const cleaned = collected.replace(ANSI_REGEX, '');
        const regex = new RegExp(`${marker}([^\\r\\n]+)${marker}`);
        const match = cleaned.match(regex);
        if (match && match[1]) {
          done = true;
          clearTimeout(timer);
          session.stream.removeListener('data', onData);
          const detected = match[1].trim();
          if (detected.startsWith('/')) {
            session.cwd = detected;
            this.sendEvent('ssh:cwd', { sessionId, cwd: session.cwd });
          }
          resolve(session.cwd);
        }
      };

      const timer = setTimeout(() => {
        if (!done) {
          session.stream.removeListener('data', onData);
          resolve(session.cwd);
        }
      }, 2000);

      session.stream.on('data', onData);
      session.stream.write(` printf "\\n${marker}%s${marker}\\n" "$PWD"\n`);
    });
  }

  _ensureSftp(sessionId) {
    return new Promise((resolve, reject) => {
      const session = this.sessions.get(sessionId);
      if (!session) {
        return reject(new Error('SSH 会话不存在或已断开'));
      }
      if (session.sftp) {
        return resolve({ session, sftp: session.sftp });
      }
      session.client.sftp((err, sftp) => {
        if (err) {
          return reject(new Error(`SFTP 初始化失败: ${err.message}`));
        }
        session.sftp = sftp;
        resolve({ session, sftp });
      });
    });
  }

  async listDirectory(sessionId, remotePath) {
    const { session, sftp } = await this._ensureSftp(sessionId);
    const targetPath = remotePath || session.cwd || session.homeDir || '/';

    const resolvedPath = await new Promise((resolve, reject) => {
      sftp.realpath(targetPath, (err, absPath) => {
        if (err) return reject(new Error(`无法访问目录 ${targetPath}: ${err.message}`));
        resolve(absPath);
      });
    });

    const entries = await new Promise((resolve, reject) => {
      sftp.readdir(resolvedPath, (err, list) => {
        if (err) return reject(new Error(`读取目录失败: ${err.message}`));
        resolve(list || []);
      });
    });

    const items = entries.map((entry) => {
      const isDirectory = Boolean(entry.attrs && (entry.attrs.mode & 0o170000) === 0o040000);
      const isSymlink = Boolean(entry.attrs && (entry.attrs.mode & 0o170000) === 0o120000);
      return {
        name: entry.filename,
        path: path.posix.join(resolvedPath, entry.filename),
        isDirectory,
        isSymlink,
        size: entry.attrs ? entry.attrs.size : 0,
        mtime: entry.attrs ? entry.attrs.mtime * 1000 : 0,
      };
    });

    // Sort: directories first, then alphabetically
    items.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    const parentPath = resolvedPath === '/' ? null : path.posix.dirname(resolvedPath);

    return {
      path: resolvedPath,
      parentPath,
      items,
    };
  }

  async createDirectory(sessionId, parentDir, folderName) {
    const cleanName = String(folderName || '').trim();
    if (!cleanName || cleanName.includes('/')) {
      throw new Error('文件夹名称无效');
    }
    const { sftp } = await this._ensureSftp(sessionId);
    const targetPath = path.posix.join(parentDir, cleanName);
    await new Promise((resolve, reject) => {
      sftp.mkdir(targetPath, (err) => {
        if (err) return reject(new Error(`创建文件夹失败: ${err.message}`));
        resolve();
      });
    });
    return targetPath;
  }

  async uploadFiles(sessionId, remoteDir, localFilePaths) {
    const { sftp } = await this._ensureSftp(sessionId);
    const results = [];

    for (const localPath of localFilePaths) {
      const fileName = path.basename(localPath);
      const remotePath = path.posix.join(remoteDir, fileName);
      const uploadId = crypto.randomUUID();

      this.sendEvent('sftp:upload-progress', {
        sessionId,
        uploadId,
        fileName,
        remotePath,
        transferred: 0,
        total: 0,
        percent: 0,
        status: 'uploading',
      });

      try {
        await new Promise((resolve, reject) => {
          sftp.fastPut(
            localPath,
            remotePath,
            {
              step: (totalTransferred, _chunk, total) => {
                const percent = total > 0 ? Math.min(100, Math.round((totalTransferred / total) * 100)) : 100;
                this.sendEvent('sftp:upload-progress', {
                  sessionId,
                  uploadId,
                  fileName,
                  remotePath,
                  transferred: totalTransferred,
                  total,
                  percent,
                  status: 'uploading',
                });
              },
            },
            (err) => {
              if (err) return reject(err);
              resolve();
            }
          );
        });

        this.sendEvent('sftp:upload-progress', {
          sessionId,
          uploadId,
          fileName,
          remotePath,
          percent: 100,
          status: 'done',
        });
        results.push({ fileName, remotePath, success: true });
      } catch (err) {
        this.sendEvent('sftp:upload-progress', {
          sessionId,
          uploadId,
          fileName,
          remotePath,
          percent: 0,
          status: 'error',
          error: err.message,
        });
        results.push({ fileName, remotePath, success: false, error: err.message });
      }
    }

    return results;
  }

  async downloadFile(sessionId, remotePath, localPath) {
    const { sftp } = await this._ensureSftp(sessionId);
    await new Promise((resolve, reject) => {
      sftp.fastGet(remotePath, localPath, (err) => {
        if (err) return reject(new Error(`下载失败: ${err.message}`));
        resolve();
      });
    });
    return { remotePath, localPath };
  }

  getSessionHostId(sessionId) {
    const session = this.sessions.get(sessionId);
    return session ? session.hostId : null;
  }

  startVncBridge(sessionId, vncPort = 5900) {
    return new Promise((resolve, reject) => {
      const session = this.sessions.get(sessionId);
      if (!session || session.status !== 'connected') {
        return reject(new Error('SSH 会话未连接，无法建立远程桌面隧道'));
      }

      const targetPort = Math.max(1, Math.min(65535, Number(vncPort) || 5900));
      const bridgeId = crypto.randomUUID();
      const token = crypto.randomBytes(16).toString('hex');
      const sockets = new Set();

      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });

      wss.on('listening', () => {
        const addr = wss.address();
        this.vncBridges.set(bridgeId, { wss, sessionId, sockets });
        resolve({
          bridgeId,
          wsUrl: `ws://127.0.0.1:${addr.port}/?token=${token}`,
          vncPort: targetPort,
        });
      });

      wss.on('error', (err) => {
        this.stopVncBridge(bridgeId);
        reject(new Error(`启动远程桌面本地代理失败: ${err.message}`));
      });

      wss.on('connection', (ws, req) => {
        try {
          const url = new URL(req.url, 'http://127.0.0.1');
          if (url.searchParams.get('token') !== token) {
            ws.close(1008, 'Unauthorized');
            return;
          }
        } catch {
          ws.close(1008, 'Bad Request');
          return;
        }

        sockets.add(ws);
        const currentSession = this.sessions.get(sessionId);
        if (!currentSession || !currentSession.client) {
          ws.close(1011, 'SSH session closed');
          return;
        }

        currentSession.client.forwardOut(
          '127.0.0.1',
          0,
          '127.0.0.1',
          targetPort,
          (err, stream) => {
            if (err) {
              try {
                ws.close(1011, `无法连接远程 127.0.0.1:${targetPort} (${err.message})`);
              } catch {
                // ignore
              }
              return;
            }

            stream.on('data', (chunk) => {
              if (ws.readyState === ws.OPEN) {
                ws.send(chunk);
              }
            });

            stream.on('close', () => {
              if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
                ws.close();
              }
            });

            stream.on('error', () => {
              if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
                ws.close(1011, 'Tunnel stream error');
              }
            });

            ws.on('message', (data) => {
              if (!stream.destroyed) {
                stream.write(Buffer.isBuffer(data) ? data : Buffer.from(data));
              }
            });

            ws.on('close', () => {
              sockets.delete(ws);
              if (!stream.destroyed) {
                stream.end();
              }
            });

            ws.on('error', () => {
              sockets.delete(ws);
              if (!stream.destroyed) {
                stream.destroy();
              }
            });
          }
        );
      });
    });
  }

  stopVncBridge(bridgeId) {
    const bridge = this.vncBridges.get(bridgeId);
    if (!bridge) return;
    this.vncBridges.delete(bridgeId);
    for (const ws of bridge.sockets) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    try {
      bridge.wss.close();
    } catch {
      // ignore
    }
  }

  disconnect(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    try {
      if (session.stream) session.stream.end();
      if (session.client) session.client.end();
    } catch {
      // ignore
    }
    this.cleanupSession(sessionId);
  }

  cleanupSession(sessionId) {
    // Stop any active VNC bridges tied to this session
    for (const [bridgeId, bridge] of Array.from(this.vncBridges.entries())) {
      if (bridge.sessionId === sessionId) {
        this.stopVncBridge(bridgeId);
      }
    }
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.outTimer) {
      clearTimeout(session.outTimer);
      session.outTimer = null;
    }
    if (session.cwdTimer) {
      clearTimeout(session.cwdTimer);
      session.cwdTimer = null;
    }
    this.sessions.delete(sessionId);
    try {
      session.client.destroy();
    } catch {
      // ignore
    }
    if (Array.isArray(session.jumpClients)) {
      for (const jc of session.jumpClients.slice().reverse()) {
        try {
          jc.end();
          jc.destroy();
        } catch {
          // ignore
        }
      }
    }
  }

  disconnectAll() {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.disconnect(sessionId);
    }
  }
}

module.exports = SSHManager;

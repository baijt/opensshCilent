(() => {
  const api = window.sshAPI;
  const TerminalCtor = window.Terminal;
  const FitAddonCtor = window.FitAddon && window.FitAddon.FitAddon;

  // App state
  const state = {
    hosts: [],
    searchQuery: '',
    sessions: new Map(), // sessionId -> { id, hostId, name, host, port, username, enableVnc, vncPort, status, cwd, sftpPath, term, fitAddon, paneEl }
    activeSessionId: null,
    sftpOpen: false,
    uploads: new Map(), // uploadId -> progress obj
    vnc: {
      open: false,
      sessionId: null,
      bridgeId: null,
      rfb: null,
      scaleViewport: true,
    },
    isMaximized: false,
    isFullscreen: false,
  };

  // DOM refs
  const dom = {
    hostList: document.getElementById('hostList'),
    hostSearchInput: document.getElementById('hostSearchInput'),
    btnAddHost: document.getElementById('btnAddHost'),
    btnEmptyAddHost: document.getElementById('btnEmptyAddHost'),
    tabBar: document.getElementById('tabBar'),
    cwdBadge: document.getElementById('cwdBadge'),
    btnOpenDesktop: document.getElementById('btnOpenDesktop'),
    btnOpenLocation: document.getElementById('btnOpenLocation'),
    btnToggleMaximize: document.getElementById('btnToggleMaximize'),
    btnFullscreen: document.getElementById('btnFullscreen'),
    btnExitFullscreen: document.getElementById('btnExitFullscreen'),
    emptyState: document.getElementById('emptyState'),
    terminalContainer: document.getElementById('terminalContainer'),
    vncOverlay: document.getElementById('vncOverlay'),
    vncTitle: document.getElementById('vncTitle'),
    vncStatusBadge: document.getElementById('vncStatusBadge'),
    vncScreen: document.getElementById('vncScreen'),
    btnVncScale: document.getElementById('btnVncScale'),
    btnVncCtrlAltDel: document.getElementById('btnVncCtrlAltDel'),
    btnVncMaximize: document.getElementById('btnVncMaximize'),
    btnVncFullscreen: document.getElementById('btnVncFullscreen'),
    btnVncReconnect: document.getElementById('btnVncReconnect'),
    btnCloseVnc: document.getElementById('btnCloseVnc'),
    sftpDrawer: document.getElementById('sftpDrawer'),
    btnCloseSftp: document.getElementById('btnCloseSftp'),
    sftpPathInput: document.getElementById('sftpPathInput'),
    btnSftpGo: document.getElementById('btnSftpGo'),
    btnSftpUp: document.getElementById('btnSftpUp'),
    btnSftpSyncCwd: document.getElementById('btnSftpSyncCwd'),
    btnSftpNewFolder: document.getElementById('btnSftpNewFolder'),
    btnSftpRefresh: document.getElementById('btnSftpRefresh'),
    sftpBreadcrumb: document.getElementById('sftpBreadcrumb'),
    sftpDropzone: document.getElementById('sftpDropzone'),
    btnUploadFiles: document.getElementById('btnUploadFiles'),
    uploadList: document.getElementById('uploadList'),
    sftpStatus: document.getElementById('sftpStatus'),
    sftpFileList: document.getElementById('sftpFileList'),
    toastContainer: document.getElementById('toastContainer'),

    // Host modal
    hostModal: document.getElementById('hostModal'),
    hostModalTitle: document.getElementById('hostModalTitle'),
    hostForm: document.getElementById('hostForm'),
    fieldHostId: document.getElementById('fieldHostId'),
    fieldName: document.getElementById('fieldName'),
    fieldHost: document.getElementById('fieldHost'),
    fieldPort: document.getElementById('fieldPort'),
    fieldUsername: document.getElementById('fieldUsername'),
    fieldPassword: document.getElementById('fieldPassword'),
    btnTogglePassword: document.getElementById('btnTogglePassword'),
    passwordHint: document.getElementById('passwordHint'),
    fieldEnableVnc: document.getElementById('fieldEnableVnc'),
    vncConfigFields: document.getElementById('vncConfigFields'),
    fieldVncPort: document.getElementById('fieldVncPort'),
    fieldVncPassword: document.getElementById('fieldVncPassword'),
    vncPasswordHint: document.getElementById('vncPasswordHint'),
    btnSaveAndConnect: document.getElementById('btnSaveAndConnect'),

    // Rename modal
    renameModal: document.getElementById('renameModal'),
    renameForm: document.getElementById('renameForm'),
    renameHostId: document.getElementById('renameHostId'),
    renameInput: document.getElementById('renameInput'),

    // Mkdir modal
    mkdirModal: document.getElementById('mkdirModal'),
    mkdirForm: document.getElementById('mkdirForm'),
    mkdirInput: document.getElementById('mkdirInput'),
  };

  function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    dom.toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  function formatSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  // ==================== Hosts Management ====================
  async function loadHosts() {
    state.hosts = await api.listHosts();
    renderHostList();
  }

  function renderHostList() {
    const q = state.searchQuery.trim().toLowerCase();
    const list = q
      ? state.hosts.filter(
          (h) =>
            h.name.toLowerCase().includes(q) ||
            h.host.toLowerCase().includes(q) ||
            h.username.toLowerCase().includes(q)
        )
      : state.hosts;

    dom.hostList.innerHTML = '';

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'host-empty';
      empty.textContent = state.hosts.length === 0
        ? '暂无保存的主机\n点击右上角「+ 新建」添加'
        : '没有匹配的主机';
      dom.hostList.appendChild(empty);
      return;
    }

    for (const host of list) {
      const item = document.createElement('div');
      item.className = 'host-item';
      item.title = `点击连接 ${host.username}@${host.host}:${host.port}`;

      const info = document.createElement('div');
      info.className = 'host-item-info';

      const nameRow = document.createElement('div');
      nameRow.className = 'host-name-row';

      const nameEl = document.createElement('div');
      nameEl.className = 'host-item-name';
      nameEl.textContent = host.name;
      nameRow.appendChild(nameEl);

      if (host.enableVnc) {
        const badge = document.createElement('span');
        badge.className = 'host-badge-vnc';
        badge.textContent = '桌面';
        badge.title = `已标记支持远程桌面 (端口 ${host.vncPort || 5900})`;
        nameRow.appendChild(badge);
      }

      const subEl = document.createElement('div');
      subEl.className = 'host-item-sub';
      subEl.textContent = `${host.username}@${host.host}:${host.port}`;

      info.appendChild(nameRow);
      info.appendChild(subEl);

      const actions = document.createElement('div');
      actions.className = 'host-item-actions';

      const btnRename = document.createElement('button');
      btnRename.className = 'icon-btn';
      btnRename.title = '修改显示名称';
      btnRename.textContent = '✎';
      btnRename.addEventListener('click', (e) => {
        e.stopPropagation();
        openRenameModal(host);
      });

      const btnEdit = document.createElement('button');
      btnEdit.className = 'icon-btn';
      btnEdit.title = '编辑连接配置';
      btnEdit.textContent = '⚙';
      btnEdit.addEventListener('click', (e) => {
        e.stopPropagation();
        openEditHostModal(host.id);
      });

      const btnDelete = document.createElement('button');
      btnDelete.className = 'icon-btn danger';
      btnDelete.title = '删除主机';
      btnDelete.textContent = '✕';
      btnDelete.addEventListener('click', async (e) => {
        e.stopPropagation();
        const confirmed = window.confirm(`确定删除已保存的主机「${host.name}」吗？`);
        if (!confirmed) return;
        await api.deleteHost(host.id);
        showToast(`已删除 ${host.name}`);
        await loadHosts();
      });

      actions.appendChild(btnRename);
      actions.appendChild(btnEdit);
      actions.appendChild(btnDelete);

      item.appendChild(info);
      item.appendChild(actions);

      item.addEventListener('click', () => {
        connectSavedHost(host);
      });

      dom.hostList.appendChild(item);
    }
  }

  function openAddHostModal() {
    dom.hostModalTitle.textContent = '新建 SSH 连接';
    dom.fieldHostId.value = '';
    dom.fieldName.value = '';
    dom.fieldHost.value = '';
    dom.fieldPort.value = '22';
    dom.fieldUsername.value = 'root';
    dom.fieldPassword.value = '';
    dom.fieldPassword.type = 'password';
    dom.btnTogglePassword.textContent = '显示';
    dom.passwordHint.classList.add('hidden');
    dom.fieldEnableVnc.checked = false;
    dom.vncConfigFields.classList.add('hidden');
    dom.fieldVncPort.value = '5900';
    dom.fieldVncPassword.value = '';
    dom.vncPasswordHint.classList.add('hidden');
    openModal('hostModal');
    dom.fieldHost.focus();
  }

  async function openEditHostModal(hostId) {
    const host = await api.getHost(hostId);
    if (!host) return;
    dom.hostModalTitle.textContent = '编辑 SSH 连接';
    dom.fieldHostId.value = host.id;
    dom.fieldName.value = host.name;
    dom.fieldHost.value = host.host;
    dom.fieldPort.value = String(host.port || 22);
    dom.fieldUsername.value = host.username;
    dom.fieldPassword.value = '';
    dom.fieldPassword.type = 'password';
    dom.btnTogglePassword.textContent = '显示';
    dom.passwordHint.classList.toggle('hidden', !host.hasPassword);
    dom.fieldEnableVnc.checked = Boolean(host.enableVnc);
    dom.vncConfigFields.classList.toggle('hidden', !host.enableVnc);
    dom.fieldVncPort.value = String(host.vncPort || 5900);
    dom.fieldVncPassword.value = '';
    dom.vncPasswordHint.classList.toggle('hidden', !host.hasVncPassword);
    openModal('hostModal');
    dom.fieldName.focus();
  }

  function openRenameModal(host) {
    dom.renameHostId.value = host.id;
    dom.renameInput.value = host.name;
    openModal('renameModal');
    dom.renameInput.focus();
    dom.renameInput.select();
  }

  async function saveHostFromForm() {
    const payload = {
      id: dom.fieldHostId.value || undefined,
      name: dom.fieldName.value.trim(),
      host: dom.fieldHost.value.trim(),
      port: Number(dom.fieldPort.value) || 22,
      username: dom.fieldUsername.value.trim(),
      password: dom.fieldPassword.value,
      enableVnc: dom.fieldEnableVnc.checked,
      vncPort: Number(dom.fieldVncPort.value) || 5900,
      vncPassword: dom.fieldVncPassword.value,
    };
    if (!payload.host || !payload.username) {
      showToast('请填写主机地址和用户名', 'error');
      return null;
    }
    const saved = await api.saveHost(payload);
    closeModal('hostModal');
    await loadHosts();
    // Update open session metadata if matching hostId
    for (const session of state.sessions.values()) {
      if (session.hostId === saved.id) {
        session.name = saved.name;
        session.enableVnc = saved.enableVnc;
        session.vncPort = saved.vncPort;
      }
    }
    renderTabs();
    const active = state.sessions.get(state.activeSessionId);
    if (active) {
      dom.btnOpenDesktop.classList.toggle('hidden', !active.enableVnc);
    }
    return saved;
  }

  // ==================== SSH Sessions & Terminal ====================
  function createTerminalInstance() {
    const term = new TerminalCtor({
      cursorBlink: true,
      fontFamily: 'Consolas, "Cascadia Mono", "Courier New", monospace',
      fontSize: 14,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: {
        background: '#0d1117',
        foreground: '#e6edf3',
        cursor: '#58a6ff',
        selectionBackground: 'rgba(56, 139, 253, 0.35)',
        black: '#484f58',
        red: '#ff7b72',
        green: '#3fb950',
        yellow: '#d29922',
        blue: '#58a6ff',
        magenta: '#bc8cff',
        cyan: '#39c5cf',
        white: '#b1bac4',
      },
    });
    const fitAddon = new FitAddonCtor();
    term.loadAddon(fitAddon);
    return { term, fitAddon };
  }

  async function connectSavedHost(host) {
    showToast(`正在连接 ${host.name}...`);
    try {
      const cols = 100;
      const rows = 30;
      const info = await api.connectHost(host.id, cols, rows);

      const paneEl = document.createElement('div');
      paneEl.className = 'term-pane';
      dom.terminalContainer.appendChild(paneEl);

      const { term, fitAddon } = createTerminalInstance();
      term.open(paneEl);

      const session = {
        id: info.sessionId,
        hostId: host.id,
        name: host.name,
        host: info.host,
        port: info.port,
        username: info.username,
        enableVnc: Boolean(host.enableVnc),
        vncPort: Number(host.vncPort) || 5900,
        status: 'connected',
        cwd: info.cwd || '/',
        sftpPath: info.cwd || '/',
        term,
        fitAddon,
        paneEl,
      };

      term.onData((data) => {
        api.write(session.id, data);
      });

      // Auto-copy selected text on mouse release (supports drag, double-click, triple-click, even if released outside)
      paneEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        window.addEventListener(
          'mouseup',
          () => {
            setTimeout(() => {
              const selection = term.getSelection();
              if (selection) {
                api.writeClipboard(selection);
                showToast('已自动复制选中文本');
              }
            }, 0);
          },
          { once: true }
        );
      });

      // Right-click to paste clipboard text directly (handles CRLF & bracketed paste)
      paneEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const text = api.readClipboard();
        if (text) {
          term.paste(text);
          term.clearSelection();
        }
        term.focus();
      });

      state.sessions.set(session.id, session);
      activateSession(session.id);
      showToast(`已连接到 ${host.name}`, 'success');
    } catch (err) {
      showToast(err.message || '连接失败', 'error');
    }
  }

  function activateSession(sessionId) {
    if (state.vnc.open && state.vnc.sessionId !== sessionId) {
      closeRemoteDesktop();
    }
    state.activeSessionId = sessionId;

    const hasSessions = state.sessions.size > 0;
    const active = state.sessions.get(sessionId);
    dom.emptyState.classList.toggle('hidden', hasSessions);
    dom.terminalContainer.classList.toggle('hidden', !hasSessions);
    dom.btnOpenLocation.classList.toggle('hidden', !hasSessions);
    dom.cwdBadge.classList.toggle('hidden', !hasSessions);
    dom.btnOpenDesktop.classList.toggle('hidden', !(active && active.enableVnc));

    for (const [id, session] of state.sessions.entries()) {
      const isActive = id === sessionId;
      session.paneEl.classList.toggle('active', isActive);
    }

    renderTabs();

    if (active) {
      updateCwdUI(active);
      requestAnimationFrame(() => {
        fitActiveTerminal();
        active.term.focus();
      });
      if (state.sftpOpen) {
        loadSftpDirectory(active.id, active.sftpPath || active.cwd);
      }
    } else {
      closeSftpDrawer();
    }
  }

  function fitActiveTerminal() {
    const active = state.sessions.get(state.activeSessionId);
    if (!active) return;
    try {
      active.fitAddon.fit();
      api.resize(active.id, active.term.cols, active.term.rows);
    } catch {
      // ignore if hidden
    }
  }

  function updateCwdUI(session) {
    if (!session || session.id !== state.activeSessionId) return;
    dom.cwdBadge.textContent = session.cwd || '/';
    dom.cwdBadge.title = `当前终端目录: ${session.cwd || '/'}`;
  }

  async function closeSession(sessionId) {
    if (state.vnc.open && state.vnc.sessionId === sessionId) {
      await closeRemoteDesktop();
    }
    const session = state.sessions.get(sessionId);
    if (!session) return;
    await api.disconnect(sessionId);
    session.term.dispose();
    session.paneEl.remove();
    state.sessions.delete(sessionId);

    if (state.activeSessionId === sessionId) {
      const remaining = Array.from(state.sessions.keys());
      const nextId = remaining.length ? remaining[remaining.length - 1] : null;
      activateSession(nextId);
    } else {
      renderTabs();
    }
  }

  function renderTabs() {
    dom.tabBar.innerHTML = '';
    for (const session of state.sessions.values()) {
      const tab = document.createElement('div');
      tab.className = `session-tab ${session.id === state.activeSessionId ? 'active' : ''}`;

      const dot = document.createElement('span');
      dot.className = `tab-status-dot ${session.status}`;

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = session.name;

      const closeBtn = document.createElement('button');
      closeBtn.className = 'tab-close';
      closeBtn.textContent = '✕';
      closeBtn.title = '关闭标签';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeSession(session.id);
      });

      tab.appendChild(dot);
      tab.appendChild(title);
      tab.appendChild(closeBtn);
      tab.addEventListener('click', () => activateSession(session.id));

      dom.tabBar.appendChild(tab);
    }
  }

  // ==================== SFTP Drawer & File Upload ====================
  async function openCurrentLocation() {
    const session = state.sessions.get(state.activeSessionId);
    if (!session) return;

    state.sftpOpen = true;
    dom.sftpDrawer.classList.remove('hidden');
    requestAnimationFrame(() => fitActiveTerminal());

    // Open at tracked terminal CWD
    const targetPath = session.cwd || '/';
    await loadSftpDirectory(session.id, targetPath);
  }

  function closeSftpDrawer() {
    state.sftpOpen = false;
    dom.sftpDrawer.classList.add('hidden');
    requestAnimationFrame(() => fitActiveTerminal());
  }

  async function loadSftpDirectory(sessionId, remotePath) {
    const session = state.sessions.get(sessionId);
    if (!session) return;

    dom.sftpStatus.textContent = '正在加载目录...';
    dom.sftpStatus.classList.remove('hidden');

    try {
      const data = await api.listDirectory(sessionId, remotePath);
      if (state.activeSessionId !== sessionId) return;

      session.sftpPath = data.path;
      dom.sftpPathInput.value = data.path;
      dom.btnSftpUp.disabled = !data.parentPath;
      dom.btnSftpUp.dataset.parent = data.parentPath || '';
      dom.sftpStatus.classList.add('hidden');

      renderBreadcrumb(sessionId, data.path);
      renderSftpList(sessionId, data);
    } catch (err) {
      dom.sftpStatus.textContent = err.message || '读取目录失败';
      dom.sftpStatus.classList.remove('hidden');
    }
  }

  function renderBreadcrumb(sessionId, fullPath) {
    dom.sftpBreadcrumb.innerHTML = '';
    const parts = fullPath.split('/').filter(Boolean);

    const rootBtn = document.createElement('button');
    rootBtn.className = 'crumb-btn';
    rootBtn.textContent = '/';
    rootBtn.addEventListener('click', () => loadSftpDirectory(sessionId, '/'));
    dom.sftpBreadcrumb.appendChild(rootBtn);

    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      const target = acc;
      const sep = document.createElement('span');
      sep.textContent = '›';
      dom.sftpBreadcrumb.appendChild(sep);

      const btn = document.createElement('button');
      btn.className = 'crumb-btn';
      btn.textContent = part;
      btn.addEventListener('click', () => loadSftpDirectory(sessionId, target));
      dom.sftpBreadcrumb.appendChild(btn);
    }
  }

  function renderSftpList(sessionId, data) {
    dom.sftpFileList.innerHTML = '';

    if (data.parentPath) {
      const upRow = document.createElement('div');
      upRow.className = 'sftp-row dir';
      upRow.innerHTML = `
        <div class="sftp-row-main">
          <span class="sftp-icon">↩</span>
          <span class="sftp-name">.. (返回上级目录)</span>
        </div>
      `;
      upRow.addEventListener('click', () => loadSftpDirectory(sessionId, data.parentPath));
      dom.sftpFileList.appendChild(upRow);
    }

    if (!data.items.length) {
      const empty = document.createElement('div');
      empty.className = 'sftp-empty';
      empty.textContent = '当前文件夹为空，可直接点击上方按钮或拖拽文件上传';
      dom.sftpFileList.appendChild(empty);
      return;
    }

    for (const item of data.items) {
      const row = document.createElement('div');
      row.className = `sftp-row ${item.isDirectory ? 'dir' : 'file'}`;

      const main = document.createElement('div');
      main.className = 'sftp-row-main';

      const icon = document.createElement('span');
      icon.className = 'sftp-icon';
      icon.textContent = item.isDirectory ? '📁' : '📄';

      const name = document.createElement('span');
      name.className = 'sftp-name';
      name.textContent = item.name;
      name.title = item.path;

      main.appendChild(icon);
      main.appendChild(name);

      const meta = document.createElement('div');
      meta.className = 'sftp-meta';

      if (item.isDirectory) {
        const enterHint = document.createElement('span');
        enterHint.textContent = '进入 ›';
        meta.appendChild(enterHint);
        row.addEventListener('click', () => loadSftpDirectory(sessionId, item.path));
      } else {
        const sizeEl = document.createElement('span');
        sizeEl.textContent = formatSize(item.size);
        meta.appendChild(sizeEl);

        const dlBtn = document.createElement('button');
        dlBtn.className = 'icon-btn';
        dlBtn.title = '下载到本地';
        dlBtn.textContent = '⬇';
        dlBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const res = await api.downloadFile(sessionId, item.path, item.name);
            if (!res.canceled) {
              showToast(`已下载 ${item.name}`, 'success');
            }
          } catch (err) {
            showToast(err.message || '下载失败', 'error');
          }
        });
        meta.appendChild(dlBtn);
      }

      row.appendChild(main);
      row.appendChild(meta);
      dom.sftpFileList.appendChild(row);
    }
  }

  function renderUploads() {
    const items = Array.from(state.uploads.values());
    if (!items.length) {
      dom.uploadList.classList.add('hidden');
      dom.uploadList.innerHTML = '';
      return;
    }

    dom.uploadList.classList.remove('hidden');
    dom.uploadList.innerHTML = '';

    for (const u of items) {
      const wrap = document.createElement('div');
      wrap.className = 'upload-item';

      const row = document.createElement('div');
      row.className = 'upload-item-row';

      const name = document.createElement('span');
      name.className = 'upload-item-name';
      name.textContent = u.fileName;

      const status = document.createElement('span');
      status.textContent =
        u.status === 'done'
          ? '完成'
          : u.status === 'error'
            ? `失败: ${u.error || ''}`
            : `${u.percent || 0}%`;

      row.appendChild(name);
      row.appendChild(status);

      const track = document.createElement('div');
      track.className = 'upload-progress-track';
      const fill = document.createElement('div');
      fill.className = `upload-progress-fill ${u.status === 'error' ? 'error' : ''}`;
      fill.style.width = `${u.status === 'error' ? 100 : u.percent || 0}%`;
      track.appendChild(fill);

      wrap.appendChild(row);
      wrap.appendChild(track);
      dom.uploadList.appendChild(wrap);
    }
  }

  async function handleUploadResult(sessionId, remoteDir, results) {
    if (!results || !results.length) return;
    const okCount = results.filter((r) => r.success).length;
    const failCount = results.length - okCount;
    if (okCount > 0) {
      showToast(`成功上传 ${okCount} 个文件到 ${remoteDir}`, 'success');
      await loadSftpDirectory(sessionId, remoteDir);
    }
    if (failCount > 0) {
      showToast(`${failCount} 个文件上传失败`, 'error');
    }
    setTimeout(() => {
      for (const [id, u] of state.uploads.entries()) {
        if (u.status === 'done') state.uploads.delete(id);
      }
      renderUploads();
    }, 3500);
  }

  // ==================== Event Bindings ====================
  dom.hostSearchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderHostList();
  });

  dom.btnAddHost.addEventListener('click', openAddHostModal);
  dom.btnEmptyAddHost.addEventListener('click', openAddHostModal);

  dom.btnTogglePassword.addEventListener('click', () => {
    const isPwd = dom.fieldPassword.type === 'password';
    dom.fieldPassword.type = isPwd ? 'text' : 'password';
    dom.btnTogglePassword.textContent = isPwd ? '隐藏' : '显示';
  });

  dom.hostForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const saved = await saveHostFromForm();
      if (saved) showToast(`已保存 ${saved.name}`, 'success');
    } catch (err) {
      showToast(err.message || '保存失败', 'error');
    }
  });

  dom.btnSaveAndConnect.addEventListener('click', async () => {
    try {
      const saved = await saveHostFromForm();
      if (saved) {
        connectSavedHost(saved);
      }
    } catch (err) {
      showToast(err.message || '保存失败', 'error');
    }
  });

  dom.renameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = dom.renameHostId.value;
    const newName = dom.renameInput.value.trim();
    if (!newName) return;
    try {
      const updated = await api.renameHost(id, newName);
      closeModal('renameModal');
      await loadHosts();
      for (const session of state.sessions.values()) {
        if (session.hostId === id) {
          session.name = updated.name;
        }
      }
      renderTabs();
      showToast(`已重命名为「${updated.name}」`, 'success');
    } catch (err) {
      showToast(err.message || '重命名失败', 'error');
    }
  });

  dom.mkdirForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const session = state.sessions.get(state.activeSessionId);
    const folderName = dom.mkdirInput.value.trim();
    if (!session || !folderName) return;
    try {
      await api.createDirectory(session.id, session.sftpPath || '/', folderName);
      closeModal('mkdirModal');
      dom.mkdirInput.value = '';
      showToast(`已创建文件夹 ${folderName}`, 'success');
      await loadSftpDirectory(session.id, session.sftpPath || '/');
    } catch (err) {
      showToast(err.message || '创建文件夹失败', 'error');
    }
  });

  // Modal close buttons only (disable backdrop click-to-close to prevent accidental form loss)
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  // SFTP buttons
  dom.btnOpenLocation.addEventListener('click', openCurrentLocation);
  dom.btnCloseSftp.addEventListener('click', closeSftpDrawer);

  dom.btnSftpGo.addEventListener('click', () => {
    const session = state.sessions.get(state.activeSessionId);
    if (!session) return;
    loadSftpDirectory(session.id, dom.sftpPathInput.value.trim() || '/');
  });

  dom.sftpPathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      dom.btnSftpGo.click();
    }
  });

  dom.btnSftpUp.addEventListener('click', () => {
    const session = state.sessions.get(state.activeSessionId);
    const parent = dom.btnSftpUp.dataset.parent;
    if (session && parent) {
      loadSftpDirectory(session.id, parent);
    }
  });

  dom.btnSftpSyncCwd.addEventListener('click', async () => {
    const session = state.sessions.get(state.activeSessionId);
    if (!session) return;
    try {
      const cwd = await api.syncCwd(session.id);
      session.cwd = cwd;
      updateCwdUI(session);
      await loadSftpDirectory(session.id, cwd);
      showToast(`已定位到 ${cwd}`);
    } catch (err) {
      showToast(err.message || '同步目录失败', 'error');
    }
  });

  dom.btnSftpNewFolder.addEventListener('click', () => {
    dom.mkdirInput.value = '';
    openModal('mkdirModal');
    dom.mkdirInput.focus();
  });

  dom.btnSftpRefresh.addEventListener('click', () => {
    const session = state.sessions.get(state.activeSessionId);
    if (session) {
      loadSftpDirectory(session.id, session.sftpPath || session.cwd);
    }
  });

  dom.btnUploadFiles.addEventListener('click', async () => {
    const session = state.sessions.get(state.activeSessionId);
    if (!session) return;
    const remoteDir = session.sftpPath || session.cwd || '/';
    try {
      const res = await api.pickAndUpload(session.id, remoteDir);
      if (!res.canceled) {
        await handleUploadResult(session.id, remoteDir, res.results);
      }
    } catch (err) {
      showToast(err.message || '上传失败', 'error');
    }
  });

  // Drag & drop upload on SFTP drawer
  ['dragenter', 'dragover'].forEach((evt) => {
    dom.sftpDrawer.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dom.sftpDropzone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    dom.sftpDrawer.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dom.sftpDropzone.classList.remove('drag-over');
    });
  });

  dom.sftpDrawer.addEventListener('drop', async (e) => {
    const session = state.sessions.get(state.activeSessionId);
    if (!session) return;
    const files = Array.from(e.dataTransfer.files || []);
    const filePaths = files.map((f) => api.getPathForFile(f)).filter(Boolean);
    if (!filePaths.length) return;
    const remoteDir = session.sftpPath || session.cwd || '/';
    try {
      const res = await api.uploadPaths(session.id, remoteDir, filePaths);
      await handleUploadResult(session.id, remoteDir, res.results);
    } catch (err) {
      showToast(err.message || '拖拽上传失败', 'error');
    }
  });

  // Main process event listeners
  api.onSSHData(({ sessionId, data }) => {
    const session = state.sessions.get(sessionId);
    if (session) {
      session.term.write(data);
    }
  });

  api.onSSHStatus(({ sessionId, status, message }) => {
    const session = state.sessions.get(sessionId);
    if (!session) return;
    session.status = status;
    renderTabs();
    if (message) {
      session.term.writeln(`\r\n\x1b[33m[${message}]\x1b[0m`);
    }
  });

  api.onSSHCwd(({ sessionId, cwd }) => {
    const session = state.sessions.get(sessionId);
    if (!session) return;
    session.cwd = cwd;
    updateCwdUI(session);
  });

  api.onUploadProgress((payload) => {
    if (payload.sessionId !== state.activeSessionId) return;
    state.uploads.set(payload.uploadId, payload);
    renderUploads();
  });

  // Resize terminal on window resize
  const resizeObserver = new ResizeObserver(() => {
    fitActiveTerminal();
  });
  resizeObserver.observe(dom.terminalContainer);

  // Keyboard shortcuts (capture phase so ESC exits fullscreen even when terminal/noVNC has focus)
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && state.isFullscreen) {
        e.preventDefault();
        e.stopPropagation();
        exitFullscreen();
      }
    },
    true
  );

  // ==================== Built-in Remote Desktop (noVNC) ====================
  let cachedRFBCtor = null;

  async function loadRFBCtor() {
    if (!cachedRFBCtor) {
      const mod = await import('../../node_modules/@novnc/novnc/core/rfb.js');
      cachedRFBCtor = mod.default;
    }
    return cachedRFBCtor;
  }

  function setVncStatus(text, type = '') {
    dom.vncStatusBadge.textContent = text;
    dom.vncStatusBadge.className = `vnc-status-badge ${type}`.trim();
  }

  async function openRemoteDesktop() {
    const session = state.sessions.get(state.activeSessionId);
    if (!session) return;

    await closeRemoteDesktop({ keepOverlay: true });

    state.vnc.open = true;
    state.vnc.sessionId = session.id;
    dom.vncTitle.textContent = `远程桌面 - ${session.name} (127.0.0.1:${session.vncPort || 5900})`;
    dom.vncOverlay.classList.remove('hidden');
    dom.vncScreen.innerHTML = '';
    setVncStatus('正在建立 SSH 隧道...');

    try {
      const RFB = await loadRFBCtor();
      const { bridgeId, wsUrl, vncPassword } = await api.startVnc(session.id, session.vncPort);
      if (!state.vnc.open || state.vnc.sessionId !== session.id) {
        await api.stopVnc(bridgeId);
        return;
      }

      state.vnc.bridgeId = bridgeId;
      setVncStatus('正在连接远程桌面...');

      const rfb = new RFB(dom.vncScreen, wsUrl, {
        credentials: vncPassword ? { password: vncPassword } : undefined,
      });
      rfb.scaleViewport = state.vnc.scaleViewport;
      rfb.clipViewport = false;
      rfb.resizeSession = false;
      rfb.background = '#080b0f';

      rfb.addEventListener('connect', () => {
        setVncStatus('已连接', 'connected');
        rfb.focus();
      });

      rfb.addEventListener('disconnect', (e) => {
        const clean = e.detail && e.detail.clean;
        setVncStatus(clean ? '已断开' : '连接中断（请确认远程 x11vnc 已启动）', 'error');
      });

      rfb.addEventListener('credentialsrequired', () => {
        const pwd = window.prompt('远程 VNC 服务需要密码，请输入 VNC 密码：');
        if (pwd !== null) {
          rfb.sendCredentials({ password: pwd });
        } else {
          closeRemoteDesktop();
        }
      });

      rfb.addEventListener('clipboard', (e) => {
        if (e.detail && e.detail.text) {
          api.writeClipboard(e.detail.text);
        }
      });

      state.vnc.rfb = rfb;
    } catch (err) {
      setVncStatus('连接失败', 'error');
      showToast(err.message || '打开远程桌面失败', 'error');
    }
  }

  async function closeRemoteDesktop({ keepOverlay = false } = {}) {
    if (state.vnc.rfb) {
      try {
        state.vnc.rfb.disconnect();
      } catch {
        // ignore
      }
      state.vnc.rfb = null;
    }
    if (state.vnc.bridgeId) {
      const bid = state.vnc.bridgeId;
      state.vnc.bridgeId = null;
      await api.stopVnc(bid);
    }
    if (!keepOverlay) {
      state.vnc.open = false;
      state.vnc.sessionId = null;
      dom.vncOverlay.classList.add('hidden');
      dom.vncScreen.innerHTML = '';
      const active = state.sessions.get(state.activeSessionId);
      if (active) {
        requestAnimationFrame(() => {
          fitActiveTerminal();
          active.term.focus();
        });
      }
    }
  }

  // ==================== Window Maximize & Fullscreen ====================
  function updateMaximizeButtons(isMax) {
    state.isMaximized = Boolean(isMax);
    const label = state.isMaximized ? '❐ 恢复默认' : '⛶ 最大化';
    const title = state.isMaximized ? '恢复默认窗口大小 (1220×780)' : '最大化窗口';
    dom.btnToggleMaximize.textContent = label;
    dom.btnToggleMaximize.title = title;
    dom.btnVncMaximize.textContent = label;
    dom.btnVncMaximize.title = title;
  }

  function applyFullscreenUI(isFs) {
    state.isFullscreen = Boolean(isFs);
    document.body.classList.toggle('is-fullscreen', state.isFullscreen);
    dom.btnExitFullscreen.classList.toggle('hidden', !state.isFullscreen);
    requestAnimationFrame(() => fitActiveTerminal());
  }

  async function enterFullscreen() {
    const isFs = await api.setFullscreen(true);
    applyFullscreenUI(isFs);
  }

  async function exitFullscreen() {
    const isFs = await api.setFullscreen(false);
    applyFullscreenUI(isFs);
  }

  async function handleToggleMaximize() {
    if (state.isFullscreen) {
      await exitFullscreen();
    }
    const isMax = await api.toggleMaximizeWindow();
    updateMaximizeButtons(isMax);
  }

  dom.btnToggleMaximize.addEventListener('click', handleToggleMaximize);
  dom.btnVncMaximize.addEventListener('click', handleToggleMaximize);
  dom.btnFullscreen.addEventListener('click', enterFullscreen);
  dom.btnVncFullscreen.addEventListener('click', enterFullscreen);
  dom.btnExitFullscreen.addEventListener('click', exitFullscreen);
  api.onWindowMaximizedChanged((isMax) => updateMaximizeButtons(isMax));
  api.onWindowFullscreenChanged((isFs) => applyFullscreenUI(isFs));

  dom.fieldEnableVnc.addEventListener('change', () => {
    dom.vncConfigFields.classList.toggle('hidden', !dom.fieldEnableVnc.checked);
  });

  dom.btnOpenDesktop.addEventListener('click', openRemoteDesktop);
  dom.btnCloseVnc.addEventListener('click', () => closeRemoteDesktop());
  dom.btnVncReconnect.addEventListener('click', openRemoteDesktop);
  dom.btnVncCtrlAltDel.addEventListener('click', () => {
    if (state.vnc.rfb) {
      state.vnc.rfb.sendCtrlAltDel();
      showToast('已发送 Ctrl+Alt+Del');
    }
  });
  dom.btnVncScale.addEventListener('click', () => {
    state.vnc.scaleViewport = !state.vnc.scaleViewport;
    dom.btnVncScale.classList.toggle('active-toggle', state.vnc.scaleViewport);
    if (state.vnc.rfb) {
      state.vnc.rfb.scaleViewport = state.vnc.scaleViewport;
    }
  });

  // Boot
  api.isWindowMaximized().then(updateMaximizeButtons);
  api.isWindowFullscreen().then(applyFullscreenUI);
  loadHosts();
})();

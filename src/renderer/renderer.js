(() => {
  const api = window.sshAPI;
  const TerminalCtor = window.Terminal;
  const FitAddonCtor = window.FitAddon && window.FitAddon.FitAddon;
  const WebglAddonCtor = window.WebglAddon && window.WebglAddon.WebglAddon;

  const COLLAPSED_STORAGE_KEY = 'simplessh_collapsed_groups';

  function loadCollapsedGroups() {
    try {
      const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
      const arr = JSON.parse(raw || '[]');
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }

  function persistCollapsedGroups() {
    try {
      localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(Array.from(state.collapsedGroups)));
    } catch {
      // ignore
    }
  }

  // App state
  const state = {
    hosts: [],
    groups: [],
    collapsedGroups: loadCollapsedGroups(),
    dragHostId: null,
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
    batch: {
      open: false,
      liveSync: false,
      unselectedIds: new Set(), // all connected sessions are selected by default unless unchecked
      history: [],
      historyIndex: -1,
    },
  };

  // DOM refs
  const dom = {
    hostList: document.getElementById('hostList'),
    hostSearchInput: document.getElementById('hostSearchInput'),
    btnAddGroup: document.getElementById('btnAddGroup'),
    btnAddHost: document.getElementById('btnAddHost'),
    btnEmptyAddHost: document.getElementById('btnEmptyAddHost'),
    tabBar: document.getElementById('tabBar'),
    cwdBadge: document.getElementById('cwdBadge'),
    btnOpenDesktop: document.getElementById('btnOpenDesktop'),
    btnBatchCmd: document.getElementById('btnBatchCmd'),
    btnOpenLocation: document.getElementById('btnOpenLocation'),
    btnToggleMaximize: document.getElementById('btnToggleMaximize'),
    btnFullscreen: document.getElementById('btnFullscreen'),
    btnExitFullscreen: document.getElementById('btnExitFullscreen'),
    emptyState: document.getElementById('emptyState'),
    terminalContainer: document.getElementById('terminalContainer'),
    batchBar: document.getElementById('batchBar'),
    batchTargetList: document.getElementById('batchTargetList'),
    btnBatchSelectAll: document.getElementById('btnBatchSelectAll'),
    chkBatchLiveSync: document.getElementById('chkBatchLiveSync'),
    btnCloseBatch: document.getElementById('btnCloseBatch'),
    batchCmdInput: document.getElementById('batchCmdInput'),
    btnBatchSend: document.getElementById('btnBatchSend'),
    btnBatchCtrlC: document.getElementById('btnBatchCtrlC'),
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
    fieldGroupId: document.getElementById('fieldGroupId'),
    fieldJumpHostId: document.getElementById('fieldJumpHostId'),
    customJumpFields: document.getElementById('customJumpFields'),
    fieldJumpHost: document.getElementById('fieldJumpHost'),
    fieldJumpPort: document.getElementById('fieldJumpPort'),
    fieldJumpUsername: document.getElementById('fieldJumpUsername'),
    fieldJumpPassword: document.getElementById('fieldJumpPassword'),
    jumpPasswordHint: document.getElementById('jumpPasswordHint'),
    fieldEnableVnc: document.getElementById('fieldEnableVnc'),
    vncConfigFields: document.getElementById('vncConfigFields'),
    fieldVncPort: document.getElementById('fieldVncPort'),
    fieldVncPassword: document.getElementById('fieldVncPassword'),
    vncPasswordHint: document.getElementById('vncPasswordHint'),
    btnSaveAndConnect: document.getElementById('btnSaveAndConnect'),

    // Group modal
    groupModal: document.getElementById('groupModal'),
    groupModalTitle: document.getElementById('groupModalTitle'),
    groupForm: document.getElementById('groupForm'),
    groupModalId: document.getElementById('groupModalId'),
    groupNameInput: document.getElementById('groupNameInput'),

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

  // ==================== Hosts & Groups Management ====================
  async function loadHosts() {
    const [groups, hosts] = await Promise.all([api.listGroups(), api.listHosts()]);
    state.groups = groups;
    state.hosts = hosts;
    renderHostList();
  }

  function createHostItemElement(host, hostById) {
    const jumpHost = host.jumpHostId ? hostById.get(host.jumpHostId) : null;
    const customJump = !jumpHost && host.customJump && host.customJump.host ? host.customJump : null;
    const jumpLabel = jumpHost ? jumpHost.name : customJump ? customJump.host : '';

    const item = document.createElement('div');
    item.className = 'host-item';
    item.draggable = true;
    item.title = jumpLabel
      ? `点击经由「${jumpLabel}」中转连接 ${host.username}@${host.host}:${host.port}`
      : `点击连接 ${host.username}@${host.host}:${host.port}`;

    item.addEventListener('dragstart', (e) => {
      state.dragHostId = host.id;
      item.classList.add('dragging');
      const dz = document.getElementById('ungroupDropzone');
      if (dz) dz.classList.remove('hidden');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', host.id);
      }
    });

    item.addEventListener('dragend', () => {
      state.dragHostId = null;
      item.classList.remove('dragging');
      const dz = document.getElementById('ungroupDropzone');
      if (dz) dz.classList.add('hidden');
    });

    const info = document.createElement('div');
    info.className = 'host-item-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'host-name-row';

    const nameEl = document.createElement('div');
    nameEl.className = 'host-item-name';
    nameEl.textContent = host.name;
    nameRow.appendChild(nameEl);

    if (jumpLabel) {
      const jumpBadge = document.createElement('span');
      jumpBadge.className = 'host-badge-jump';
      jumpBadge.textContent = '中转';
      jumpBadge.title = jumpHost
        ? `经由 ${jumpHost.name} (${jumpHost.host}) 中转`
        : `经由 ${customJump.username}@${customJump.host}:${customJump.port} 中转`;
      nameRow.appendChild(jumpBadge);
    }

    if (host.enableVnc) {
      const badge = document.createElement('span');
      badge.className = 'host-badge-vnc';
      badge.textContent = '桌面';
      badge.title = `已标记支持远程桌面 (端口 ${host.vncPort || 5900})`;
      nameRow.appendChild(badge);
    }

    const subEl = document.createElement('div');
    subEl.className = 'host-item-sub';
    subEl.textContent = jumpLabel
      ? `${host.username}@${host.host}:${host.port} ⇄ ${jumpLabel}`
      : `${host.username}@${host.host}:${host.port}`;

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

    return item;
  }

  function bindGroupDropTarget(el, targetGroupId) {
    el.addEventListener('dragover', (e) => {
      if (!state.dragHostId) return;
      e.preventDefault();
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over');
    });
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const hostId = state.dragHostId;
      state.dragHostId = null;
      if (!hostId) return;
      try {
        await api.moveHostToGroup(hostId, targetGroupId);
        if (targetGroupId && state.collapsedGroups.has(targetGroupId)) {
          state.collapsedGroups.delete(targetGroupId);
          persistCollapsedGroups();
        }
        await loadHosts();
        showToast(targetGroupId ? '已移动到该分组' : '已移回未分组');
      } catch (err) {
        showToast(err.message || '移动失败', 'error');
      }
    });
  }

  function renderHostList() {
    const q = state.searchQuery.trim().toLowerCase();
    const hostById = new Map(state.hosts.map((h) => [h.id, h]));
    const filteredHosts = q
      ? state.hosts.filter((h) => {
          const jump = h.jumpHostId ? hostById.get(h.jumpHostId) : null;
          return (
            h.name.toLowerCase().includes(q) ||
            h.host.toLowerCase().includes(q) ||
            h.username.toLowerCase().includes(q) ||
            (jump && jump.name.toLowerCase().includes(q))
          );
        })
      : state.hosts;

    dom.hostList.innerHTML = '';

    if (state.hosts.length === 0 && state.groups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'host-empty';
      empty.textContent = '暂无保存的主机\n点击右上角「+ 新建」添加\n或点击「📁+」创建文件夹分组';
      dom.hostList.appendChild(empty);
      return;
    }

    if (q && filteredHosts.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'host-empty';
      empty.textContent = '没有匹配的主机';
      dom.hostList.appendChild(empty);
      return;
    }

    const validGroupIds = new Set(state.groups.map((g) => g.id));

    // Render each folder group (Xshell-style)
    for (const group of state.groups) {
      const members = filteredHosts.filter((h) => h.groupId === group.id);
      if (q && members.length === 0) continue;

      const isCollapsed = !q && state.collapsedGroups.has(group.id);

      const block = document.createElement('div');
      block.className = 'group-block';

      const header = document.createElement('div');
      header.className = 'group-header';
      bindGroupDropTarget(header, group.id);

      const main = document.createElement('div');
      main.className = 'group-header-main';

      const chevron = document.createElement('span');
      chevron.className = 'group-chevron';
      chevron.textContent = isCollapsed ? '▸' : '▾';

      const folderIcon = document.createElement('span');
      folderIcon.className = 'group-folder-icon';
      folderIcon.textContent = isCollapsed ? '📁' : '📂';

      const nameEl = document.createElement('span');
      nameEl.className = 'group-name';
      nameEl.textContent = group.name;

      const countEl = document.createElement('span');
      countEl.className = 'group-count';
      countEl.textContent = `(${members.length})`;

      main.appendChild(chevron);
      main.appendChild(folderIcon);
      main.appendChild(nameEl);
      main.appendChild(countEl);

      const actions = document.createElement('div');
      actions.className = 'group-actions';

      const btnNewInGroup = document.createElement('button');
      btnNewInGroup.className = 'icon-btn';
      btnNewInGroup.title = `在「${group.name}」中新建主机`;
      btnNewInGroup.textContent = '+';
      btnNewInGroup.addEventListener('click', (e) => {
        e.stopPropagation();
        openAddHostModal(group.id);
      });

      const btnRenameGroup = document.createElement('button');
      btnRenameGroup.className = 'icon-btn';
      btnRenameGroup.title = '重命名分组';
      btnRenameGroup.textContent = '✎';
      btnRenameGroup.addEventListener('click', (e) => {
        e.stopPropagation();
        openRenameGroupModal(group);
      });

      const btnDeleteGroup = document.createElement('button');
      btnDeleteGroup.className = 'icon-btn danger';
      btnDeleteGroup.title = '删除分组（主机将移回未分组）';
      btnDeleteGroup.textContent = '✕';
      btnDeleteGroup.addEventListener('click', async (e) => {
        e.stopPropagation();
        const confirmed = window.confirm(
          `确定删除分组「${group.name}」吗？\n分组内的主机不会被删除，会自动移回「未分组」。`
        );
        if (!confirmed) return;
        await api.deleteGroup(group.id);
        state.collapsedGroups.delete(group.id);
        persistCollapsedGroups();
        showToast(`已删除分组「${group.name}」`);
        await loadHosts();
      });

      actions.appendChild(btnNewInGroup);
      actions.appendChild(btnRenameGroup);
      actions.appendChild(btnDeleteGroup);

      header.appendChild(main);
      header.appendChild(actions);

      header.addEventListener('click', () => {
        if (state.collapsedGroups.has(group.id)) {
          state.collapsedGroups.delete(group.id);
        } else {
          state.collapsedGroups.add(group.id);
        }
        persistCollapsedGroups();
        renderHostList();
      });

      const children = document.createElement('div');
      children.className = `group-children ${isCollapsed ? 'collapsed' : ''}`;

      if (members.length === 0) {
        const hint = document.createElement('div');
        hint.className = 'group-empty-hint';
        hint.textContent = '空分组，可拖拽主机到此处';
        children.appendChild(hint);
      } else {
        for (const host of members) {
          children.appendChild(createHostItemElement(host, hostById));
        }
      }

      block.appendChild(header);
      block.appendChild(children);
      dom.hostList.appendChild(block);
    }

    // Render ungrouped hosts ONLY when there actually are ungrouped hosts
    const ungrouped = filteredHosts.filter((h) => !h.groupId || !validGroupIds.has(h.groupId));
    if (ungrouped.length > 0) {
      if (state.groups.length > 0) {
        const ungroupedBlock = document.createElement('div');
        ungroupedBlock.className = 'group-block';

        const ungroupedCollapsed = !q && state.collapsedGroups.has('__ungrouped__');

        const header = document.createElement('div');
        header.className = 'group-header';
        bindGroupDropTarget(header, null);

        const main = document.createElement('div');
        main.className = 'group-header-main';
        main.innerHTML = `<span class="group-chevron">${ungroupedCollapsed ? '▸' : '▾'}</span><span class="group-folder-icon">📄</span><span class="group-name">未分组</span><span class="group-count">(${ungrouped.length})</span>`;
        header.appendChild(main);
        header.addEventListener('click', () => {
          if (state.collapsedGroups.has('__ungrouped__')) {
            state.collapsedGroups.delete('__ungrouped__');
          } else {
            state.collapsedGroups.add('__ungrouped__');
          }
          persistCollapsedGroups();
          renderHostList();
        });

        const children = document.createElement('div');
        children.className = `group-children ${ungroupedCollapsed ? 'collapsed' : ''}`;
        for (const host of ungrouped) {
          children.appendChild(createHostItemElement(host, hostById));
        }

        ungroupedBlock.appendChild(header);
        ungroupedBlock.appendChild(children);
        dom.hostList.appendChild(ungroupedBlock);
      } else {
        for (const host of ungrouped) {
          dom.hostList.appendChild(createHostItemElement(host, hostById));
        }
      }
    } else if (state.groups.length > 0) {
      // Hidden dropzone that appears only while dragging a host out of a group
      const dz = document.createElement('div');
      dz.id = 'ungroupDropzone';
      dz.className = 'ungroup-dropzone hidden';
      dz.textContent = '拖到此处移出分组';
      bindGroupDropTarget(dz, null);
      dom.hostList.appendChild(dz);
    }
  }

  function syncCustomJumpVisibility() {
    const isCustom = dom.fieldJumpHostId.value === '__custom__';
    dom.customJumpFields.classList.toggle('hidden', !isCustom);
  }

  function populateHostFormSelects(editingHostId = null, selectedGroupId = '', selectedJumpValue = '') {
    dom.fieldGroupId.innerHTML = '<option value="">未分组</option>';
    for (const g of state.groups) {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.name;
      dom.fieldGroupId.appendChild(opt);
    }
    dom.fieldGroupId.value = selectedGroupId || '';

    dom.fieldJumpHostId.innerHTML =
      '<option value="">直连（不使用跳板机）</option>' +
      '<option value="__custom__">手动填写中转主机（IP/用户/密码）</option>';
    for (const h of state.hosts) {
      if (editingHostId && h.id === editingHostId) continue;
      const opt = document.createElement('option');
      opt.value = h.id;
      opt.textContent = `已有主机：${h.name} (${h.username}@${h.host}:${h.port})`;
      dom.fieldJumpHostId.appendChild(opt);
    }
    dom.fieldJumpHostId.value = selectedJumpValue || '';
    syncCustomJumpVisibility();
  }

  function openAddHostModal(defaultGroupId = '') {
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
    dom.fieldJumpHost.value = '';
    dom.fieldJumpPort.value = '22';
    dom.fieldJumpUsername.value = 'root';
    dom.fieldJumpPassword.value = '';
    dom.jumpPasswordHint.classList.add('hidden');
    populateHostFormSelects(null, typeof defaultGroupId === 'string' ? defaultGroupId : '', '');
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

    const hasCustomJump = !host.jumpHostId && host.customJump && host.customJump.host;
    const jumpVal = host.jumpHostId || (hasCustomJump ? '__custom__' : '');
    dom.fieldJumpHost.value = hasCustomJump ? host.customJump.host : '';
    dom.fieldJumpPort.value = hasCustomJump ? String(host.customJump.port || 22) : '22';
    dom.fieldJumpUsername.value = hasCustomJump ? host.customJump.username || 'root' : 'root';
    dom.fieldJumpPassword.value = '';
    dom.jumpPasswordHint.classList.toggle('hidden', !(hasCustomJump && host.customJump.hasPassword));
    populateHostFormSelects(host.id, host.groupId || '', jumpVal);

    dom.fieldEnableVnc.checked = Boolean(host.enableVnc);
    dom.vncConfigFields.classList.toggle('hidden', !host.enableVnc);
    dom.fieldVncPort.value = String(host.vncPort || 5900);
    dom.fieldVncPassword.value = '';
    dom.vncPasswordHint.classList.toggle('hidden', !host.hasVncPassword);
    openModal('hostModal');
    dom.fieldName.focus();
  }

  function openCreateGroupModal() {
    dom.groupModalTitle.textContent = '新建文件夹分组';
    dom.groupModalId.value = '';
    dom.groupNameInput.value = '';
    openModal('groupModal');
    dom.groupNameInput.focus();
  }

  function openRenameGroupModal(group) {
    dom.groupModalTitle.textContent = '重命名分组';
    dom.groupModalId.value = group.id;
    dom.groupNameInput.value = group.name;
    openModal('groupModal');
    dom.groupNameInput.focus();
    dom.groupNameInput.select();
  }

  function openRenameModal(host) {
    dom.renameHostId.value = host.id;
    dom.renameInput.value = host.name;
    openModal('renameModal');
    dom.renameInput.focus();
    dom.renameInput.select();
  }

  async function saveHostFromForm() {
    const jumpSelectVal = dom.fieldJumpHostId.value;
    const isCustomJump = jumpSelectVal === '__custom__';
    let customJump = null;
    if (isCustomJump) {
      const jHost = dom.fieldJumpHost.value.trim();
      const jUser = dom.fieldJumpUsername.value.trim();
      if (!jHost || !jUser) {
        showToast('请填写中转主机的 IP 地址和用户名', 'error');
        return null;
      }
      customJump = {
        host: jHost,
        port: Number(dom.fieldJumpPort.value) || 22,
        username: jUser,
        password: dom.fieldJumpPassword.value,
      };
    }

    const payload = {
      id: dom.fieldHostId.value || undefined,
      name: dom.fieldName.value.trim(),
      host: dom.fieldHost.value.trim(),
      port: Number(dom.fieldPort.value) || 22,
      username: dom.fieldUsername.value.trim(),
      password: dom.fieldPassword.value,
      groupId: dom.fieldGroupId.value || null,
      jumpHostId: isCustomJump ? null : jumpSelectVal || null,
      customJump,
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
      scrollSensitivity: 2,
      fastScrollSensitivity: 5,
      smoothScrollDuration: 0,
      macOptionClickForcesSelection: true,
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

  function enableWebglRenderer(term) {
    if (!WebglAddonCtor) return;
    try {
      const webglAddon = new WebglAddonCtor();
      webglAddon.onContextLoss(() => {
        try {
          webglAddon.dispose();
        } catch {
          // fallback to DOM renderer automatically
        }
      });
      term.loadAddon(webglAddon);
    } catch {
      // Fallback gracefully to DOM renderer if WebGL2 is unavailable
    }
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
      enableWebglRenderer(term);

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
        if (state.batch.open && state.batch.liveSync && session.id === state.activeSessionId) {
          const targets = getSelectedBatchSessions();
          if (targets.length > 0) {
            for (const target of targets) {
              api.write(target.id, data);
            }
            return;
          }
        }
        api.write(session.id, data);
      });

      // Track active left-button selection (capture phase so nothing can swallow mousedown)
      let isMouseSelecting = false;
      let altWheelAccum = 0;

      term.attachCustomWheelEventHandler((e) => {
        const isAlt = term.buffer.active.type === 'alternate';
        if (!isAlt) return true;

        // While actively dragging a selection in vi/vim, ignore wheel so selection is never disturbed
        if (isMouseSelecting) {
          e.preventDefault();
          return false;
        }

        // Coalesce high-frequency trackpad / smooth-wheel micro-deltas in vi/vim to eliminate lag
        const deltaPx = e.deltaMode === 1 ? e.deltaY * 36 : e.deltaY;
        altWheelAccum += deltaPx;
        const stepPx = 36;
        if (Math.abs(altWheelAccum) < stepPx) {
          e.preventDefault();
          return false;
        }
        const steps = Math.min(3, Math.floor(Math.abs(altWheelAccum) / stepPx));
        const dir = altWheelAccum > 0 ? 1 : -1;
        altWheelAccum -= dir * steps * stepPx;
        if (Math.abs(altWheelAccum) > stepPx * 2) altWheelAccum = 0;

        // Clear any previous screen-pinned selection before scrolling vi (text was already auto-copied),
        // matching Xshell so the highlight never stays fixed while different lines scroll underneath
        if (term.hasSelection()) {
          term.clearSelection();
        }

        const keySeq = dir > 0 ? '\x1b[B' : '\x1b[A';
        api.write(session.id, keySeq.repeat(steps));
        e.preventDefault();
        return false;
      });

      // Auto-copy selected text on mouse release (capture phase, works even if released outside)
      paneEl.addEventListener(
        'mousedown',
        (e) => {
          if (e.button !== 0) return;
          isMouseSelecting = true;
          window.addEventListener(
            'mouseup',
            () => {
              isMouseSelecting = false;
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
        },
        true
      );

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
    dom.btnBatchCmd.classList.toggle('hidden', !hasSessions);
    dom.btnOpenLocation.classList.toggle('hidden', !hasSessions);
    dom.cwdBadge.classList.toggle('hidden', !hasSessions);
    dom.btnOpenDesktop.classList.toggle('hidden', !(active && active.enableVnc));

    if (!hasSessions && state.batch.open) {
      closeBatchBar();
    } else if (state.batch.open) {
      renderBatchTargets();
    }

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
    state.batch.unselectedIds.delete(sessionId);

    if (state.activeSessionId === sessionId) {
      const remaining = Array.from(state.sessions.keys());
      const nextId = remaining.length ? remaining[remaining.length - 1] : null;
      activateSession(nextId);
    } else {
      renderTabs();
      if (state.batch.open) renderBatchTargets();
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

    // Silently probe the live CWD of the interactive shell (works for direct & jump-host sessions)
    dom.sftpStatus.textContent = '正在获取当前终端目录...';
    dom.sftpStatus.classList.remove('hidden');
    let targetPath = session.cwd || '/';
    try {
      const liveCwd = await api.probeCwd(session.id);
      if (liveCwd) {
        session.cwd = liveCwd;
        updateCwdUI(session);
        targetPath = liveCwd;
      }
    } catch {
      // fall back to tracked CWD
    }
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

  dom.btnAddGroup.addEventListener('click', openCreateGroupModal);
  dom.btnAddHost.addEventListener('click', () => openAddHostModal(''));
  dom.btnEmptyAddHost.addEventListener('click', () => openAddHostModal(''));

  dom.groupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = dom.groupModalId.value;
    const name = dom.groupNameInput.value.trim();
    if (!name) return;
    try {
      if (id) {
        await api.renameGroup(id, name);
        showToast(`分组已重命名为「${name}」`, 'success');
      } else {
        await api.createGroup(name);
        showToast(`已创建分组「${name}」`, 'success');
      }
      closeModal('groupModal');
      await loadHosts();
    } catch (err) {
      showToast(err.message || '保存分组失败', 'error');
    }
  });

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

  // Disable remote mouse-tracking modes (like vim's default `set mouse=a`) so mouse drag
  // always performs local Xshell-style text selection + auto-copy instead of entering vim VISUAL mode
  const MOUSE_TRACKING_ENABLE_RE = /\x1b\[\?(?:1000|1002|1003|1005|1006|1015)h/g;

  // Main process event listeners
  api.onSSHData(({ sessionId, data }) => {
    const session = state.sessions.get(sessionId);
    if (session) {
      session.term.write(data.replace(MOUSE_TRACKING_ENABLE_RE, ''));
    }
  });

  api.onSSHStatus(({ sessionId, status, message }) => {
    const session = state.sessions.get(sessionId);
    if (!session) return;
    session.status = status;
    renderTabs();
    if (state.batch.open) renderBatchTargets();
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

  dom.fieldJumpHostId.addEventListener('change', syncCustomJumpVisibility);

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

  // ==================== Batch Command Execution ====================
  function getSelectedBatchSessions() {
    const result = [];
    for (const session of state.sessions.values()) {
      if (session.status === 'connected' && !state.batch.unselectedIds.has(session.id)) {
        result.push(session);
      }
    }
    return result;
  }

  function renderBatchTargets() {
    dom.batchTargetList.innerHTML = '';
    const connected = Array.from(state.sessions.values()).filter((s) => s.status === 'connected');
    const selectedCount = connected.filter((s) => !state.batch.unselectedIds.has(s.id)).length;
    dom.btnBatchSelectAll.textContent = selectedCount === connected.length && connected.length > 0 ? '全不选' : '全选';

    for (const session of state.sessions.values()) {
      const isConn = session.status === 'connected';
      const isChecked = isConn && !state.batch.unselectedIds.has(session.id);

      const pill = document.createElement('label');
      pill.className = `batch-target-pill ${isChecked ? 'checked' : ''} ${!isConn ? 'disabled' : ''}`;
      pill.title = `${session.username}@${session.host}:${session.port}`;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isChecked;
      cb.disabled = !isConn;
      cb.addEventListener('change', () => {
        if (cb.checked) {
          state.batch.unselectedIds.delete(session.id);
        } else {
          state.batch.unselectedIds.add(session.id);
        }
        renderBatchTargets();
      });

      const span = document.createElement('span');
      span.textContent = session.name;

      pill.appendChild(cb);
      pill.appendChild(span);
      dom.batchTargetList.appendChild(pill);
    }
  }

  function openBatchBar() {
    state.batch.open = true;
    dom.batchBar.classList.remove('hidden');
    dom.btnBatchCmd.classList.add('active-batch');
    renderBatchTargets();
    requestAnimationFrame(() => {
      fitActiveTerminal();
      dom.batchCmdInput.focus();
    });
  }

  function closeBatchBar() {
    state.batch.open = false;
    state.batch.liveSync = false;
    dom.chkBatchLiveSync.checked = false;
    dom.batchBar.classList.remove('live-sync-on');
    dom.batchBar.classList.add('hidden');
    dom.btnBatchCmd.classList.remove('active-batch');
    requestAnimationFrame(() => fitActiveTerminal());
  }

  function sendBatchCommand() {
    const raw = dom.batchCmdInput.value;
    const trimmed = raw.trim();
    if (!trimmed) return;

    const targets = getSelectedBatchSessions();
    if (targets.length === 0) {
      showToast('请至少勾选一个已连接的会话', 'error');
      return;
    }

    // Normalize line endings and ensure trailing newline to execute
    const payload = raw.replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
    for (const target of targets) {
      api.write(target.id, payload);
    }

    // Save to history
    if (state.batch.history[state.batch.history.length - 1] !== trimmed) {
      state.batch.history.push(trimmed);
      if (state.batch.history.length > 50) state.batch.history.shift();
    }
    state.batch.historyIndex = state.batch.history.length;
    dom.batchCmdInput.value = '';
    showToast(`已发送命令到 ${targets.length} 个会话执行`, 'success');
  }

  dom.btnBatchCmd.addEventListener('click', () => {
    if (state.batch.open) {
      closeBatchBar();
    } else {
      openBatchBar();
    }
  });

  dom.btnCloseBatch.addEventListener('click', closeBatchBar);

  dom.btnBatchSelectAll.addEventListener('click', () => {
    const connected = Array.from(state.sessions.values()).filter((s) => s.status === 'connected');
    const allSelected = connected.every((s) => !state.batch.unselectedIds.has(s.id));
    if (allSelected) {
      for (const s of connected) state.batch.unselectedIds.add(s.id);
    } else {
      state.batch.unselectedIds.clear();
    }
    renderBatchTargets();
  });

  dom.chkBatchLiveSync.addEventListener('change', () => {
    state.batch.liveSync = dom.chkBatchLiveSync.checked;
    dom.batchBar.classList.toggle('live-sync-on', state.batch.liveSync);
    if (state.batch.liveSync) {
      const count = getSelectedBatchSessions().length;
      showToast(`已开启实时同步按键（目标 ${count} 个会话）`);
      const active = state.sessions.get(state.activeSessionId);
      if (active) active.term.focus();
    } else {
      showToast('已关闭实时同步按键');
    }
  });

  dom.btnBatchSend.addEventListener('click', sendBatchCommand);

  dom.btnBatchCtrlC.addEventListener('click', () => {
    const targets = getSelectedBatchSessions();
    if (!targets.length) {
      showToast('请至少勾选一个已连接的会话', 'error');
      return;
    }
    for (const t of targets) {
      api.write(t.id, '\x03');
    }
    showToast(`已向 ${targets.length} 个会话发送 Ctrl+C`);
  });

  dom.batchCmdInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendBatchCommand();
      return;
    }
    if (e.key === 'ArrowUp' && !dom.batchCmdInput.value.includes('\n')) {
      if (state.batch.history.length > 0 && state.batch.historyIndex > 0) {
        e.preventDefault();
        state.batch.historyIndex -= 1;
        dom.batchCmdInput.value = state.batch.history[state.batch.historyIndex];
      }
    } else if (e.key === 'ArrowDown' && !dom.batchCmdInput.value.includes('\n')) {
      if (state.batch.historyIndex < state.batch.history.length - 1) {
        e.preventDefault();
        state.batch.historyIndex += 1;
        dom.batchCmdInput.value = state.batch.history[state.batch.historyIndex];
      } else if (state.batch.historyIndex === state.batch.history.length - 1) {
        e.preventDefault();
        state.batch.historyIndex = state.batch.history.length;
        dom.batchCmdInput.value = '';
      }
    }
  });

  // Boot
  api.isWindowMaximized().then(updateMaximizeButtons);
  api.isWindowFullscreen().then(applyFullscreenUI);
  loadHosts();
})();

# SimpleSSH

一款轻量、简洁的跨平台桌面 SSH 客户端（主要面向 **Windows 10 绿色便携使用**，同时支持 **macOS**），基于 **Electron + xterm.js + ssh2 + noVNC** 构建。聚焦高频运维场景，开箱即用，无商业授权限制。

---

## 核心功能

1. **主机保存、文件夹分组与跳板机中转**
   - 支持保存连接地址（IP/域名）、端口、用户名与密码，首次保存后后续点击左侧列表即可一键直连。
   - **文件夹分组（参考 Xshell）**：支持新建、重命名、折叠/展开、删除分组（删除分组时主机自动移回未分组，不会丢失），并支持直接**拖拽主机到分组**或在分组内新建主机。
   - **跳板机 / 中转连接（ProxyJump）**：新建或编辑主机时可直接选择已保存的某台中转主机（如 `10.1.11.1`），一次配置后点击即可自动中转直连目标内网主机（如 `10.1.11.2`），支持多级跳板，且 SFTP 文件上传与远程桌面均自动走中转隧道。
   - 密码采用系统级安全存储加密（Electron `safeStorage`：Windows 下使用 DPAPI，macOS 下使用 Keychain）。
   - 支持随时修改已保存机器的**显示名称**（`✎`）、**编辑配置**（`⚙`）、**删除**（`✕`）以及关键词搜索。
   - **绿色便携数据**：Windows 10 绿色版运行后，主机与分组配置自动保存在程序同级目录（`SimpleSSH-data/` 或 `data/`），方便随 U 盘或文件夹整体迁移。

2. **高效 SSH 终端体验与批量执行**
   - 基于 `xterm.js` + **WebGL GPU 加速渲染**，支持多标签会话、256 色、vim/htop 等交互程序与窗口自适应缩放。
   - **选中自动复制**：鼠标左键划选、双击选词或三击选行后自动复制到系统剪贴板（对齐 Xshell 行为，在 `vi`/`vim` 中同样保持本地划选复制不被远程鼠标模式劫持）。
   - **右键直接粘贴**：右键点击终端直接粘贴剪贴板内容（自动处理 Windows 换行符及括号粘贴模式）。
   - **多会话批量执行命令（⚡ 批量命令）**：参考 Xshell 撰写栏，支持勾选当前已打开的多个会话同时发送单行/多行脚本执行、一键发送 `Ctrl+C`，以及可选「实时同步终端按键」广播模式。

3. **远程当前位置浏览与文件上传（SFTP）**
   - 点击顶部 **「打开当前位置 / 上传」** 按钮，自动定位并打开终端当前远程目录。
   - 支持点击文件夹逐层切换、路径栏直接输入跳转、面包屑导航、返回上级、新建远程文件夹及 **「定位终端目录」** 同步。
   - 支持点击按钮多选上传或**直接拖拽本地文件**到面板上传（带实时进度条），并支持远程文件下载到本地。

4. **内置远程桌面控制（适配内网 UOS 20）**
   - 支持在主机配置中勾选 **「标记为支持远程桌面（VNC / UOS 20 桌面控制）」**；未标记的主机界面保持精简，不显示多余按钮。
   - 已标记的主机在左侧带有 `桌面` 标识，连接后顶部出现 **「🖥 远程桌面」** 按钮。
   - 全程通过已有 **SSH 连接建立加密隧道** 转发远程 `127.0.0.1:5900`，内置 **noVNC** 直接在客户端内控制远程桌面，支持自适应缩放、发送 `Ctrl+Alt+Del`、重连与剪贴板同步，远程主机无需对外开放 VNC 防火墙端口。
   - 仓库内附带适用于 **UOS 20（海光 / x86_64）内网环境** 的 `x11vnc` 全离线安装包与开机自启脚本。

5. **窗口最大化与沉浸全屏**
   - 支持一键 **「最大化 / 恢复默认窗口大小」**（默认 `1220×780` 居中）。
   - 支持 **「⤢ 全屏」** 沉浸模式：自动隐藏左侧主机栏与顶部栏，仅在右上角保留半透明 **「❐ 恢复默认 (ESC)」** 悬浮按钮，点击或按 `ESC` 键即可退出全屏。

---

## 目录结构

```text
.
├── package.json                     # 项目依赖与 Windows/macOS 打包配置
├── src/
│   ├── main/
│   │   ├── main.js                  # Electron 主进程、窗口控制与 IPC 注册
│   │   ├── hostStore.js             # 主机配置管理与本地加密存储（支持绿色模式）
│   │   └── sshManager.js            # 多会话 SSH/SFTP 管理与 VNC-over-SSH WebSocket 桥接
│   ├── preload/
│   │   └── preload.js               # contextBridge 安全 API 暴露与原生剪贴板封装
│   └── renderer/
│       ├── index.html               # 桌面主界面、SFTP 面板与内置 noVNC 视图
│       ├── styles.css               # 暗色主题与沉浸全屏样式
│       └── renderer.js              # 前端交互、终端实例与远程桌面控制逻辑
└── uos20-x11vnc-offline-amd64/      # UOS 20 (海光/x86_64) x11vnc 离线安装包及自启脚本
    ├── debs/                        # 12 个 Debian 10 (amd64) 完整离线 .deb 依赖包
    ├── install.sh                   # 一键离线安装 + systemd 开机自启配置
    ├── start-x11vnc.sh              # 后台启动脚本（仅监听 127.0.0.1:5900）
    ├── uninstall.sh                 # 停用并卸载开机自启服务
    └── 使用说明.txt
```

---

## 本地运行与开发

环境要求：Node.js 18+

```bash
# 安装依赖（国内网络建议配置 Electron 镜像加速）
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install

# 启动本地预览
npm start
```

---

## 打包发布

打包产物均输出到 `dist/` 目录：

### 1. 打包 Windows 10 绿色便携版（单文件 `.exe` + 免安装目录）
```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm run build:win
```
输出产物：
- `dist/SimpleSSH-1.0.0-win10-portable.exe` — 单文件绿色版，复制到 Win10 直接双击运行。
- `dist/win-unpacked/SimpleSSH.exe` — 免安装解压目录版，双击秒开。

### 2. 打包 macOS 安装包（Apple Silicon / arm64）
```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm run build:mac
```
输出产物：
- `dist/SimpleSSH-1.0.0-mac-arm64.dmg` — macOS 安装镜像。

---

## 内网 UOS 20（海光 / x86_64）远程桌面离线部署

1. 将仓库中的 `uos20-x11vnc-offline-amd64` 文件夹拷贝或通过 SimpleSSH 上传到目标 UOS 20 机器。
2. 在 UOS 20 终端执行一键离线安装与开机自启：
   ```bash
   cd uos20-x11vnc-offline-amd64
   sudo bash install.sh
   ```
3. 验证服务监听：
   ```bash
   ss -tlnp | grep 5900
   ```
   看到 `127.0.0.1:5900` 即部署成功。随后在 SimpleSSH 中勾选该主机的 **「标记为支持远程桌面」** 即可通过 SSH 加密隧道直接控制 UOS 20 桌面。

---

## 开源与许可说明

- 本项目业务代码为原创实现，所有运行时第三方依赖均采用宽松开源协议（`Electron` / `@xterm/xterm` / `ssh2` / `ws` 为 **MIT**，`@novnc/novnc` 为 **MPL-2.0**），可免费用于个人、企业内部及商业场景，无商业 SSH 客户端授权风险。

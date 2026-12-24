#!/usr/bin/env bash
# UOS 20 (海光 / x86_64) x11vnc 离线一键安装与开机自启脚本
set -e

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 sudo 运行本脚本：sudo bash install.sh"
  exit 1
fi

ARCH=$(uname -m)
if [ "$ARCH" != "x86_64" ]; then
  echo "警告：当前系统架构为 ${ARCH}，本离线包适用于 x86_64 (amd64 / 海光)。"
  read -r -p "仍要继续安装吗？(y/N) " ans
  case "$ans" in
    y|Y) ;;
    *) exit 1 ;;
  esac
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DEB_DIR="${SCRIPT_DIR}/debs"

if [ ! -d "$DEB_DIR" ] || [ -z "$(ls -A "$DEB_DIR"/*.deb 2>/dev/null)" ]; then
  echo "错误：未找到离线安装包目录 ${DEB_DIR}/*.deb"
  exit 1
fi

echo "=== [1/4] 离线安装 x11vnc 及依赖包 ==="
dpkg -i --force-confold "${DEB_DIR}"/*.deb || {
  echo "提示：若出现个别依赖顺序问题，正在重新配置..."
  dpkg --configure -a
}

if ! command -v x11vnc >/dev/null 2>&1; then
  echo "错误：x11vnc 安装失败，请检查上方报错信息。"
  exit 1
fi
echo "x11vnc 安装成功：$(x11vnc -version 2>&1 | head -n 1)"

echo "=== [2/4] 部署后台启动脚本 ==="
install -m 0755 "${SCRIPT_DIR}/start-x11vnc.sh" /usr/local/bin/start-x11vnc.sh

echo "=== [3/4] 配置 systemd 开机自启服务 ==="
cat > /etc/systemd/system/x11vnc-local.service <<'EOF'
[Unit]
Description=x11vnc Local Remote Desktop (SSH Tunnel Only)
After=display-manager.service lightdm.service graphical.target network.target

[Service]
Type=simple
ExecStart=/usr/local/bin/start-x11vnc.sh
Restart=always
RestartSec=3

[Install]
WantedBy=graphical.target
EOF

systemctl daemon-reload
systemctl enable x11vnc-local.service
systemctl restart x11vnc-local.service

echo "=== [4/4] 检查服务状态 ==="
sleep 2
if systemctl is-active --quiet x11vnc-local.service; then
  echo "服务状态：运行中 (active)"
else
  echo "警告：服务暂未就绪，请执行 systemctl status x11vnc-local.service 查看日志。"
fi

if ss -tlnp 2>/dev/null | grep -q '127.0.0.1:5900'; then
  echo "端口监听正常：127.0.0.1:5900"
else
  echo "提示：如当前尚未进入图形桌面，登录桌面后服务会自动监听 127.0.0.1:5900。"
fi

echo ""
echo "安装完成！现在可以在 SimpleSSH 中勾选该主机的「启用远程桌面」进行控制。"
echo "常用命令："
echo "  查看状态：sudo systemctl status x11vnc-local.service"
echo "  查看日志：tail -n 30 /var/log/x11vnc-local.log"
echo "  重启服务：sudo systemctl restart x11vnc-local.service"

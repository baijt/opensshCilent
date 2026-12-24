#!/usr/bin/env bash
# 停止并卸载 x11vnc 开机自启服务
set -e

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 sudo 运行：sudo bash uninstall.sh"
  exit 1
fi

systemctl stop x11vnc-local.service 2>/dev/null || true
systemctl disable x11vnc-local.service 2>/dev/null || true
rm -f /etc/systemd/system/x11vnc-local.service
rm -f /usr/local/bin/start-x11vnc.sh
systemctl daemon-reload

echo "已停止并移除 x11vnc-local 开机自启服务。"
echo "如需连同 x11vnc 软件包一起卸载，可执行：sudo dpkg -r x11vnc"

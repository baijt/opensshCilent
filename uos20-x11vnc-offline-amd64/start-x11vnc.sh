#!/usr/bin/env bash
# UOS 20 (海光/x86_64) x11vnc 后台启动脚本（仅监听本机 127.0.0.1:5900，供 SSH 隧道转发）
set -e

PORT="${VNC_PORT:-5900}"
DISPLAY_NUM="${VNC_DISPLAY:-:0}"

# 自动查找当前 Xorg 的 -auth 认证文件路径（兼容 UOS 20 LightDM / DDE）
detect_xauth() {
  local xorg_auth
  xorg_auth=$(ps aux | grep -E '[X]org' | sed -n 's/.*-auth \([^ ]*\).*/\1/p' | head -n 1)
  if [ -n "$xorg_auth" ] && [ -r "$xorg_auth" ]; then
    echo "$xorg_auth"
    return 0
  fi

  for candidate in \
    /var/run/lightdm/root/:0 \
    /var/run/lightdm/root/:1 \
    /run/lightdm/root/:0 \
    /home/*/.Xauthority \
    /root/.Xauthority; do
    if [ -r "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done

  echo "guess"
}

# 等待图形界面 Xorg 就绪（开机自启时可能需要等几秒）
for _ in $(seq 1 30); do
  if pgrep -x Xorg >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

XAUTH_PATH=$(detect_xauth)
echo "[x11vnc] 使用 DISPLAY=${DISPLAY_NUM}, AUTH=${XAUTH_PATH}, PORT=127.0.0.1:${PORT}"

# -localhost 仅监听 127.0.0.1，避免局域网裸奔；由 SimpleSSH 的 SSH 隧道加密访问
exec /usr/bin/x11vnc \
  -display "${DISPLAY_NUM}" \
  -auth "${XAUTH_PATH}" \
  -localhost \
  -rfbport "${PORT}" \
  -forever \
  -shared \
  -nopw \
  -noxdamage \
  -repeat \
  -o /var/log/x11vnc-local.log

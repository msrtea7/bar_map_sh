#!/usr/bin/env bash
# 启动本地地图服务（maps.black / PMTiles 需要 HTTP Range 支持）
#
# 用法（项目根目录）：
#   ./server.sh          # 默认 8000
#   ./server.sh 8080     # 指定端口
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "未找到 node，请先安装 Node.js（>= 18）：https://nodejs.org" >&2
  exit 1
fi

exec node server.mjs "$@"

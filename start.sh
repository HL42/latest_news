#!/bin/bash
# Tech Distiller — 一键启动所有服务
# 用法: bash start.sh

set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "==========================================="
echo "  Tech Distiller — 科技萃取器 启动脚本"
echo "==========================================="

# 优先使用虚拟环境
PYTHON="python3"
if [ -f "$SCRIPT_DIR/venv/bin/python" ]; then
  PYTHON="$SCRIPT_DIR/venv/bin/python"
  echo "使用虚拟环境: $PYTHON"
fi

# 检查 Python 依赖
if ! "$PYTHON" -c "import flask, edge_tts" 2>/dev/null; then
  echo ""
  echo "[!] Python 依赖未安装，正在安装..."
  "$PYTHON" -m pip install -r requirements.txt -q
fi

# 检查前端依赖
if [ ! -d "$SCRIPT_DIR/frontend/node_modules" ]; then
  echo ""
  echo "[!] 前端依赖未安装，正在安装..."
  (cd "$SCRIPT_DIR/frontend" && npm install --silent)
fi

# 检查数据库
if [ ! -f "$SCRIPT_DIR/tech_distiller.db" ]; then
  echo ""
  echo "[!] 数据库不存在，请先运行: $PYTHON main.py"
fi

# 清理旧进程
echo ""
echo "[1] 清理残留进程..."
kill $(lsof -ti :8765) 2>/dev/null || true
kill $(lsof -ti :3000) 2>/dev/null || true
sleep 1

# TTS 语音服务
echo "[2] 启动 Edge TTS 语音服务 (:8765)..."
"$PYTHON" tts_server.py &
TTS_PID=$!

# 等待 TTS 就绪
for i in 1 2 3 4 5; do
  if curl -sf http://127.0.0.1:8765/health >/dev/null 2>&1; then
    echo "    TTS 服务已就绪"
    break
  fi
  sleep 1
done

# 前端 Next.js
echo "[3] 启动前端页面 (:3000)..."
cd "$SCRIPT_DIR/frontend"
npm run dev &
NEXT_PID=$!

sleep 3
echo ""
echo "==========================================="
echo "  所有服务已启动"
echo "  前端:     http://localhost:3000"
echo "  TTS API:  http://localhost:8765"
echo "==========================================="
echo ""
echo "  首次使用请先运行:  $PYTHON main.py"
echo "  按 Ctrl+C 停止所有服务"
echo "==========================================="

cleanup() {
  echo ""
  echo "正在停止服务..."
  kill $TTS_PID $NEXT_PID 2>/dev/null || true
  kill $(lsof -ti :8765) 2>/dev/null || true
  kill $(lsof -ti :3000) 2>/dev/null || true
  exit 0
}

trap cleanup INT TERM
wait

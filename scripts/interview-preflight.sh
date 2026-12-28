#!/usr/bin/env bash
# MagnusCI Interview Preflight & Anti-Fumble Launcher
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"

FIX_PORTS=false
START_STACK=false

for arg in "$@"; do
  case "$arg" in
    --fix-ports) FIX_PORTS=true ;;
    --start) START_STACK=true ;;
    --help|-h)
      echo "Usage: bash scripts/interview-preflight.sh [--fix-ports] [--start]"
      echo "  --fix-ports   Terminate stale listeners on ports 5001 and 5173"
      echo "  --start       Launch API, worker, and Vite after preflight passes"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help)" >&2
      exit 1
      ;;
  esac
done

pass() { printf '  [OK]   %s\n' "$1"; }
warn() { printf '  [WARN] %s\n' "$1"; }
fail() { printf '  [FAIL] %s\n' "$1" >&2; exit 1; }

echo "MagnusCI Interview Preflight Check"
echo "=================================="

# 1. Node.js
command -v node >/dev/null 2>&1 || fail "Node.js is not installed."
pass "Node.js $(node -v)"

# 2. Environment file
if [[ ! -f "${BACKEND_DIR}/.env" ]]; then
  cp "${BACKEND_DIR}/.env.example" "${BACKEND_DIR}/.env"
  pass "Created backend/.env from backend/.env.example"
else
  pass "backend/.env present"
fi

# Load port overrides if present in backend/.env
PORT_VAL=$(grep -E '^PORT=' "${BACKEND_DIR}/.env" | tail -n1 | cut -d= -f2- || true)
REDIS_PORT_VAL=$(grep -E '^REDIS_PORT=' "${BACKEND_DIR}/.env" | tail -n1 | cut -d= -f2- || true)
PG_PORT_VAL=$(grep -E '^POSTGRES_PORT=' "${BACKEND_DIR}/.env" | tail -n1 | cut -d= -f2- || true)
API_PORT="${PORT_VAL:-5001}"
REDIS_PORT="${REDIS_PORT_VAL:-6379}"
PG_PORT="${PG_PORT_VAL:-5432}"

# 3. Dependencies
[[ -d "${BACKEND_DIR}/node_modules" ]] || fail "Missing backend/node_modules. Run: npm --prefix backend ci"
[[ -d "${FRONTEND_DIR}/node_modules" ]] || fail "Missing frontend/node_modules. Run: npm --prefix frontend ci"
pass "Backend and frontend node_modules present"

# 4. Ports
for task_port in "${API_PORT}" 5173; do
  pids="$(lsof -nP -iTCP:"${task_port}" -sTCP:LISTEN -t 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    if [[ "$FIX_PORTS" == "true" ]]; then
      echo "$pids" | xargs kill -TERM 2>/dev/null || true
      sleep 1
      rem="$(lsof -nP -iTCP:"${task_port}" -sTCP:LISTEN -t 2>/dev/null || true)"
      if [[ -n "$rem" ]]; then
        echo "$rem" | xargs kill -KILL 2>/dev/null || true
        sleep 0.5
      fi
      pass "Cleared stale listener(s) on port ${task_port}"
    else
      fail "Port ${task_port} is in use (PID(s): ${pids//$'\n'/, }). Re-run with --fix-ports or npm run demo."
    fi
  else
    pass "Port ${task_port} is free"
  fi
done

# 5. Redis
if command -v redis-cli >/dev/null 2>&1; then
  redis-cli -h 127.0.0.1 -p "${REDIS_PORT}" ping >/dev/null 2>&1 || fail "Redis not responding on 127.0.0.1:${REDIS_PORT}"
  pass "Redis reachable on 127.0.0.1:${REDIS_PORT}"
else
  warn "redis-cli not found; skipping direct Redis ping"
fi

# 6. PostgreSQL + sample data/pipeline seeder
if command -v pg_isready >/dev/null 2>&1; then
  pg_isready -h 127.0.0.1 -p "${PG_PORT}" >/dev/null 2>&1 || fail "PostgreSQL not accepting connections on 127.0.0.1:${PG_PORT}"
  pass "PostgreSQL accepting connections on 127.0.0.1:${PG_PORT}"
fi

node "${BACKEND_DIR}/scripts/local.js" init >/dev/null
[[ -f "${ROOT_DIR}/demo/magnus-ci.json" ]] || fail "Missing demo/magnus-ci.json pipeline fixture"
pass "PostgreSQL schema verified & demo user/repo (magnus-ci-demo) seeded"

# 7. Docker (unless ENABLE_DOCKER=false in env or backend/.env)
ENV_DOCKER_VAL=$(grep -E '^ENABLE_DOCKER=' "${BACKEND_DIR}/.env" 2>/dev/null | tail -n1 | cut -d= -f2- || true)
EFFECTIVE_ENABLE_DOCKER="${ENABLE_DOCKER:-${ENV_DOCKER_VAL:-true}}"
if [[ "${EFFECTIVE_ENABLE_DOCKER}" != "false" ]]; then
  command -v docker >/dev/null 2>&1 || fail "Docker CLI not found (or set ENABLE_DOCKER=false)."
  docker info >/dev/null 2>&1 || fail "Docker daemon is not running (start Docker Desktop or set ENABLE_DOCKER=false)."
  pass "Docker daemon responsive"
  if docker image inspect alpine:latest >/dev/null 2>&1; then
    pass "Docker image alpine:latest cached locally"
  else
    warn "alpine:latest not cached locally; pulling now..."
    docker pull alpine:latest >/dev/null
    pass "Pulled alpine:latest"
  fi
else
  pass "Docker skipped (ENABLE_DOCKER=false)"
fi

echo "=================================="
echo "Preflight passed. Ready for demo."

if [[ "$START_STACK" == "true" ]]; then
  exec bash "${ROOT_DIR}/scripts/dev.sh"
fi

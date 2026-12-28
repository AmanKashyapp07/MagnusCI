#!/usr/bin/env bash
# MagnusCI localhost interview launcher.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"

case "${1:-}" in
  test|--test)
    exec node --test "${BACKEND_DIR}"/test/*.test.js
    ;;
  demo|--demo)
    shift
    exec node "${BACKEND_DIR}/scripts/local.js" demo "$@"
    ;;
  trigger|--trigger)
    exec node "${BACKEND_DIR}/scripts/local.js" trigger
    ;;
  help|--help|-h)
    echo 'MagnusCI localhost interview demo'
    echo './scripts/dev.sh                 Start API, worker and Vite on loopback'
    echo './scripts/dev.sh demo [--fail]   Queue the local four-stage pipeline'
    echo './scripts/dev.sh trigger         Send a signed webhook to the local API'
    echo './scripts/dev.sh test            Run service-free regression checks'
    exit 0
    ;;
  '') ;;
  *) echo "Unknown command: $1 (use --help)" >&2; exit 1 ;;
esac

# Use installed services and configured local credentials. No remote endpoints,
# queue drains, build-history resets, port-owner kills or browser auto-launches.
if [[ ! -f "${BACKEND_DIR}/.env" ]]; then
  cp "${BACKEND_DIR}/.env.example" "${BACKEND_DIR}/.env"
  echo 'Created backend/.env from the local template; check PostgreSQL credentials.'
fi

API_PORT=$(grep -E '^PORT=' "${BACKEND_DIR}/.env" 2>/dev/null | tail -n1 | cut -d= -f2- || true)
API_PORT="${API_PORT:-5001}"
for task_port in "${API_PORT}" 5173; do
  if lsof -nP -iTCP:"${task_port}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port ${task_port} is in use. Stop that process before starting this demo." >&2
    exit 1
  fi
done

node "${BACKEND_DIR}/scripts/local.js" init
npm --prefix "${FRONTEND_DIR}" run build

PIDS=()
cleanup() {
  trap - EXIT INT TERM
  echo 'Stopping MagnusCI processes started by this launcher...'
  for task_pid in "${PIDS[@]}"; do
    kill "${task_pid}" 2>/dev/null || true
  done
  for task_pid in "${PIDS[@]}"; do
    wait "${task_pid}" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

node "${BACKEND_DIR}/src/index.js" &
PIDS+=("$!")
node "${BACKEND_DIR}/src/worker.js" &
PIDS+=("$!")
(cd "${FRONTEND_DIR}" && exec node node_modules/vite/bin/vite.js --host 127.0.0.1) &
PIDS+=("$!")

echo 'Dashboard: http://localhost:5001/ci/'
echo 'Development dashboard: http://localhost:5173/ci/'
echo 'Use Interviewer Demo Access, then Run on magnus-ci-demo.'
echo 'Or run npm run demo / npm run demo:fail / npm run trigger in another terminal.'
echo 'Press Ctrl+C to stop the demo.'

# Exit if one of the local services dies; the trap stops its siblings.
while true; do
  for task_pid in "${PIDS[@]}"; do
    if ! kill -0 "${task_pid}" 2>/dev/null; then
      echo "A MagnusCI process exited (${task_pid}); stopping the remaining services." >&2
      exit 1
    fi
  done
  sleep 1
done

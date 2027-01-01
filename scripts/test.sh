#!/usr/bin/env bash
# MagnusCI Test Pyramid Runner
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUITE="${1:-all}"
COVERAGE_FLAG=""
if [[ "${2:-}" == "--coverage" || "${COVERAGE:-false}" == "true" ]]; then
  COVERAGE_FLAG="--experimental-test-coverage"
fi

PLAYWRIGHT_PY="${PLAYWRIGHT_PYTHON:-python3}"
if ! command -v "$PLAYWRIGHT_PY" >/dev/null 2>&1; then
  PLAYWRIGHT_PY="python3"
fi

run_unit() {
  echo "=== [UNIT] Backend Unit & Regression Tests ==="
  node --test ${COVERAGE_FLAG} "${ROOT_DIR}/backend/test"/*.test.js "${ROOT_DIR}/testing/unit"/*.test.js
}

run_frontend() {
  echo "=== [FRONTEND] Lint, Build & ESM Unit Tests ==="
  npm --prefix "${ROOT_DIR}/frontend" run lint
  npm --prefix "${ROOT_DIR}/frontend" run build
  node --test ${COVERAGE_FLAG} "${ROOT_DIR}/testing/frontend"/*.test.mjs
}

run_integration() {
  echo "=== [INTEGRATION] Live PostgreSQL + Redis + BullMQ + HTTP (REQUIRE_INFRA=${REQUIRE_INFRA:-true}) ==="
  REQUIRE_INFRA="${REQUIRE_INFRA:-true}" node --test "${ROOT_DIR}/testing/integration"/*.test.js
}

run_stress() {
  echo "=== [STRESS] Bounded Concurrency & Scale Tests ==="
  node --test "${ROOT_DIR}/testing/stress"/*.test.js
}

run_e2e() {
  local e2e_suite="${1:-all}"
  echo "=== [E2E] Playwright (${e2e_suite}) against ${E2E_BASE_URL:-http://127.0.0.1:5001} ==="
  E2E_SUITE="${e2e_suite}" "${PLAYWRIGHT_PY}" "${ROOT_DIR}/testing/e2e/test_e2e_suite.py"
}

gateway_pid=""
worker_pid=""

run_full() {
  local test_port="${E2E_PORT:-5098}"
  export E2E_BASE_URL="http://127.0.0.1:${test_port}"
  COVERAGE_FLAG="--experimental-test-coverage"
  REQUIRE_INFRA="true"

  gateway_pid=""
  worker_pid=""
  cleanup_gateway() {
    trap - EXIT INT TERM
    if [[ -n "${worker_pid:-}" ]]; then
      kill "$worker_pid" 2>/dev/null || true
      wait "$worker_pid" 2>/dev/null || true
    fi
    if [[ -n "${gateway_pid:-}" ]]; then
      kill "$gateway_pid" 2>/dev/null || true
      wait "$gateway_pid" 2>/dev/null || true
    fi
  }
  trap cleanup_gateway EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  run_unit
  run_frontend
  run_integration
  run_stress

  PORT="${test_port}" node "${ROOT_DIR}/backend/src/index.js" >/tmp/magnus-e2e-gateway.log 2>&1 &
  gateway_pid="$!"
  node "${ROOT_DIR}/backend/src/worker.js" >/tmp/magnus-e2e-worker.log 2>&1 &
  worker_pid="$!"
  for _ in $(seq 1 30); do
    if curl -fsS "${E2E_BASE_URL}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.3
  done
  curl -fsS "${E2E_BASE_URL}/api/health" >/dev/null

  run_e2e "all"
  echo "=== ALL AUTOMATED SUITES (UNIT + FRONTEND + INTEG + STRESS + E2E) PASSED ==="
}

case "$SUITE" in
  unit) run_unit ;;
  frontend) run_frontend ;;
  integration) run_integration ;;
  stress) run_stress ;;
  e2e) run_e2e "all" ;;
  e2e:smoke) run_e2e "smoke" ;;
  e2e:functional) run_e2e "functional" ;;
  e2e:perf) run_e2e "perf" ;;
  full) run_full ;;
  all)
    run_unit
    run_frontend
    run_integration
    run_stress
    ;;
  *)
    echo "Usage: bash scripts/test.sh [unit|frontend|integration|stress|e2e|e2e:smoke|e2e:functional|e2e:perf|all|full] [--coverage]" >&2
    exit 1
    ;;
esac

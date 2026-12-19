#!/usr/bin/env bash
# MagnusCI 100% Automated End-to-End Test Runner (Unit + Frontend + Integration + Stress + Playwright E2E)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEST_PORT="${E2E_PORT:-5098}"
export E2E_BASE_URL="http://127.0.0.1:${TEST_PORT}"

GATEWAY_PID=""
cleanup() {
  trap - EXIT INT TERM
  if [[ -n "$GATEWAY_PID" ]]; then
    kill "$GATEWAY_PID" 2>/dev/null || true
    wait "$GATEWAY_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 1. Unit (with coverage), Frontend, Integration (REQUIRE_INFRA=true), Stress
COVERAGE=true REQUIRE_INFRA=true bash "${ROOT_DIR}/scripts/test.sh" all

# 2. Boot isolated API Gateway on TEST_PORT for Playwright E2E
PORT="${TEST_PORT}" node "${ROOT_DIR}/backend/src/index.js" >/tmp/magnus-e2e-gateway.log 2>&1 &
GATEWAY_PID="$!"

for _ in $(seq 1 30); do
  if curl -fsS "${E2E_BASE_URL}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.3
done

curl -fsS "${E2E_BASE_URL}/api/health" >/dev/null

# 3. Run Playwright smoke, functional (with auto-cleanup), and perf
bash "${ROOT_DIR}/scripts/test.sh" e2e

echo "=================================================================="
echo "  ALL AUTOMATED SUITES (UNIT + FRONTEND + INTEG + STRESS + E2E) PASSED"
echo "=================================================================="

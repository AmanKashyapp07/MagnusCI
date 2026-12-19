#!/usr/bin/env bash
set -euo pipefail

export PATH=/usr/local/bin:/opt/homebrew/bin:$PATH
BENCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${BENCH_DIR}/.." && pwd)"
export NODE_PATH="${ROOT_DIR}/backend/node_modules"

if [[ -f "${ROOT_DIR}/backend/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/backend/.env"
  set +a
fi

REDIS_PORT_VAL="${REDIS_PORT:-6379}"
PG_DB_VAL="${POSTGRES_DB:-ci_cd_engine}"
PG_USER_VAL="${POSTGRES_USER:-postgres}"

echo "=================================================================="
echo "  MAGNUSCI COMPREHENSIVE PERFORMANCE AUDIT & BENCHMARK HARNESS"
echo "=================================================================="
echo "Host: $(uname -s) $(uname -m)"
echo "Node: $(node -v)"
echo "DEMO_LIGHT: ${DEMO_LIGHT:-true} (ENABLE_DOCKER: ${ENABLE_DOCKER:-true})"
echo "Redis (${REDIS_PORT_VAL}): $(redis-cli -h 127.0.0.1 -p "${REDIS_PORT_VAL}" ping 2>/dev/null || echo 'Not reachable')"
echo "Postgres (${PG_DB_VAL}): $(psql -h 127.0.0.1 -U "${PG_USER_VAL}" -d "${PG_DB_VAL}" -c 'SELECT 1;' >/dev/null 2>&1 && echo 'Connected' || echo 'Not reachable')"
echo "Docker: $(docker info --format '{{.ServerVersion}}' 2>/dev/null || echo 'Not reachable')"
echo "Benchmark Directory: ${BENCH_DIR}"
echo "Results Directory: ${BENCH_DIR}/results"
echo "=================================================================="

rm -rf "${BENCH_DIR}/results"
mkdir -p "${BENCH_DIR}/results"

run_bench() {
  local script="$1"
  local title="$2"
  echo ""
  echo ">>> [BENCHMARK] Starting: ${title} (${script}) <<<"
  node "${BENCH_DIR}/${script}"
  echo ">>> [BENCHMARK] Finished: ${title} <<<"
}

run_bench "01_queue_benchmark.js" "BullMQ Build Queue Latency & Throughput"
run_bench "02_dag_scheduler_benchmark.js" "DAG Pipeline Scheduler Overhead & Topologies"
run_bench "03_parallel_execution_bench.js" "Parallel vs Sequential Pipeline Speedup"
run_bench "04_docker_execution_bench.js" "Docker Stage Container Sandbox Overhead"
run_bench "05_webhook_signature_bench.js" "HMAC-SHA256 Webhook Verification & Fail-Closed Security"
run_bench "06_logging_realtime_bench.js" "Real-Time Redis Pub/Sub & Socket.IO Log Streaming"
run_bench "07_database_bench.js" "PostgreSQL Build Persistence & Pool Saturation"

# Build consolidated summary envelope
node -e "
const fs = require('fs');
const path = require('path');
const { getSystemProvenance } = require('${BENCH_DIR}/utils');
const resultsDir = '${BENCH_DIR}/results';
const files = fs.readdirSync(resultsDir).filter(f => f.endsWith('.json') && f !== 'summary.json').sort();
const benchmarks = {};
for (const file of files) {
  const data = JSON.parse(fs.readFileSync(path.join(resultsDir, file), 'utf8'));
  benchmarks[data.benchmark || file.replace(/\.json$/, '')] = data.results || data;
}
fs.writeFileSync(path.join(resultsDir, 'summary.json'), JSON.stringify({
  schemaVersion: '2.0',
  generatedAt: new Date().toISOString(),
  metadata: getSystemProvenance(),
  benchmarkCount: files.length,
  benchmarks
}, null, 2));
console.log('Saved consolidated summary envelope to: ' + path.join(resultsDir, 'summary.json'));
"

echo ""
echo "=================================================================="
echo "  ALL BENCHMARKS COMPLETED SUCCESSFULLY!"
echo "  Artifacts saved to: ${BENCH_DIR}/results/"
echo "=================================================================="
ls -lh "${BENCH_DIR}/results/"

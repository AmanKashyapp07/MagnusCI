#!/usr/bin/env bash
set -euo pipefail

export PATH=/usr/local/bin:/opt/homebrew/bin:$PATH
export NODE_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")/../backend" && pwd)/node_modules"

BENCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${BENCH_DIR}/.." && pwd)"

echo "=================================================================="
echo "  MAGNUSCI COMPREHENSIVE PERFORMANCE AUDIT & BENCHMARK HARNESS"
echo "=================================================================="
echo "Host: $(uname -s) $(uname -m)"
echo "Node: $(node -v)"
echo "Redis: $(redis-cli ping 2>/dev/null || echo 'Not reachable')"
echo "Postgres: $(psql -d ci_cd_engine -c 'SELECT 1;' >/dev/null 2>&1 && echo 'Connected' || echo 'Not reachable')"
echo "Docker: $(docker info >/dev/null 2>&1 && echo 'Active' || echo 'Not reachable')"
echo "Benchmark Directory: ${BENCH_DIR}"
echo "Results Directory: ${BENCH_DIR}/results"
echo "=================================================================="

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

echo ""
echo "=================================================================="
echo "  ALL BENCHMARKS COMPLETED SUCCESSFULLY!"
echo "  Artifacts saved to: ${BENCH_DIR}/results/"
echo "=================================================================="
ls -lh "${BENCH_DIR}/results/"

#!/usr/bin/env bash
set -euo pipefail

# MagnusCI — one-command benchmark rerun + snapshot + automatic doc/deck/HTML sync
# Usage: ./scripts/benchmark-update.sh [--no-sync] [--skip-verify]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NEXUS_SYNC_DIR="${ROOT_DIR}/../Nexus-IDE/oracle/interview/sync"
NO_SYNC=false
SKIP_VERIFY=false

for arg in "$@"; do
  case "$arg" in
    --no-sync) NO_SYNC=true ;;
    --skip-verify) SKIP_VERIFY=true ;;
    -h|--help)
      echo "Usage: ./scripts/benchmark-update.sh [--no-sync] [--skip-verify]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "=== MagnusCI Benchmark Update ($(date '+%Y-%m-%d %H:%M %Z')) ==="

# 1. Preflight service checks
docker info --format '{{.ServerVersion}}' >/dev/null 2>&1 || {
  echo "ERROR: Docker daemon is not running. Start Docker Desktop first." >&2
  exit 1
}
redis-cli ping >/dev/null 2>&1 || {
  echo "ERROR: Redis (127.0.0.1:6379) is not reachable." >&2
  exit 1
}
pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1 || {
  echo "ERROR: PostgreSQL (127.0.0.1:5432) is not reachable." >&2
  exit 1
}
echo "Preflight OK: Docker $(docker info --format '{{.ServerVersion}}'), Redis PONG, PostgreSQL ready."

# 2. Run MagnusCI benchmarks
cd "$ROOT_DIR"
./benchmarks/run_all_benchmarks.sh

# 3. Refresh canonical snapshot (backs up previous snapshot to .prev.json)
if [[ -f "${NEXUS_SYNC_DIR}/extract-metrics.py" ]]; then
  echo ""
  python3 "${NEXUS_SYNC_DIR}/extract-metrics.py"
fi

# 4. Auto-sync Magnus-CI/README.md, p2.md/p2.html, INTERVIEW-DEMO-MAGNUS.md, and magnus-*.excalidraw
if [[ "$NO_SYNC" == false && -f "${NEXUS_SYNC_DIR}/sync-docs.py" ]]; then
  echo ""
  python3 "${NEXUS_SYNC_DIR}/sync-docs.py" --project magnus
fi

# 5. Zero-drift verification gate
if [[ "$SKIP_VERIFY" == false && -f "${NEXUS_SYNC_DIR}/verify-sync.py" ]]; then
  echo ""
  python3 "${NEXUS_SYNC_DIR}/verify-sync.py"
fi

echo "Done."

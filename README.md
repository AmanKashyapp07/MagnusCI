<div align="center">

# MagnusCI

### Self-hosted, container-native CI/CD engine with dynamic DAG scheduling and ephemeral Docker sandboxes.

[![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Redis_Queue-DC382D?logo=redis&logoColor=white)](https://docs.bullmq.io/)
[![Docker](https://img.shields.io/badge/Docker-dockerode-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14+-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)

[Repository](https://github.com/AmanKashyapp07/MagnusCI) · [Benchmark Report](benchmarks/BENCHMARK_REPORT.md) · [Demo Guide](INTERVIEW-DEMO.md)

</div>

---

## Why MagnusCI

Simple CI runners serialize builds or stall on static level barriers—forcing a **2s lint** to wait for a **45s test** before downstream stages start—while running jobs directly on host machines leaks processes and fills disks. MagnusCI executes DAG pipelines asynchronously in isolated, disposable Docker containers on `localhost`.

| Headline Result | Measured | Baseline |
| :--- | :--- | :--- |
| **Dynamic Readiness Frontier vs. Kahn** | **101.43 ms** (**17.2% faster**) | 122.44 ms level barrier (`n=30`) |
| **BullMQ Throughput (Concurrency = 8)** | **1,343.81 jobs/s** (**8.44× faster**) | 159.19 jobs/s (`c=1`, `5 ms` mock) |
| **4-Stage Independent Pipeline** | **201.37 ms** (**3.97× speedup**, simulated) | 800 ms baseline (`804.6 ms` measured) |
| **HMAC-SHA256 Webhook Auth** | **2.67 µs** median (**333.4K ops/s**) | 100 µs budget |
| **Live Log Fanout (20 WS clients)** | **0.35 ms** median (**134.3K deliv./s**) | 10 ms budget (mock WS loopback) |

---

## Architecture

![01 — Async CI Pipeline](./assets/MagnusCI-01-Async-CI-Pipeline.png)

Webhooks return `HTTP 202 Accepted` immediately after constant-time signature verification; BullMQ + Redis decouple ingestion from worker containers, streaming live ANSI logs back over Redis Pub/Sub → Socket.IO.

---

## Core Engineering Bets

### 1. Dynamic Readiness Frontier Over Static Barriers
Instead of blocking at Kahn's level barriers, `executeDAG()` ([dag.js](backend/src/utils/dag.js)) listens on `Promise.race()` and dispatches newly unblocked stages the moment their direct dependencies finish—**42 µs** dispatch overhead across 100 independent stages.

![02 — DAG Readiness Frontier](./assets/MagnusCI-02-DAG-Readiness-Frontier.png)

### 2. Fail-Closed Webhook Security & Cycle Rejection
[verifyGithubSignature](backend/src/middleware/webhookSignature.js) compares raw request bytes via `crypto.timingSafeEqual()` before JSON parsing, and recursive DFS (`hasCycle()`) rejects cyclic or broken stage graphs in $O(V + E)$ before allocating any container.

![03 — Webhook Security & Job Lifecycle](./assets/MagnusCI-03-Webhook-Security-Job-Lifecycle.png)

### 3. Disposable Sandboxes & Sub-ms Log Streaming
Every stage runs in its own ephemeral container (`2 GB RAM`, `1 CPU`, `512 PIDs`, `300s` timeout, host `/var/run/docker.sock` excluded on the Docker path) with automatic workspace cleanup in `finally`. Live ANSI diffs stream via `magnus:build-log` while persisting full snapshots to PostgreSQL once per second.

![Real-Time Log Streaming Bridge](./assets/MagnusCI-05-Log-Streaming-Bridge.png)

---

## Honest Trade-Offs (v1 → v2)

- **Shared-kernel Docker & `/bin/sh` fallback:** Containers run as root with default bridge networking and no `CapDrop` (v2: non-root, `CapDrop ALL`, K3s/Firecracker). When Docker is unavailable or `DEMO_LIGHT=true`, `executeLocalStage()` falls back to `/bin/sh` locally inheriting `process.env` with no timeout.
- **v1 queue & persistence scope:** Plain JavaScript (`.js`/`.jsx`), no K3s in `backend/src/`, no BullMQ retries/backoff/DLQ, no transactional outbox, and no automatic stale-`RUNNING` reaper (`worker.js` defaults to `c=1`).
- **Security & log storage:** OAuth `access_token` is plaintext, `/artifacts` and `/preview/:buildId` currently have no auth middleware, and `logStreamer.js` overwrites full `buildLogs` every 1s (`O(N²)` on long builds). v2 adds encrypted tokens, signed artifact URLs, append-only logs, and Redis Streams sequence IDs.

---

## Run It in 60 Seconds

```bash
./scripts/dev.sh     # Launches API, worker, PostgreSQL/Redis checks, and React dashboard (:5001/ci)
npm test             # Runs 20-point service-free regression suite
```

<details>
<summary><strong>Full Benchmark Scorecard & Stack Details</strong></summary>

| Layer | Stack |
| :--- | :--- |
| **Frontend** | React 19, Tailwind CSS, Vite, Socket.IO client |
| **Backend** | Node.js 22, Express 5, BullMQ, Redis 7+ (Streams & Pub/Sub), PostgreSQL 14+ |
| **Execution** | Docker Engine API (`dockerode`), Linux cgroups v2, `/tmp` scratch bind-mounts |

| Subsystem | Metric | Baseline | Measured | Gain |
| :--- | :--- | :--- | :--- | :--- |
| **Build Queue** | Throughput (500 `5 ms` mock jobs) | 159.19 jobs/s (`c=1`) | **1,343.81 jobs/s** (`c=8`) | **8.44×** |
| **Build Queue** | Queue wait (500 `5 ms` mock jobs) | 1,523.91 ms | **142.05 ms** median | **90.7% lower** |
| **DAG Scheduler** | 100-stage overhead | 0.050 ms linear | **0.042 ms** independent | **42 µs dispatch** |
| **DAG Scheduler** | Frontier vs. Kahn (`n=30`) | 122.44 ms | **101.43 ms** | **17.2% faster** |
| **Parallel Exec** | 4-stage / Diamond (`1→3→1`, mock) | 800 / 1,000 ms | **201.37 / 603.87 ms** | **3.97× / 1.66×** |
| **Docker Sandbox** | 4 concurrent `alpine:latest` (`n=5`) | 4×211.67 ms seq | **324.59 ms** (`110.41 ms` lifecycle) | **2.61× median throughput** |
| **Webhook Auth** | HMAC-SHA256 middleware | 100 µs budget | **2.67 µs** median | **333,444 ops/s** |
| **Log Fanout** | 20 mock WS clients (1 KB chunks) | 10 ms ceiling | **0.35 ms** median | **134,288 deliv./s** (`21,714/s` 1-client) |
| **Database** | Build INSERT (200 rows) | 5 ms budget | **0.206 ms** median | **2,907 ops/s** |

*Fresh full-suite rerun: **Dec 29, 2026** (`gitCommit: f19e04a`).*

Reproduce all 7 suites with `./benchmarks/run_all_benchmarks.sh`. Full methodology & raw JSON: [benchmarks/BENCHMARK_REPORT.md](benchmarks/BENCHMARK_REPORT.md).

</details>

---

<div align="center">

Built by **Aman Kashyap** · [GitHub](https://github.com/AmanKashyapp07) · [Report an Issue](https://github.com/AmanKashyapp07/MagnusCI/issues)

</div>

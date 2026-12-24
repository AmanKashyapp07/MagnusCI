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
| **Dynamic Readiness Frontier vs. Kahn** | **101.23 ms** (**17.3% faster**) | 122.46 ms level barrier |
| **BullMQ Throughput (Concurrency = 8)** | **1,363.47 jobs/s** (**8.54× faster**) | 159.75 jobs/s (c=1) |
| **4-Stage Independent Pipeline** | **201.35 ms** (**3.97× speedup**) | 800.00 ms sequential |
| **HMAC-SHA256 Webhook Auth** | **3.00 µs** median (**293.6K ops/s**) | 100 µs budget |
| **Live Log Fanout (20 WS clients)** | **0.37 ms** median (**129.5K deliv./s**) | 10 ms budget |

---

## Architecture

![01 — Async CI Pipeline](./assets/MagnusCI-01-Async-CI-Pipeline.png)

Webhooks return `HTTP 202 Accepted` immediately after constant-time signature verification; BullMQ + Redis decouple ingestion from worker containers, streaming live ANSI logs back over Redis Pub/Sub → Socket.IO.

---

## Core Engineering Bets

### 1. Dynamic Readiness Frontier Over Static Barriers
Instead of blocking at Kahn's level barriers, `executeDAG()` ([dag.js](backend/src/utils/dag.js)) listens on `Promise.race()` and dispatches newly unblocked stages the moment their direct dependencies finish—**35 µs** dispatch overhead across 100 independent stages.

![02 — DAG Readiness Frontier](./assets/MagnusCI-02-DAG-Readiness-Frontier.png)

### 2. Fail-Closed Webhook Security & Cycle Rejection
[verifyGithubSignature](backend/src/middleware/webhookSignature.js) compares raw request bytes via `crypto.timingSafeEqual()` before JSON parsing, and recursive DFS (`hasCycle()`) rejects cyclic or broken stage graphs in $O(V + E)$ before allocating any container.

![03 — Webhook Security & Job Lifecycle](./assets/MagnusCI-03-Webhook-Security-Job-Lifecycle.png)

### 3. Disposable Sandboxes & Sub-ms Log Streaming
Every stage runs in its own ephemeral container (`2 GB RAM`, `1 CPU`, `300s` timeout, host `/var/run/docker.sock` excluded) with automatic workspace cleanup in `finally`. Live ANSI diffs stream via `magnus:build-log` while flushing snapshots to PostgreSQL once per second.

![Real-Time Log Streaming Bridge](./assets/MagnusCI-05-Log-Streaming-Bridge.png)

---

## Honest Trade-Offs (v1 → v2)

- **Shared-kernel Docker isolation:** Resource caps and socket exclusion block basic abuse, but multi-tenant untrusted code needs rootless builds (Kaniko/Buildah) and Firecracker/gVisor microVMs.
- **Single-node local worker:** Built to run cleanly on `localhost` with `c=1` default for host stability; scaling across nodes is a matter of horizontal worker replicas sharing Redis + PostgreSQL.
- **No content-addressed layer cache across branches yet:** Lockfile fingerprinting handles dependency caching; v2 adds Merkle DAG artifact deduplication.

---

## Run It in 60 Seconds

```bash
./scripts/start.sh   # Launches API, worker, PostgreSQL/Redis checks, and React dashboard (:5001/ci)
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
| **Build Queue** | Throughput (500 jobs) | 159.75 jobs/s (c=1) | **1,363.47 jobs/s** (c=8) | **8.54× (+753.5%)** |
| **Build Queue** | Queue wait (500 jobs) | 1,529.76 ms | **137.86 ms** median | **91.0% lower** |
| **DAG Scheduler** | 100-stage overhead | 0.768 ms linear | **0.035 ms** independent | **35 µs dispatch** |
| **DAG Scheduler** | Frontier vs. Kahn (n=30) | 122.46 ms | **101.23 ms** | **17.3% faster** |
| **Parallel Exec** | 4-stage / Diamond (1→3→1) | 800 / 1,000 ms | **201.35 / 603.68 ms** | **3.97× / 1.66×** |
| **Docker Sandbox** | 4 concurrent containers | 1,156.60 ms seq | **492.27 ms** | **2.35× throughput** |
| **Webhook Auth** | HMAC-SHA256 middleware | 100 µs budget | **3.00 µs** median | **293,600 ops/s** |
| **Log Fanout** | 20 clients (1 KB chunks) | 10 ms ceiling | **0.37 ms** median | **129,537 deliv./s** |
| **Database** | Build INSERT (200 rows) | 5 ms budget | **0.19 ms** median | **4,444 ops/s** |

Reproduce all 7 suites with `./benchmarks/run_all_benchmarks.sh`. Full methodology & raw JSON: [benchmarks/BENCHMARK_REPORT.md](benchmarks/BENCHMARK_REPORT.md).

</details>

---

<div align="center">

Built by **Aman Kashyap** · [GitHub](https://github.com/AmanKashyapp07) · [Report an Issue](https://github.com/AmanKashyapp07/MagnusCI/issues)

</div>

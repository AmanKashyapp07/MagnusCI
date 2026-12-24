<div align="center">

# MagnusCI

### Ephemeral Container-Native CI/CD Automation Engine

[![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Types-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Redis_Queue-DC382D?logo=redis&logoColor=white)](https://docs.bullmq.io/)
[![Redis](https://img.shields.io/badge/Redis-7+-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14+-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-dockerode-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)

[View Repository](https://github.com/AmanKashyapp07/CI-CD-Engine) · [Performance Benchmarks](benchmarks/BENCHMARK_REPORT.md) · [Interview Demo Guide](INTERVIEW-DEMO.md)

</div>

## At-a-Glance Performance Highlights

Empirically measured against live local infrastructure (Apple M4, Node.js v22, Redis 8, PostgreSQL 14, Docker Engine 29.5). See [benchmarks/BENCHMARK_REPORT.md](benchmarks/BENCHMARK_REPORT.md) for methodology and raw data.

| Subsystem | Verified Result | Engineering Mechanism |
| :--- | :--- | :--- |
| **BullMQ Worker Throughput** | **1,363.47 jobs/s** at concurrency 8 (**8.54×** speedup; **91.0%** queue wait reduction) | Redis Streams + atomic Lua state transitions ([queue.js](backend/src/queue.js)) |
| **Dynamic Readiness Frontier vs. Kahn's Barrier** | **17.3%** lower pipeline latency (**35 µs** dispatch overhead across 100 stages) | `Promise.race()` readiness frontier + $O(V+E)$ DFS cycle check ([dag.js](backend/src/utils/dag.js)) |
| **Concurrent Docker Sandbox Execution** | **2.35×** throughput across 4 isolated containers (**134.70 ms** median orchestration) | `dockerode` cgroups (2GB RAM, 1 CPU) + ephemeral scratch binds ([worker.js](backend/src/worker.js)) |
| **Timing-Safe HMAC-SHA256 Ingress** | **3.00 µs** median verification (**293,600 ops/sec**, fail-closed) | Raw body capture + `crypto.timingSafeEqual()` ([webhookSignature.js](backend/src/middleware/webhookSignature.js)) |
| **Real-Time Log Fanout (Redis Pub/Sub → Socket.IO)** | **0.37 ms** median delivery across 20 clients (**129,537 client deliveries/s**) | Non-blocking Redis Pub/Sub bridge + 1s debounced SQL flush ([index.js](backend/src/index.js)) |

---

**MagnusCI** is a lightweight, self-hosted CI/CD engine built for containerized workloads on `localhost`. It executes multi-stage pipelines via constant-time HMAC-SHA256 webhook verification, asynchronous BullMQ task queues, a topological DAG scheduler with DFS cycle detection, and disposable Docker containers—streaming ANSI logs over WebSockets and serving instant web previews of build artifacts.

---

## Why I Built This

Traditional local runners and monolithic CI servers hit four recurring systems bottlenecks:

1. **Pipeline Serialization & Level-Barrier Stalls:** Simple runners execute sequentially, and static topological sorters (Kahn's barriers) force fast jobs (e.g., 2s lint) to wait for slow jobs (e.g., 45s tests) in the same tier.
2. **Dirty Runner Hosts & Disk Exhaustion:** Running builds directly on worker hosts leaks background processes, causes dependency drift, and fills host storage.
3. **Webhook Ingress Saturation & Timing Leaks:** Synchronous builds inside HTTP handlers exhaust connection pools during commit bursts, while `===` signature checks leak secrets via timing side-channels.
4. **Heavy Cloud Dependencies for Local Evaluation:** Commercial CI/CD platforms require complex distributed infrastructure just to evaluate pipeline mechanics locally.

---

## Table of Contents

- [Core Capabilities](#core-capabilities)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
  - [01 — High-Level Ingress & Execution Topology](#01--high-level-ingress--execution-topology)
  - [02 — Dynamic Readiness Frontier Scheduling Flow](#02--dynamic-readiness-frontier-scheduling-flow)
  - [03 — Docker Sandbox & Cgroup Envelope Architecture](#03--docker-sandbox--cgroup-envelope-architecture)
- [Getting Started (Single-Command Launch)](#getting-started-single-command-launch)
- [Core Engine Verification](#core-engine-verification)
- [Deep-Dive Engineering Highlights](#deep-dive-engineering-highlights)
  - [1. Cryptographic Webhook Ingress & Constant-Time HMAC-SHA256 Auth](#1-cryptographic-webhook-ingress--constant-time-hmac-sha256-auth)
  - [2. Asynchronous Ingestion & Decoupled BullMQ Task Queue](#2-asynchronous-ingestion--decoupled-bullmq-task-queue)
  - [3. Dynamic Parallel Readiness Frontier vs. Static Kahn's Level Barriers](#3-dynamic-parallel-readiness-frontier-vs-static-kahns-level-barriers)
  - [4. Topological Graph Validation & Recursive DFS Cycle Detection](#4-topological-graph-validation--recursive-dfs-cycle-detection)
  - [5. Container Sandboxing & Linux cgroups v2 Resource Envelopes](#5-container-sandboxing--linux-cgroups-v2-resource-envelopes)
  - [6. High-Throughput Log Streaming: Redis Pub/Sub to Socket.IO Bridge](#6-high-throughput-log-streaming-redis-pubsub-to-socketio-bridge)
  - [7. Ephemeral Workspace Allocation & Atomic Teardown Lifecycles](#7-ephemeral-workspace-allocation--atomic-teardown-lifecycles)
  - [8. Automated Local Previews & Artifact Harvesting](#8-automated-local-previews--artifact-harvesting)
- [Performance Benchmarks & Empirical Audit](#performance-benchmarks--empirical-audit)
  - [Performance Scorecard](#performance-scorecard)
  - [Key Benchmark Takeaways](#key-benchmark-takeaways)
  - [Reproducing the Benchmarks](#reproducing-the-benchmarks)
- [Future Roadmap](#future-roadmap)
- [License](#license)

---

## Core Capabilities

- **Parallel DAG Scheduling:** Resolves stage dependencies from `magnus-ci.json`, dispatching independent build, lint, and test stages concurrently.
- **Ephemeral Container Sandboxes:** Runs each stage inside an isolated Docker container mounted onto a temporary workspace with a 300s timeout, 2GB RAM cap, and 1-core CPU throttle.
- **Timing-Safe Webhook Ingress:** Verifies GitHub `X-Hub-Signature-256` headers against raw request bytes using `crypto.timingSafeEqual()` before JSON parsing.
- **Real-Time Terminal Streaming:** Streams ANSI-colored stdout/stderr diffs over Redis Pub/Sub and Socket.IO with auto-scroll and filtering.
- **Instant Local Previews & Caching:** Serves `dist/` or `build/` outputs at `/preview/:buildId/` and caches dependencies via SHA-256 lockfile fingerprints (`package-lock.json`, `requirements.txt`, `go.sum`).
- **1-Click Interviewer Demo Mode:** Pre-seeds `magnus-ci-demo` for offline evaluation without GitHub OAuth or webhook tunnels.

---

## Tech Stack

| Layer | Technologies | Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | React 19, Tailwind CSS, Vite | Dashboard, build modal, metrics charts, ANSI terminal viewer |
| **Gateway & Ingress** | Node.js, Express 5, `crypto.timingSafeEqual` | Webhook verification, loopback origin guards, SPA static serving |
| **Task Queue & Event Mesh** | BullMQ, Redis 7+ (Pub/Sub & Streams) | Atomic job state transitions, worker lease renewal, live log streaming |
| **Scheduler Engine** | Custom DAG Engine ([dag.js](backend/src/utils/dag.js)) | $O(V+E)$ DFS cycle check, dynamic readiness frontier with `Promise.race()` |
| **Compute Sandboxing** | Docker Engine API (`dockerode`), cgroups v2 | 2GB RAM cap, 1-core CPU CFS throttle, timeout ceilings |
| **Database & Persistence** | PostgreSQL 14+ | Relational persistence for builds, repositories, users, and logs |
| **CLI & Orchestrator** | Unified Shell CLI ([scripts/start.sh](scripts/start.sh)) | Process management, loopback health verification, signal traps |

---

## System Architecture

### 01 — High-Level Ingress & Execution Topology

```text
 ┌─────────────────────────────────────────────────────────────────────────────────┐
 │                                INGRESS LAYER                                    │
 │                                                                                 │
 │   GitHub Push Webhook                CLI Demo Trigger          Dashboard        │
 │   (X-Hub-Signature-256)        (scripts/start.sh / npm demo) (1-Click Access)   │
 └───────────────────────┬───────────────────────┬────────────────────────┬────────┘
                         │                       │                        │
                         ▼                       ▼                        ▼
 ┌─────────────────────────────────────────────────────────────────────────────────┐
 │                      EXPRESS API GATEWAY (127.0.0.1:5001)                       │
 │                                                                                 │
 │  • Raw Body Capture (req.rawBody)                                               │
 │  • crypto.timingSafeEqual() HMAC-SHA256 Auth                                   │
 │  • Inserts 'PENDING' Build Record in PostgreSQL                                 │
 │  • Returns HTTP 202 Accepted (<5ms)                                             │
 └───────────────────────────────────────┬─────────────────────────────────────────┘
                                         │
                                         ▼
 ┌─────────────────────────────────────────────────────────────────────────────────┐
 │                       TASK QUEUE & BROKER (REDIS 7)                             │
 │                                                                                 │
 │  • BullMQ Queue ('build-queue')                                                 │
 │  • Atomic Lua Script Job Claims & Heartbeat Leases                              │
 │  • Automatic Stalled Worker Detection & Crash Recovery                          │
 └───────────────────────────────────────┬─────────────────────────────────────────┘
                                         │
                                         ▼
 ┌─────────────────────────────────────────────────────────────────────────────────┐
 │                        BACKGROUND WORKER DAEMON                                 │
 │                                                                                 │
 │  • Consumes Job: Extracts buildId, repoUrl, commitHash                          │
 │  • Updates PostgreSQL Status: 'PENDING' -> 'RUNNING'                            │
 │  • Workspace Allocation: Creates /tmp/workspace-${id}-${ts}                     │
 │                                                                                 │
 │  ┌───────────────────────────────────────────────────────────────────────────┐  │
 │  │                     DAG SCHEDULER (dag.js)                                │  │
 │  │                                                                           │  │
 │  │   1. validatePipelineStages() -> Schema & dependency existence check      │  │
 │  │   2. hasCycle()               -> DFS with recursion stack O(V + E)        │  │
 │  │   3. executeDAG()             -> Dynamic Readiness Frontier (Promise.race)│  │
 │  └──────────────────────────────────────┬────────────────────────────────────┘  │
 │                                         │                                       │
 │                                         ▼                                       │
 │  ┌───────────────────────────────────────────────────────────────────────────┐  │
 │  │                  DOCKER ENGINE SANDBOX EXECUTION                          │  │
 │  │                                                                           │  │
 │  │   • HostConfig: Memory=2GB, CpuQuota=100000 (1 core)                      │  │
 │  │   • Socket Exclusion: Host /var/run/docker.sock NEVER mounted             │  │
 │  │   • Volume Bind: ${workspacePath}:/workspace                              │  │
 │  │   • 300s Container Execution Timeout Ceiling with forced cleanup          │  │
 │  └───────────────────────────────────────────────────────────────────────────┘  │
 └───────────────────────┬───────────────────────────────────────┬─────────────────┘
                         │                                       │
                         │ Live Log Chunks (Diffs)               │ Artifacts & Status
                         ▼                                       ▼
 ┌──────────────────────────────────────────────┐  ┌───────────────────────────────┐
 │             REDIS PUB/SUB BRIDGE             │  │        POSTGRESQL 14+         │
 │                                              │  │                               │
 │  • Channel: 'magnus:build-log'               │  │  • builds (status, times)     │
 │  • Channel: 'magnus:build-status'            │  │  • build_logs (snapshots)     │
 │  │  Gateway subscribes & emits to Socket.IO  │  │  • repositories, users        │
 └───────────────────────┬──────────────────────┘  └───────────────────────────────┘
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────────────────────────────┐
 │                       REACT 19 SPA DASHBOARD (:5001/ci)                         │
 │                                                                                 │
 │  • Real-Time WebSocket Log Streamer (Socket.IO Room: `build-${id}`)             │
 │  • Polling Fallback (Resilient to brief network disconnections)                 │
 │  • ANSI Color Decoding & Auto-Scrolling Terminal Viewer                         │
 │  • Instant Web Preview Viewer (/preview/:id/) & Binary Downloader               │
 └─────────────────────────────────────────────────────────────────────────────────┘
```

---

### 02 — Dynamic Readiness Frontier Scheduling Flow

```text
Static Level Barrier (Kahn's / Standard BFS):
Tier 1:  [  setup  ] (3s)
              │
              ▼ Barrier
Tier 2:  [   test (45s)   ]  |  [ lint (2s) ]
              │                        │
              └────────────┬───────────┘
                           ▼ Barrier (Blocks until 45s!)
Tier 3:              [ package (5s) ]

Dynamic Readiness Frontier (MagnusCI Promise.race):
T=0s:    [  setup  ] (3s)
              │
T=3s:    [   test (45s)   ]  |  [ lint (2s) ]
                                       │ (Finished at T=5s!)
                                       ▼ (Immediately triggers readiness scan!)
                             [ Independent branch launches at T=5s, NOT T=45s! ]
```

---

### 03 — Docker Sandbox & Cgroup Envelope Architecture

```text
Host System (Kernel Space)
 ├── /var/run/docker.sock  <─── Mounted EXCLUSIVELY to MagnusCI Worker Daemon
 └── /tmp/workspace-${id}  (Bind-mounted into container)
       │
       ▼
 Docker Container Namespace
 ├── /workspace  <───────────── RW Bind mount of ephemeral scratch directory
 ├── /var/run/docker.sock  <─── STRICTLY EXCLUDED (Socket Mount Prohibited)
 └── Linux Cgroups v2 Envelope:
       ├── memory.max = 2147483648 (2GB RAM limit -> triggers kernel OOM killer)
       └── cpu.max = 100000 100000 (1.0 CPU core throttle via CFS quota)
```

---

## Getting Started (Single-Command Launch)

### Prerequisites
- **Node.js**: v18+ (v20+ / v22 recommended)
- **Docker Engine**: Docker Desktop or Colima running locally (optional; built-in `/bin/sh` fallback if unavailable)
- **PostgreSQL**: v14+ (`brew services start postgresql@14`)
- **Redis**: v7+ (`brew services start redis`)

### Quick Setup

```bash
# 1. Install dependencies
npm --prefix backend ci
npm --prefix frontend ci

# 2. Copy environment template
cp backend/.env.example backend/.env

# 3. Run preflight + start all services (Gateway :5001, Worker, Vite HMR :5173, and DB auto-seed)
npm run demo
# Or directly: ./scripts/start.sh
```

### Accessing the Dashboard & Triggering Builds
- **Web UI:** Open `http://localhost:5001/ci/` and click **"Interviewer Demo Access"** to load `magnus-ci-demo`, then click **Run**.
- **Offline Deterministic Demo (Zero Network Calls):**
  ```bash
  npm run demo:run      # Successful 4-stage parallel DAG execution
  npm run demo:fail     # Demonstrates failure handling & downstream stage skipping
  ```
- **Simulate Authenticated GitHub Push Webhook:**
  ```bash
  npm run trigger       # Sends HMAC-SHA256 signed push webhook to 127.0.0.1:5001
  ```

---

## Core Engine Verification

Run the service-free regression test suite directly via Node:

```bash
# Runs 20-point test suite covering bounded concurrency, local origins, HMAC validation, and DAG readiness
npm test

# Or directly via scripts/start.sh:
./scripts/start.sh test
```

---

## Deep-Dive Engineering Highlights

### 1. Cryptographic Webhook Ingress & Constant-Time HMAC-SHA256 Auth

```
Incoming Webhook Stream ──[Capture raw bytes]──► req.rawBody ──► crypto.createHmac('sha256')
                                                                            │
GitHub Signature Header: X-Hub-Signature-256 ───────────────────────────────┤
                                                                            ▼
                                                              crypto.timingSafeEqual()
                                                                 (Constant Time O(1))
```

- **Raw Buffer Capture:** Captures the unaltered byte stream via Express's `verify` hook before JSON parsing ([backend/src/index.js](backend/src/index.js)), preventing key-ordering or whitespace drift from breaking HMAC digests.
- **Fail-Closed Verification:** [verifyGithubSignature](backend/src/middleware/webhookSignature.js) rejects requests with HTTP 500 if `GITHUB_WEBHOOK_SECRET` is unset and compares `X-Hub-Signature-256` using `crypto.timingSafeEqual()` to eliminate timing side-channels.
- **Decoupled Ingress:** Persists a `PENDING` build, enqueues to BullMQ, and returns `HTTP 202 Accepted`.

---

### 2. Asynchronous Ingestion & Decoupled BullMQ Task Queue

```
Express Gateway ──[HTTP 202 Accepted]──► Client (< 4ms)
       │
       └──► BullMQ Priority Queue (Redis 7+)
                 │
                 ├── Worker A (Heartbeat Lease) ──► Docker Container Execution
                 └── Stalled Worker Detector    ──► Reclaims Dead Jobs
```

- **State Machine Queue:** Models discrete job lifecycles (`waiting` $\to$ `active` $\to$ `completed`/`failed`) via BullMQ on Redis ([backend/src/queue.js](backend/src/queue.js), [backend/src/worker.js](backend/src/worker.js)).
- **Atomic Lua Scripts & Crash Recovery:** BullMQ uses atomic Redis Lua scripts for job claiming and periodic heartbeat leases to reclaim stalled jobs. On local boot, `dbInit.js` reconciles any orphan `PENDING`/`RUNNING` builds.

---

### 3. Dynamic Parallel Readiness Frontier vs. Static Kahn's Level Barriers

- `executeDAG()` ([backend/src/utils/dag.js](backend/src/utils/dag.js)) evaluates a **dynamic readiness condition**:
  $$\text{Ready}(s) \iff \text{Status}(s) = \text{PENDING} \land \forall d \in s.\text{needs}: \text{Status}(d) = \text{SUCCESS}$$
- Stages execute asynchronously under optional `maxConcurrency` bounds. `Promise.race()` listens for the first resolving container, immediately scanning the graph and dispatching newly unblocked stages without waiting for slower siblings in the same tier.

---

### 4. Topological Graph Validation & Recursive DFS Cycle Detection

```
Stage Graph: A ──► B ──► C ──► A (CYCLE DETECTED: Rejected in O(V + E) time)
```

- Before launching any container, `validatePipelineStages()` checks for missing dependencies and `hasCycle()` ([backend/src/utils/dag.js](backend/src/utils/dag.js)) traverses the stage graph using recursive DFS with `visited` and `recStack` sets, rejecting circular definitions in $O(V + E)$ time.

---

### 5. Container Sandboxing & Linux cgroups v2 Resource Envelopes

- **Cgroups Limits:** In `executeStageContainer` ([backend/src/worker.js](backend/src/worker.js)), every container is launched with `Memory: 2 * 1024 * 1024 * 1024` (2GB RAM ceiling) and `CpuQuota: 100000` / `CpuPeriod: 100000` (1 CPU core cap).
- **Socket Exclusion:** Host `/var/run/docker.sock` is never mounted into user containers.
- **Timeout Ceiling:** Stages race against a 300-second timer (`STAGE_TIMEOUT_MS`); on timeout, the worker force-removes the container and exits with code `124`.

---

### 6. High-Throughput Log Streaming: Redis Pub/Sub to Socket.IO Bridge

```
Container Stdout ──► Worker Buffer ──[Live Diffs]──► Redis Pub/Sub (magnus:build-log)
                                                               │
                                                               ▼
                                                      Gateway Socket.IO Room
                                                               │
                                                               ▼
                                                      React 19 Terminal Viewer
```

- **Pub/Sub Bridge:** The worker publishes live log diffs to `magnus:build-log`; the Express gateway broadcasts chunks to Socket.IO rooms (`build-${buildId}`) with sub-millisecond loopback delivery.
- **Debounced SQL Flushes:** Full ANSI log buffers flush to PostgreSQL on a throttled 1000ms interval, preventing database write amplification under verbose builds.

---

### 7. Ephemeral Workspace Allocation & Atomic Teardown Lifecycles

- Each build allocates an isolated scratch directory (`/tmp/workspace-${buildId}-${Date.now()}`), bind-mounted as `/workspace` inside stage containers.
- In `worker.js`'s `finally` block, the scratch directory is removed recursively (`fs.rm(workspacePath, { recursive: true, force: true })`) regardless of pipeline success or failure.

---

### 8. Automated Local Previews & Artifact Harvesting

- **Static Web Previews:** [previewService.js](backend/src/services/previewService.js) scans for `dist/`, `build/`, `public/`, or `out/` outputs and serves them at `/preview/:buildId/`.
- **Binary Harvesting:** [artifactService.js](backend/src/pipeline/artifactService.js) and `harvestArtifacts` collect compiled archives and reports under `/artifacts/:buildId/` for direct download.

---

## Performance Benchmarks & Empirical Audit

MagnusCI includes a 7-component benchmark suite measuring application-level timings, IPC, and local daemon interactions against live infrastructure (**BullMQ + Redis 8.8**, **PostgreSQL 14.20**, **Docker Engine 29.5.2**, and **Node.js v22.20.0**).

> **Methodology Note:** All metrics use monotonic high-resolution timers (`process.hrtime.bigint()` / `performance.now()`) with full system and Git provenance embedded in `benchmarks/results/*.json`. See [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) for full methodology and caveats.

### Performance Scorecard

| Subsystem Layer | Target Metric | Baseline / Naive | Measured (MagnusCI) | Delta / Speedup | Benchmark Method |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Build Queue** | Worker Throughput (N=500 jobs) | 159.75 jobs/s (Concurrency=1) | **1,363.47 jobs/s** (Concurrency=8) | **+753.5% throughput** (8.54×) | BullMQ Redis Streams multi-trial consumer scaling |
| **Build Queue** | Queue Waiting Time (N=500 jobs) | 1,529.76 ms median | **137.86 ms** median (p95: 285.22 ms) | **91.0% wait reduction** | Multicore Redis concurrency scaling |
| **DAG Scheduler** | Zero-Work Overhead (100 stages) | 0.768 ms (100 linear stages) | **0.035 ms** median (100 independent) | **35 µs** dispatch overhead | Event-driven dynamic readiness frontier |
| **DAG Scheduler** | Readiness Frontier vs. Kahn (30 runs) | 122.46 ms (Kahn level barrier) | **101.23 ms** (Dynamic frontier) | **17.3% latency reduction** | Heterogeneous execution without barrier stalls |
| **Parallel Pipeline** | 4-Stage Independent Pipeline | 800.00 ms (Sequential baseline) | **201.35 ms** (Parallel execution) | **3.97× speedup** (~theoretical 4.0×) | Concurrent stage dispatch with bind-mount isolation |
| **Parallel Pipeline** | 5-Stage Diamond DAG (1→3→1) | 1,000.00 ms (Sequential baseline) | **603.68 ms** (Parallel execution) | **1.66× speedup** (~theoretical 1.67×) | Dynamic fan-out/fan-in resolution |
| **Parallel Pipeline** | Branch Failure Speedup (4 executed) | 700.00 ms (Sequential baseline) | **603.71 ms** (Parallel execution) | **1.16× speedup** | Sibling branch completes; downstream blocked |
| **Docker Sandbox** | Container Orchestration Overhead (N=10) | N/A (Direct host execution) | **134.70 ms** median (create + start + clean) | **Daemon lifecycle overhead** | Ephemeral `mkdtemp` scratch workspace bind |
| **Docker Sandbox** | 4 Concurrent Containers Exec Time | 1,156.60 ms (Sequential cumulative) | **492.27 ms** (Concurrent Docker API) | **2.35× throughput boost** | Dockerode concurrent container dispatch with cgroups |
| **Webhook Ingress** | HMAC-SHA256 Middleware Throughput | 100 µs (Budget ceiling) | **3.00 µs** median (p95: 4.42 µs) | **293,600 ops/sec** | Constant-time `crypto.timingSafeEqual` |
| **Real-Time Logs** | Redis Pub/Sub to Socket.IO (1KB) | 1,000 chunks/s (Target requirement) | **20,604 chunks/s** (20.12 MB/s) | **20.6× throughput margin** | Non-blocking Redis Pub/Sub stream bridge |
| **Real-Time Logs** | Multi-Client Fanout (20 clients) | 10.00 ms delivery latency ceiling | **0.37 ms** median (p95: 0.53 ms) | **129,537 client deliveries/s** | Synthetic loopback fanout (6,477 unique chunks/s) |
| **Database Ops** | Build Creation (INSERT, 200 records) | 5.00 ms (Budget ceiling) | **0.19 ms** median (p95: 0.40 ms) | **4,444 ops/sec** | PostgreSQL pool with indexed foreign keys |
| **Database Ops** | Pool Wait (100 Concurrency, Warmed) | 50.00 ms (Starvation ceiling) | **1.35 ms** median (p95: 7.51 ms) | **Sub-2ms median wait** | Warmed `pg.Pool` (25 conns) absorbing 4× load |

### Key Benchmark Takeaways

1. **Horizontal Worker Scaling:** Scaling worker concurrency from 1 to 8 increases BullMQ job throughput by **8.54×** (159.75 to 1,363.47 jobs/s) and cuts 500-job queue wait times by **91.0%** (1.53s down to 138 ms).
2. **Dynamic Readiness vs. Kahn Barriers:** Dispatching downstream stages as soon as their direct prerequisites resolve cuts pipeline duration by **17.3%** (-21.07 ms) on heterogeneous workloads.
3. **Bounded Concurrency Protection:** Evaluated across limits 1, 2, 4, and 8 over 35 iterations per topology; strict concurrency bounds prevent memory and socket exhaustion while scaling independent 100-stage pipelines from 230 ms down to 30 ms.
4. **Isolated Docker Container Cost:** Full sandbox lifecycle overhead is **205.27 ms** median (~135 ms daemon orchestration + ~70 ms container command execution), with timeout enforcement terminating runaway containers at the deadline.
5. **Ingress & Telemetry Efficiency:** Timing-safe webhook verification processes **293,600 ops/sec**, and the real-time log bridge delivers **129,537 client deliveries/sec** across 20 simultaneous WebSocket clients at 0.37 ms median latency.

### Reproducing the Benchmarks

```bash
# Ensure local dependencies are running
redis-cli ping           # Expected: PONG
docker info >/dev/null   # Expected: Active
psql -d ci_cd_engine -c "SELECT 1"

# Execute all 7 benchmark suites in sequence
./benchmarks/run_all_benchmarks.sh

# Or run individual benchmarks:
NODE_PATH=backend/node_modules node benchmarks/01_queue_benchmark.js
NODE_PATH=backend/node_modules node benchmarks/02_dag_scheduler_benchmark.js
NODE_PATH=backend/node_modules node benchmarks/03_parallel_execution_bench.js
NODE_PATH=backend/node_modules node benchmarks/04_docker_execution_bench.js
NODE_PATH=backend/node_modules node benchmarks/05_webhook_signature_bench.js
NODE_PATH=backend/node_modules node benchmarks/06_logging_realtime_bench.js
NODE_PATH=backend/node_modules node benchmarks/07_database_bench.js
```

Raw outputs with system and Git commit provenance are written to `benchmarks/results/*.json` and `benchmarks/results/*.csv`.

---

## Future Roadmap

1. **Rootless & Daemonless Image Builds:** Adopt Kaniko or Buildah to build container images without `/var/run/docker.sock` daemon access.
2. **MicroVM Worker Isolation:** Migrate from shared-kernel Docker containers to hardware-isolated microVMs (AWS Firecracker / gVisor) for multi-tenant hypervisor boundaries.
3. **Content-Addressable Artifact Deduplication:** Apply Merkle DAG content addressing to deduplicate identical build artifacts and layer caches across branches.
4. **Interactive Debug Session:** Attach a one-click terminal session directly to failed build containers for live root-cause investigation.

---

## License

This project is licensed under the MIT License.

<div align="center">

Built and maintained by **Aman Kashyap**  
[GitHub Profile](https://github.com/AmanKashyapp07) · [Report an Issue](https://github.com/AmanKashyapp07/CI-CD-Engine/issues)

</div>

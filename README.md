<div align="center">

# MagnusCI

### Ephemeral Container-Native CI/CD Automation Engine

**Timing-Safe HMAC Ingress** • **Dynamic DAG Parallelism** • **Docker Sandbox Isolation** • **Real-Time Terminal Streaming** • **Local-First Architecture**

[View Repository](https://github.com/AmanKashyapp07/MagnusCI) · [Localhost Dashboard](http://localhost:5001/ci/) · [Performance Benchmarks](BENCHMARK_REPORT.md) · [Demo Playbook](demo.md) · [Interview Prep](Interview-Prep/)

---

</div>

**MagnusCI** is an automated continuous integration and delivery (CI/CD) engine designed from the ground up for containerized workloads on `localhost`. Think of it as a lightweight, self-hosted alternative to **GitHub Actions** or **GitLab CI** that executes multi-stage pipelines, schedules dependency-aware build stages concurrently, streams terminal logs in real time over WebSockets, and hosts local web previews of build artifacts directly from a single local machine.

The platform executes pipelines through cryptographic webhook verification (using constant-time HMAC-SHA256 authentication), asynchronous BullMQ task queues, a custom topological DAG scheduler with Depth-First Search cycle detection, and disposable Docker containers mounted on ephemeral scratch workspaces.

---

## Why I Built This

Modern engineering teams rely heavily on CI/CD pipelines, but traditional local setups and monolithic runners frequently suffer from four recurring systems bottlenecks:

1. **Pipeline Serialization & Idle Multi-Core Wastage:** Simple runners execute build and test steps one-by-one. Even runners with topological sorting often use static level barriers, forcing fast jobs (e.g. 2s linter) to wait for slow jobs (e.g. 45s test suite) in the same tier before downstream jobs start.
2. **Dirty Runner Hosts & Host Disk Exhaustion:** Running build scripts directly on worker machines leads to residual artifacts, dependency drift, and uncontrolled disk consumption. A runaway test script can leak background processes or fill host storage.
3. **Webhook Ingress Saturation & Timing Vulnerabilities:** Running heavy container setups synchronously inside webhook HTTP handlers exhausts connection pools during commit bursts. Furthermore, comparing webhook signatures with standard string equality leaks secrets via timing side-channels.
4. **Heavy Cloud Dependencies for Local Evaluation:** Commercial CI/CD platforms are complicated to self-host and require extensive distributed infrastructure just to evaluate pipeline mechanics locally.

I built MagnusCI to address these challenges with a clean, container-native architecture: dynamic parallel execution graphs, disposable sandboxes, automated preview serving, and low-latency log streaming—runnable locally with a single command.

---

## Table of Contents

- [Core Capabilities](#core-capabilities)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
  - [01 — High-Level Ingress & Execution Topology](#01--high-level-ingress--execution-topology)
  - [02 — Dynamic Readiness Frontier Scheduling Flow](#02--dynamic-readiness-frontier-scheduling-flow)
  - [03 — Docker Sandbox & Cgroup Envelope Architecture](#03--docker-sandbox--cgroup-envelope-architecture)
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
- [Getting Started (Single-Command Launch)](#getting-started-single-command-launch)
- [Core Engine Verification](#core-engine-verification)
- [Future Roadmap](#future-roadmap)
- [License](#license)

---

## Core Capabilities

### 1. Smart Parallel Pipeline Scheduling (DAG Engine)
Pipelines are configured in a simple `magnus-ci.json` file. The scheduling engine dynamically resolves stage prerequisites, dispatching independent build, lint, and test jobs concurrently to finish pipelines in a fraction of the time required by sequential runners.

### 2. Ephemeral Container Sandboxes
Every build stage executes inside an isolated Docker container mounted onto temporary workspaces. Stages run with strict timeouts (300s ceiling), resource constraints (2GB RAM cap, 1 CPU throttle), and unprivileged user sandboxing, leaving zero residual containers or processes upon completion.

### 3. Cryptographic Ingress & Timing-Safe Verification
Webhook payloads are verified against GitHub HMAC-SHA256 signatures before JSON parsing using `crypto.timingSafeEqual()`, completely disarming statistical timing side-channel attacks.

### 4. Real-Time Terminal Log Streaming
Watch compilation output, linter warnings, and test results stream live into your browser via WebSockets. The built-in terminal viewer features ANSI color decoding, log filtering, and auto-scrolling.

### 5. Instant Local Build Previews
When a frontend build stage produces web assets (`dist/`, `build/`), MagnusCI automatically serves them on a local preview route (`/preview/:buildId/`). Reviewers can verify UI changes and responsive layouts directly in their browser.

### 6. Dependency Caching
Computes deterministic SHA-256 fingerprints across project lockfiles (`package-lock.json`, `requirements.txt`, `go.sum`). Caches dependency archives locally to accelerate repeat builds.

### 7. 1-Click Interviewer Demo Mode
Enables instant evaluation on `localhost` without requiring GitHub credentials, OAuth apps, or public webhook tunnels. Pre-seeds a runnable demonstration repository (`magnus-ci-demo`) executing local fixtures.

---

## Tech Stack

| Layer | Technologies | Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | React 19, Tailwind CSS, Vite, Lucide Icons | Responsive dashboard, build modal, metrics, ANSI terminal viewer |
| **Gateway & Ingress** | Node.js, Express, `crypto.timingSafeEqual` | Webhook verification, loopback origin guards, SPA static serving |
| **Task Queue & Event Mesh** | BullMQ, Redis 7 (Pub/Sub & Streams) | Atomic job state transitions, worker lease renewal, live log streaming |
| **Scheduler Engine** | Custom DAG Engine (`utils/dag.js`) | $O(V+E)$ DFS cycle check, dynamic readiness frontier with `Promise.race()` |
| **Compute Sandboxing** | Docker Engine API (`dockerode`), cgroups v2 | 2GB RAM cap, 1-core CPU CFS throttle, non-root user, timeout ceilings |
| **Database & Persistence** | PostgreSQL 16 | Relational persistence for builds, repositories, users, and logs |
| **CLI & Orchestrator** | Unified Shell CLI (`start.sh`) | Process management, loopback health verification, signal traps |

---

## System Architecture

### 01 — High-Level Ingress & Execution Topology

```text
 ┌─────────────────────────────────────────────────────────────────────────────────┐
 │                                INGRESS LAYER                                    │
 │                                                                                 │
 │   GitHub Push Webhook                CLI Demo Trigger          Dashboard        │
 │   (X-Hub-Signature-256)             (start.sh / npm demo)    (1-Click Access)   │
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
 │  • Workspace Allocation: Creates /tmp/magnus-builds/workspace-${id}-${ts}       │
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
 │  │   • HostConfig: Memory=2GB, CpuQuota=100000 (1 core), PidsLimit           │  │
 │  │   • Socket Exclusion: Host /var/run/docker.sock NEVER mounted             │  │
 │  │   • Volume Bind: ${workspacePath}:/workspace                              │  │
 │  │   • 300s Container Execution Timeout Ceiling with forced cleanup          │  │
 │  └───────────────────────────────────────────────────────────────────────────┘  │
 └───────────────────────┬───────────────────────────────────────┬─────────────────┘
                         │                                       │
                         │ Live Log Chunks (Diffs)               │ Artifacts & Status
                         ▼                                       ▼
 ┌──────────────────────────────────────────────┐  ┌───────────────────────────────┐
 │             REDIS PUB/SUB BRIDGE             │  │        POSTGRESQL 16          │
 │                                              │  │                               │
 │  • Channel: 'magnus:build-log'               │  │  • builds (status, times)     │
 │  • Channel: 'magnus:build-status'            │  │  • build_logs (snapshots)     │
 │  • Gateway subscribes & emits to Socket.IO   │  │  • repositories, users        │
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
 └── /tmp/magnus-builds/workspace-${id}  (Bind-mounted into container)
       │
       ▼
 Docker Container Namespace (Unprivileged User)
 ├── /workspace  <───────────── RW Bind mount of ephemeral scratch directory
 ├── /var/run/docker.sock  <─── STRICTLY EXCLUDED (Socket Mount Prohibited)
 └── Linux Cgroups v2 Envelope:
       ├── memory.max = 2147483648 (2GB RAM limit -> triggers kernel OOM killer)
       ├── memory.swap = 2147483648 (Swap disabled -> prevents host disk thrashing)
       └── cpu.max = 100000 100000 (1.0 CPU core throttle via CFS quota)
```

---

## Deep-Dive Engineering Highlights

---

### 1. Cryptographic Webhook Ingress & Constant-Time HMAC-SHA256 Auth

```
Incoming Webhook Stream ──[Capture raw bytes]──► req.rawBody ──► crypto.createHmac('sha256')
                                                                            │
GitHub Signature Header: X-Hub-Signature-256 ───────────────────────────────┤
                                                                            ▼
                                                              crypto.timingSafeEqual()
                                                                 (Constant Time O(1))
```

#### The Problem: Side-Channel Timing Attacks & JSON Deserialization Pitfalls
Standard string comparison (`===`) short-circuits on the first non-matching byte, leaking character matches through microsecond timing variations. Furthermore, parsing JSON first and calling `JSON.stringify()` alters key ordering and whitespace, breaking cryptographic signature checks.

#### The Solution in MagnusCI:
1. **Raw Buffer Capture:** Captures the unaltered incoming byte stream from the TCP socket via Express's body-parser `verify` hook before JSON deserialization (`backend/src/index.js`).
2. **Constant-Time Verification:** Computes the HMAC-SHA256 digest and compares against `X-Hub-Signature-256` using `crypto.timingSafeEqual()` (`backend/src/middleware/webhookSignature.js`), performing bitwise XOR accumulation in $O(1)$ constant time.
3. **Decoupled Ingress:** The controller records a `PENDING` build and enqueues to BullMQ in under 4ms, returning `HTTP 202 Accepted` immediately.

---

### 2. Asynchronous Ingestion & Decoupled BullMQ Task Queue

```
Express Gateway ──[HTTP 202 Accepted]──► Client (< 4ms)
       │
       └──► BullMQ Priority Queue (Redis 7)
                 │
                 ├── Worker A (Heartbeat Lease) ──► Docker Container Execution
                 └── Stalled Worker Detector    ──► Reclaims Dead Jobs
```

#### The Problem: HTTP Thread Starvation & Worker Crash Recovery
Running container builds synchronously inside HTTP route handlers ties up web server threads and leads to gateway timeouts. If a worker process crashes midway through a 10-minute build, the job cannot simply vanish or remain locked forever.

#### The Solution in MagnusCI:
1. **State Machine Queue:** Uses BullMQ on Redis (`backend/src/queue.js`, `backend/src/worker.js`) to model discrete job lifecycles (`waiting` $\to$ `active` $\to$ `completed`/`failed`).
2. **Atomic Lua Scripts:** State transitions use atomic Redis Lua scripts (`evalsha`), preventing race conditions when multiple workers compete for builds.
3. **Heartbeat Leases & Stall Recovery:** Active jobs maintain key leases with periodic TTL renewal. If a worker daemon abruptly dies, the lease expires, and BullMQ re-claims the stalled build. On local boot, `start.sh` reconciles any orphan `PENDING`/`RUNNING` builds to `FAILED`.

---

### 3. Dynamic Parallel Readiness Frontier vs. Static Kahn's Level Barriers

#### The Problem: Level-Barrier Synchronization Inefficiency
Standard topological sorters (like Kahn's algorithm or level-by-level BFS) partition dependency graphs into rigid generations. Fast tasks are forced to wait for the slowest task in their tier before downstream stages can begin.

#### The Solution in MagnusCI:
`executeDAG()` (`backend/src/utils/dag.js`) implements a **dynamic readiness condition**:
$$\text{Ready}(s) \iff \text{Status}(s) = \text{PENDING} \land \forall d \in s.\text{needs}: \text{Status}(d) = \text{SUCCESS}$$
Stages execute asynchronously. `Promise.race()` listens for the first resolving container. The exact millisecond an upstream stage resolves, the frontier scans the graph and dispatches newly unblocked stages immediately, maximizing multi-core throughput.

---

### 4. Topological Graph Validation & Recursive DFS Cycle Detection

```
Stage Graph: A ──► B ──► C ──► A (CYCLE DETECTED: Rejected in O(V + E) time)
```

#### The Problem: Infinite Deadlocks from Circular Dependencies
If a developer configures circular dependencies (e.g., A needs B, B needs A), a scheduler will hang indefinitely waiting for prerequisites that can never start.

#### The Solution in MagnusCI:
Before spinning up any container, `hasCycle()` (`backend/src/utils/dag.js`) traverses the stage graph using recursive Depth-First Search with an active recursion stack:
- `visited`: Tracks nodes completely explored across all paths.
- `recStack`: Tracks nodes currently on the active recursion call stack.
- **Back-Edge Detection:** If a dependency is encountered that is already in `recStack`, a back-edge exists. Circular definitions are rejected in $O(V + E)$ time before consuming any CPU or RAM.

---

### 5. Container Sandboxing & Linux cgroups v2 Resource Envelopes

#### The Problem: Host Resource Starvation, Fork Bombs & Docker Socket Escapes
Running untrusted build commands directly on worker hosts exposes the system to fork bombs (`:(){ :|:& };:`), memory exhaustion, and host compromise if `/var/run/docker.sock` is accessible.

#### The Solution in MagnusCI:
1. **Cgroups v2 Limits:** In `worker.js:executeStageContainer`, every stage container is launched with strict cgroup caps:
   - `Memory: 2GB`: Physical RAM ceiling triggering the kernel OOM killer strictly inside the container namespace.
   - `MemorySwap: 2GB`: Disables swap onto host disk to prevent host I/O thrashing.
   - `CpuQuota: 100000`: Caps execution to 1 CPU core equivalent.
2. **Socket Exclusion:** The host `/var/run/docker.sock` is never mounted into user containers.
3. **Execution Timeout Ceiling:** Stages race against a 300-second timer via `Promise.race()`. If exceeded, the worker sends `SIGKILL` and forcefully removes the container.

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

#### The Problem: Database Write Amplification Under Verbose Builds
Verbose test suites produce hundreds of lines of output per second. Inserting every stdout line as an individual SQL statement saturates database connection pools and exhausts disk IOPS.

#### The Solution in MagnusCI:
1. **In-Memory Pub/Sub Bridge:** The worker publishes live log diffs to a Redis channel (`magnus:build-log`). The Express gateway subscribes and broadcasts chunks to connected Socket.IO rooms (`build-${buildId}`) with sub-10ms browser latency.
2. **Debounced SQL Flushes:** Full ANSI log buffers are written to PostgreSQL on a throttled 1000ms debounced interval, reducing database write IOPS by over 95%.

---

### 7. Ephemeral Workspace Allocation & Atomic Teardown Lifecycles

#### The Problem: Disk Fill-Up and File Drift on CI Runners
Old build workspaces, downloaded dependencies, and leftover temporary files accumulate on runner machines, eventually filling host disks and causing unexpected build failures.

#### The Solution in MagnusCI:
Each build creates an isolated scratch directory at `/tmp/magnus-builds/workspace-${buildId}-${Date.now()}`. Stages bind mount only this folder. In `worker.js:finally`, the scratch workspace is wiped recursively (`fs.rm(workspacePath, { recursive: true, force: true })`), guaranteeing zero leaked files whether the pipeline succeeds or fails.

---

### 8. Automated Local Previews & Artifact Harvesting

#### The Problem: Blind Pull Request Reviews & Missing Test Outputs
Reviewing frontend changes or testing build binaries typically requires downloading branches, checking out commits, and manually running dev servers.

#### The Solution in MagnusCI:
Upon stage completion, `artifactService.js` and `previewService.js` scan the workspace:
- **Static Web Previews:** Detects `dist/`, `build/`, `public/`, or `out/` folders and copies them to `/tmp/magnus-previews/build-${id}` with disk-persisted metadata. Reviewers can visit `http://localhost:5001/preview/:buildId/` to inspect UI changes immediately.
- **Binary Harvesting:** Captures compiled tarballs and coverage reports, storing them under `/artifacts/:buildId/` for one-click downloading.

---

## Performance Benchmarks & Empirical Audit

To measure subsystem behavior under real local workloads, MagnusCI includes a dedicated benchmark suite across 7 architectural layers—measuring application-level timings, inter-process communication, and local daemon interactions against live infrastructure (**BullMQ + Redis 8**, **PostgreSQL 14**, **Docker Engine 29.5**, and **Node.js v22**).

> **Methodology Note:** All metrics are gathered from controlled local runs with monotonic high-resolution timers (`process.hrtime.bigint()`). Results include full system and Git commit provenance (`gitWorkingTreeClean: true`). For the full methodology, raw data tables, and statistical caveats, see the [Full Benchmark Report](BENCHMARK_REPORT.md).

### Performance Scorecard

| Subsystem Layer | Target Metric | Baseline / Naive | Measured (MagnusCI) | Delta / Speedup | Benchmark Method |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Build Queue** | Worker Throughput (N=500 jobs) | 159.75 jobs/s (Concurrency=1) | **1,363.47 jobs/s** (Concurrency=8) | **+753.5% throughput** (8.54x) | BullMQ Redis Streams multi-trial consumer scaling |
| **Build Queue** | Queue Waiting Time (N=500 jobs) | 1,529.76 ms median | **137.86 ms** median (p95: 285.22 ms) | **91.0% wait reduction** | Multicore Redis concurrency scaling |
| **DAG Scheduler** | Zero-Work Overhead (100 stages) | 0.768 ms (100 linear stages) | **0.035 ms** median (100 independent) | **35 µs** dispatch overhead | Event-driven dynamic readiness frontier |
| **DAG Scheduler** | Readiness Frontier vs. Kahn (30 runs) | 122.30 ms (Kahn level barrier) | **101.22 ms** (Dynamic frontier) | **17.3% latency reduction** | Heterogeneous execution without barrier stalls |
| **Parallel Pipeline** | 4-Stage Independent Pipeline | 800.00 ms (Sequential baseline) | **201.35 ms** (Parallel execution) | **3.97x speedup** (~theoretical 4.0x) | Concurrent stage dispatch with bind-mount isolation |
| **Parallel Pipeline** | 5-Stage Diamond DAG (1→3→1) | 1,000.00 ms (Sequential baseline) | **603.68 ms** (Parallel execution) | **1.66x speedup** (~theoretical 1.67x) | Dynamic fan-out/fan-in resolution |
| **Parallel Pipeline** | Branch Failure Speedup (4 executed) | 700.00 ms (Sequential baseline) | **603.71 ms** (Parallel execution) | **1.16x speedup** | Sibling branch completes; downstream blocked |
| **Docker Sandbox** | Container Orchestration Overhead (N=10) | N/A (Direct host execution) | **134.70 ms** median (create + start + clean) | **Daemon lifecycle overhead** | Ephemeral `mkdtemp` scratch workspace bind |
| **Docker Sandbox** | 4 Concurrent Containers Exec Time | 1,156.60 ms (Sequential cumulative) | **492.27 ms** (Concurrent Docker API) | **2.35x throughput boost** | Dockerode concurrent container dispatch with cgroups |
| **Webhook Ingress** | HMAC-SHA256 Middleware Throughput | 100 µs (Budget ceiling) | **3.00 µs** median (p95: 4.42 µs) | **293,600 ops/sec** | Constant-time `crypto.timingSafeEqual` |
| **Real-Time Logs** | Redis Pub/Sub to Socket.IO (1KB) | 1,000 chunks/s (Target requirement) | **20,604 chunks/s** (20.12 MB/s) | **20.6x throughput margin** | Non-blocking Redis Pub/Sub stream bridge |
| **Real-Time Logs** | Multi-Client Fanout (20 clients) | 10.00 ms delivery latency ceiling | **0.37 ms** median (p95: 0.53 ms) | **129,537 client deliveries/s** | Synthetic loopback fanout (6,477 unique chunks/s) |
| **Database Ops** | Build Creation (INSERT, 200 records)| 5.00 ms (Budget ceiling) | **0.19 ms** median (p95: 0.40 ms) | **4,444 ops/sec** | PostgreSQL pool with indexed foreign keys |
| **Database Ops** | Pool Wait (100 Concurrency, Warmed)| 50.00 ms (Starvation ceiling) | **1.35 ms** median (p95: 7.51 ms) | **Sub-2ms median wait** | Warmed `pg.Pool` (25 conns) absorbing 4x load |

### Key Benchmark Takeaways

1. **Horizontal Worker Scaling:** Scaling worker concurrency from 1 to 8 increases BullMQ job throughput by **8.54x** (from 159.75 to 1,363.47 jobs/s) and reduces 500-job queue wait times by **91.0%** (1.53s down to 138 ms).
2. **Dynamic Readiness vs. Kahn Barriers:** Unlike static level-barrier schedulers that block an entire execution tier until the slowest task finishes, MagnusCI's event-driven dynamic readiness frontier dispatches downstream stages the moment their direct prerequisites resolve, cutting pipeline duration by **17.3%** (-21.07 ms) on heterogeneous workloads.
3. **Bounded Concurrency Protection:** Evaluated across limits 1, 2, 4, and 8 over 35 iterations per topology; strict concurrency bounds prevent memory and socket exhaustion while scaling independent 100-stage pipelines from 230 ms down to 30 ms.
4. **Isolated Docker Container Cost:** Full sandbox lifecycle overhead is **205.27 ms** median (~135 ms daemon orchestration + ~70 ms container command execution). Built-in timeout enforcement successfully terminates runaway containers at the deadline (tested under 500 ms ceiling with 11.7 ms cleanup).
5. **Ingress & Telemetry Efficiency:** Timing-safe webhook verification processes **293k ops/sec** with fail-closed security. The real-time log bridge delivers over **129k client deliveries/sec** across 20 simultaneous WebSocket dashboard clients with sub-millisecond median delivery latency (0.37 ms).

### Reproducing the Benchmarks

All benchmark suites are fully automated and reproducible against local infrastructure:

```bash
# Ensure local dependencies are running
redis-cli ping           # Expected: PONG
docker info >/dev/null   # Expected: Active
psql -d ci_cd_engine -c "SELECT 1"

# Execute all 7 benchmark suites in sequence
./benchmarks/run_all_benchmarks.sh

# Or run individual benchmarks:
node benchmarks/01_queue_benchmark.js
node benchmarks/02_dag_scheduler_benchmark.js
node benchmarks/03_parallel_execution_bench.js
node benchmarks/04_docker_execution_bench.js
node benchmarks/05_webhook_signature_bench.js
node benchmarks/06_logging_realtime_bench.js
node benchmarks/07_database_bench.js
```

All raw outputs with system and Git commit provenance are generated in `benchmarks/results/*.json` and `benchmarks/results/*.csv`.

---

## Getting Started (Single-Command Launch)

### Prerequisites
- **Node.js**: v18 or higher (v20+ recommended)
- **Docker Engine**: Docker Desktop or Colima running locally
- **PostgreSQL**: v14 or higher (`brew services start postgresql@14`)
- **Redis**: v7 or higher (`brew services start redis`)

### Quick Setup

Start the entire platform with a single command:

```bash
# 1. Install dependencies
npm --prefix backend ci
npm --prefix frontend ci

# 2. Copy environment template
cp backend/.env.example backend/.env

# 3. Start all services (Gateway, Worker, Vite HMR, and DB auto-seed)
./start.sh

# Or using npm:
npm start
```

### Accessing the Dashboard
- **Web UI:** Open [http://localhost:5001/ci/](http://localhost:5001/ci/)
- Click **"Interviewer Demo Access"** to authenticate instantly with preloaded repositories and pipeline configurations.

### Triggering Builds
- **From Web UI:** Navigate to `magnus-ci-demo` and click the **[Run]** button.
- **Offline Deterministic Demo (Zero Network Calls):**
  ```bash
  npm run demo          # Successful 4-stage parallel DAG execution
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

# Or directly via start.sh:
./start.sh test
```

---

## Future Roadmap

1. **Rootless & Daemonless Image Builds:** Adopt rootless image builders (e.g. Kaniko or Buildah) to build container images without requiring `/var/run/docker.sock` daemon access.
2. **MicroVM Worker Isolation:** Migrate from shared-kernel Docker containers to hardware-isolated microVMs (AWS Firecracker / Google gVisor) for strict multi-tenant hypervisor boundaries.
3. **Content-Addressable Artifact Deduplication:** Apply cryptographic Merkle DAG content addressing to deduplicate identical build artifacts and layer caches across branches.
4. **Interactive Debug Session:** Provide a one-click terminal session attached directly to failed build containers for real-time root-cause investigation.

---

## License

This project is licensed under the [MIT License](LICENSE).

<div align="center">

Built and maintained by **Aman Kashyap**  
[GitHub Profile](https://github.com/AmanKashyapp07) · [Report an Issue](https://github.com/AmanKashyapp07/MagnusCI/issues)

</div>

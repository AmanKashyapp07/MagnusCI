<div align="center">

<sub><b>ENGINEERING SHOWCASE &nbsp;·&nbsp; ISSUE 01 &nbsp;·&nbsp; v1.0.0 &nbsp;·&nbsp; DEC 2026</b></sub>

# MagnusCI

### *Accept in milliseconds. Execute in parallel. Throw the container away.*

A self-hosted, container-native CI/CD engine that verifies GitHub webhooks in microseconds, schedules dynamic DAG pipelines with zero wasted level-barrier waits, and streams live ANSI build logs straight to your browser.

<br/>

[![Node.js](https://img.shields.io/badge/Node.js-22-111827?style=flat-square&logo=nodedotjs&logoColor=339933)](https://nodejs.org/)
[![JavaScript](https://img.shields.io/badge/JavaScript-ESM%2FCJS-111827?style=flat-square&logo=javascript&logoColor=F7DF1E)](https://developer.mozilla.org/)
[![Express](https://img.shields.io/badge/Express-5-111827?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![BullMQ](https://img.shields.io/badge/Queue-BullMQ-111827?style=flat-square&logo=redis&logoColor=DC382D)](https://docs.bullmq.io/)
[![Docker](https://img.shields.io/badge/Docker-dockerode-111827?style=flat-square&logo=docker&logoColor=2496ED)](https://www.docker.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14+-111827?style=flat-square&logo=postgresql&logoColor=4169E1)](https://www.postgresql.org/)
[![License](https://img.shields.io/badge/License-MIT-111827?style=flat-square)](LICENSE)

[**Release `v1.0.0`**](https://github.com/AmanKashyapp07/MagnusCI/releases/tag/v1.0.0) &nbsp;·&nbsp; [**Benchmark Report**](benchmarks/BENCHMARK_REPORT.md) &nbsp;·&nbsp; [**Security Policy**](SECURITY.md) &nbsp;·&nbsp; [**Run Locally ↓**](#run-it-in-60-seconds)

</div>

---

## By the Numbers

| **17.2%** | **1,344/s** | **2.61×** | **2.67 µs** | **134.3K/s** |
| :---: | :---: | :---: | :---: | :---: |
| Lower uneven DAG latency *(vs Kahn barrier)* | BullMQ throughput *(`c=8`, `5 ms` mock jobs)* | Real Docker speedup *(4× `alpine:latest`)* | Timing-safe HMAC auth *(`333K ops/s`)* | Live log fanout *(20 mock WS, `0.35 ms`)* |

> *Measured locally on Apple M4 (`gitCommit: f19e04a`, **Dec 29, 2026**) with live Docker, Redis, and PostgreSQL. Exact workload boundaries are listed below.*

---

## The Problem

> *"Why should a 2-second lint job wait 45 seconds for an unrelated test suite to finish?"*

Lightweight CI runners typically break in **three places**:

1. **Synchronous webhooks time out:** running builds inside the HTTP request handler couples GitHub's ~10-second webhook window to slow container jobs.
2. **Static level barriers waste wall-clock time:** naive tier-by-tier scheduling blocks fast branches behind slow siblings even when their own dependencies are already green.
3. **Unbounded execution leaks state:** running build steps directly on the host leaves stray files, processes, and environment secrets behind.

**MagnusCI separates acceptance from execution. It returns `HTTP 202` immediately, dispatches pipelines through BullMQ, and overlaps ready stages inside disposable Docker containers.**

---

## Four Engineering Bets

### 01 &nbsp;·&nbsp; Fail-Closed Webhook Ingress (`HTTP 202`)
Every push webhook passes through raw-byte **HMAC-SHA256** verification using constant-time comparison *before* JSON parsing. It returns `500` if the webhook secret is unset (never silently allowing requests) and `401` on tampered signatures.

Replay attacks are stopped twice: a fast duplicate-delivery check backed by a **PostgreSQL partial unique index** on delivery IDs. Valid builds save as `PENDING`, enqueue into BullMQ, and return **`HTTP 202 Accepted`** in milliseconds.

---

### 02 &nbsp;·&nbsp; Dynamic DAG Readiness Frontier
Instead of freezing at Kahn's static level barriers, the DAG scheduler runs:

1. **Pre-flight cycle rejection:** recursive DFS cycle detection rejects invalid or cyclic graphs in **`O(V + E)`** before booting a single container.
2. **Dynamic readiness frontier:** tracks remaining dependency counts and launches newly unblocked downstream stages the instant their direct dependencies finish (**`42 µs`** dispatch overhead across 100 independent stages).

On uneven graphs, this eliminates idle waits (**`122.44 → 101.43 ms`**, **`17.2%` faster**, `n=30`, simulated). On linear chains or uniform tiers, the gain is intentionally zero.

---

### 03 &nbsp;·&nbsp; Atomic Worker Claim & Disposable Containers
Workers claim jobs with a single atomic conditional database update (transitioning a build from `PENDING` to `RUNNING` only once), so duplicate queue deliveries never execute twice. Live workers default to **`concurrency: 1`** to protect host RAM during real container builds.

Each stage executes inside its own fresh Docker container (**`2 GB RAM` · `1 CPU` · `512 PIDs` · `300s` timeout · no privilege escalation**; Docker socket excluded on the Docker path), followed by artifact harvesting, static preview generation (`24h` lazy TTL), and temporary workspace cleanup on exit regardless of outcome.

---

### 04 &nbsp;·&nbsp; Sub-Millisecond Live Log Streaming
The log streamer emits 1-second ANSI diffs over **Redis Pub/Sub** into **JWT-authenticated, owner-checked Socket.IO rooms**, achieving **`21,714 chunks/s`** (`1` client, `1 KB`, `0.093 ms` median) and **`134,288 deliv./s`** across `20` mock WS clients (`0.347 ms` median).

Reconnecting browsers hydrate from the latest PostgreSQL log snapshot with a 4-second polling fallback.

---

## Transparency: Where v1 Stops

Clear scope beats inflated claims. Here is exactly what MagnusCI v1 implements and what stays on the v2 roadmap.

| Area | Current v1 Reality | Path to Multi-Node Production |
| :--- | :--- | :--- |
| **Runtime & language** | Plain **JavaScript** (not TypeScript); **no K3s** orchestrator | Multi-node K3s / Firecracker runner pool |
| **Queue durability** | No BullMQ retries/backoff/DLQ, no transactional outbox, no automatic stale-`RUNNING` reaper | Outbox table + exponential backoff + DLQ + startup reaper |
| **Container & fallback** | Docker runs as `root` (default bridge, no dropped capabilities); local shell fallback inherits host env vars with **no timeout** | Non-root UID, drop all Linux capabilities, disabled networking, remove unisolated fallback |
| **Auth, logs & storage** | Plaintext access tokens; artifact & preview routes lack auth middleware; full build logs overwritten every 1s (`O(N²)`) | Encrypted tokens, signed URLs, append-only logs + Redis Streams sequence IDs |

*(Read the full breakdown in [SECURITY.md](SECURITY.md).)*

---

## Run It in 60 Seconds

```bash
./scripts/interview-preflight.sh --fix-ports --start   # Checks Docker/PG/Redis, seeds demo repo & launches stack
```

Dashboard opens at `http://localhost:5174/ci` (API on `:5001`).

```bash
./scripts/dev.sh demo            # Queue a 4-stage local pipeline (add --fail to test failure propagation)
./scripts/dev.sh trigger         # Send a signed raw-body HMAC webhook to the local API
bash scripts/test.sh full        # 46 / 46 Node tests + lint/build + 5/5 Playwright E2E (zero-error guard)
bash scripts/test.sh api         # 17 / 17 Bruno HMAC requests (auto-reads GITHUB_WEBHOOK_SECRET)
bash scripts/test.sh load        # k6 webhook burst (1,109/1,109 HTTP 202, p95 8.61 ms)
bash scripts/test.sh e2e:docker  # Real Docker-backed alpine:latest E2E lane
./scripts/benchmark-update.sh    # Re-runs all 7 benchmarks & syncs verified snapshot
```

---

<details>
<summary><strong>Full Verified Benchmark Scorecard & Stack</strong></summary>

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, JavaScript, Tailwind CSS, Vite, Socket.IO client |
| **Backend** | Node.js 22, Express 5, CommonJS, BullMQ, Redis 7+, PostgreSQL 14+ (`5` tables) |
| **Execution** | Docker Engine API (`dockerode`), `alpine:latest` stages, `/tmp` scratch workspaces |
| **Verification** | `node --test` (`46 / 46` passing w/ coverage & contract tests), Python Playwright (`5 / 5` E2E w/ zero-error guard), Bruno (`17 / 17` HMAC), `k6` webhook burst (`p95 8.61 ms`), Toxiproxy chaos overlay |

| Subsystem | Metric | Baseline | Measured *(Dec 29, 2026)* | Gain |
| :--- | :--- | :--- | :--- | :--- |
| **Build Queue** | Throughput (`500 × 5 ms` mocks) | `159.19 jobs/s` (`c=1`) | **`1,343.81 jobs/s`** (`c=8`) | **`8.44×`** |
| **Build Queue** | Queue wait (`500 × 5 ms` mocks) | `1,523.91 ms` | **`142.05 ms`** median | **`90.7%` lower** |
| **DAG Scheduler** | `100`-stage dispatch overhead | `0.050 ms` linear | **`0.042 ms`** independent | **`42 µs`** |
| **DAG Scheduler** | Frontier vs. Kahn (`n=30`) | `122.44 ms` | **`101.43 ms`** | **`17.2%` faster** |
| **Parallel Exec** | 4-stage / Diamond (simulated) | `800 / 1,000 ms` | **`201.37 / 603.87 ms`** | **`3.97× / 1.66×`** |
| **Docker Sandbox** | 4 concurrent `alpine:latest` (`n=5`) | `4 × 211.67 ms` seq | **`324.59 ms`** (`110.41 ms` lifecycle) | **`2.61×` throughput** |
| **Webhook Auth** | Raw-body HMAC-SHA256 | `100 µs` budget | **`2.67 µs`** median | **`333,444` ops/s** |
| **Log Fanout** | `20` mock WS (`1 KB` chunks) | `10 ms` ceiling | **`0.347 ms`** median | **`134,288` deliv./s** (`21,714/s` 1-client) |
| **Database** | Build INSERT (`200` rows) | `5 ms` budget | **`0.206 ms`** median | **`2,907` ops/s** (`0.923 ms` `c=100` wait) |

Full raw JSONs & methodology: [benchmarks/BENCHMARK_REPORT.md](benchmarks/BENCHMARK_REPORT.md) · `gitCommit: f19e04a`

</details>

---

<div align="center">

**Built by Aman Kashyap** &nbsp;·&nbsp; B.Tech IT, IIIT Allahabad &nbsp;·&nbsp; [GitHub](https://github.com/AmanKashyapp07) &nbsp;·&nbsp; [Contributing](CONTRIBUTING.md)

</div>

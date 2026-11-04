# MagnusCI — High-Impact Live Practical Demonstration Playbook

**Target Role:** Software Development Engineer (SDE) / Distributed Systems & Infrastructure  
**Project:** MagnusCI — Container-Native CI/CD Automation Engine  
**Recommended Demonstration Duration:** 8 minutes  
**Target Local URL:** `http://localhost:5001/ci/`  

---

## Staging & Preparation (2 Minutes Before the Interview)

### Window Arrangement
- **Screen Left (60% width):** Google Chrome at `http://localhost:5001/ci/`.
- **Screen Right (40% width):** Terminal window split into two panes:
  - **Top Pane:** Running `./start.sh` (or `npm start`) with live API Gateway & Worker daemon logs.
  - **Bottom Pane:** Clean shell prompt ready to execute demo triggers (`npm run demo`, `npm run demo:fail`, `npm run trigger`).

### Pre-Flight Verification
Run these three checks in your terminal before entering the call:
```bash
# 1. Verify Docker Engine daemon is responsive
docker ps

# 2. Verify pre-cached base image is present (enables 100% offline demonstration)
docker image inspect alpine:latest >/dev/null 2>&1 || docker pull alpine:latest

# 3. Verify regression test suite passes
npm test
```

### 1-Click Access
Open `http://localhost:5001/ci/` and click **"Interviewer Demo Access"**.  
*Zero OAuth setup or GitHub credentials required — pre-seeds the `magnus-ci-demo` repository and authenticates a local session immediately.*

---

## The 8-Minute Live Demo Timeline

```
0:00 ──────────────── 0:45 ──────────────── 2:15 ──────────────── 4:00 ──────────────── 5:30 ──────────────── 6:45 ─────── 8:00
      Phase 1               Phase 2               Phase 3               Phase 4               Phase 5             Phase 6
    Systems Hook       HMAC-SHA256 Auth       Parallel DAG Engine    Docker Sandboxing     Cascade Failure       Local Previews &
   (Opening Pitch)    (Webhook Ingestion)    (Readiness Frontier)    (cgroups & Sockets)   (Prerequisite Halting) Architectural Close
```

---

## Phase 1: The 45-Second Systems Hook (0:00 – 0:45)

### Actions
1. Have the browser open at `http://localhost:5001/ci/` showing the MagnusCI Dashboard.
2. Point out the active service status indicators: Express Gateway on port `5001`, BullMQ on Redis `6379`, and PostgreSQL persistence.

### Spoken Narration
> "Most CI/CD pipelines either run commands sequentially on dirty shared hosts where disk space leaks, or rely on heavy cloud orchestrators that take minutes just to provision a runner.
> 
> When engineering MagnusCI, I focused on three core distributed systems problems:
> 
> 1. **How to eliminate pipeline serialization bottlenecks** without introducing complex distributed lock managers.
> 2. **How to securely ingest and verify high-throughput webhooks** without blocking HTTP listeners or exposing side-channel timing leaks.
> 3. **How to execute untrusted user code inside strict resource-capped sandboxes** that leave zero residual state on the host upon completion.
> 
> Let me demonstrate how the engine handles cryptographic webhook authentication, topological parallel scheduling, Docker isolation, and live WebSocket streaming on localhost."

---

## Phase 2: Cryptographic Webhook Ingestion & Timing-Safe HMAC (0:45 – 2:15)

### Actions
1. In the terminal bottom pane, run:
   ```bash
   npm run trigger
   ```
2. Point to the terminal output:
   - Generated signature: `sha256=...` computed using `crypto.createHmac('sha256', secret)`.
   - Gateway returns `HTTP 202 Accepted` in **under 4 milliseconds**.
3. In the browser dashboard, point to the build list: **a new build record immediately appears in `PENDING` state via live WebSocket broadcast**.

### Spoken Narration
> "Notice two critical security decisions in this intake path:
> 
> First, **cryptographic verification happens before JSON deserialization**. The middleware captures the raw incoming byte buffer (`req.rawBody`) directly from the TCP stream. If we parsed JSON first and reserialized it, whitespace or key-ordering variations would break HMAC validation.
> 
> Second, we compare signatures using `crypto.timingSafeEqual` in $O(1)$ constant time. Standard string equality (`===`) exits on the first byte mismatch, which leaks signature bytes through microsecond timing attacks.
> 
> Finally, the gateway does not execute the build synchronously. It inserts a `PENDING` record in PostgreSQL, pushes the payload to a Redis BullMQ queue, and returns an immediate `202 Accepted` in under 4 milliseconds. This decouples web ingress from compute workers and absorbs GitHub webhook bursts effortlessly."

---

## Phase 3: The Parallel DAG Engine & Readiness Frontier (2:15 – 4:00)

### Actions
1. In the browser dashboard, click **"Run"** next to `magnus-ci-demo` (or run `npm run demo` in the terminal).
2. Click on the active build to open the **Build Details Modal**.
3. Point out the live stage execution flow:
   - Stage 1: `setup` runs first.
   - Stage 2 & 3: **`test` and `lint` launch and execute simultaneously in parallel**.
   - Stage 4: `package` waits until both prerequisites report `SUCCESS`, then executes.
4. Show the live terminal pane: ANSI color codes render in real time with auto-scrolling log streams.

### Spoken Narration
> "MagnusCI represents multi-stage pipelines as a Directed Acyclic Graph (DAG) defined in `magnus-ci.json`.
> 
> Before launching any container, `hasCycle()` runs a Depth-First Search with an active recursion stack. If a developer accidentally writes a circular dependency—like stage A needing B and B needing A—it is rejected in $O(V + E)$ time before consuming CPU or RAM.
> 
> Most simple runners use static topological sorting like Kahn's algorithm, which enforces artificial level barriers. Instead, our scheduler implements a **dynamic readiness frontier**:
> 
> As stages run asynchronously, `executeDAG()` listens on an active `Promise.race()` loop. The exact millisecond an upstream stage resolves, the engine scans the dependency graph and dispatches every unblocked descendant concurrently. Notice how `test` and `lint` executed in parallel without any manual thread coordination."

---

## Phase 4: Docker Sandboxing, Cgroups & Live Telemetry (4:00 – 5:30)

### Actions
1. In the build modal, switch to the **"Raw Logs"** or inspect the step logs for `test`.
2. Point out the sandbox execution metadata:
   - `Allocated isolated build workspace: /tmp/magnus-builds/...`
   - Memory cgroup limit: `2048 MB (2GB)`
   - CPU throttle quota: `1.0 CPU`
   - Non-root execution context.
3. Show the background terminal log: the worker telemetry poller outputs CPU and RAM utilization every 2 seconds.

### Spoken Narration
> "Security is enforced at the container runtime boundary:
> 
> 1. **Docker Socket Exclusion:** User build containers are strictly prohibited from mounting `/var/run/docker.sock`. Only the trusted background worker daemon communicates with Docker Engine. Mounting the host socket inside a build container would give arbitrary user code root control over the host.
> 2. **Cgroups Resource Envelopes:** Every stage container is clamped with a 2GB RAM ceiling (`Memory: 2147483648`) and a 1-core CPU throttle (`CpuQuota: 100000`). If a test script leaks memory or triggers a fork bomb, the kernel OOM killer terminates that container namespace without degrading the host machine.
> 3. **Live Streaming Bridge:** To avoid overloading PostgreSQL with thousands of row writes per second during verbose builds, the worker streams log diffs to a Redis Pub/Sub channel (`magnus:build-log`). The Express gateway subscribes and pushes chunks directly into Socket.IO rooms. Logs are flushed to durable PostgreSQL storage on a throttled 1-second debounced interval."

---

## Phase 5: The Climax — Cascade Failure & Stage Skipping (5:30 – 6:45)

*(This demonstrates sound failure-domain isolation and pipeline correctness under errors.)*

### Actions
1. Close the modal and return to the terminal bottom pane.
2. Trigger the failure demo:
   ```bash
   npm run demo:fail
   ```
3. Open the newly queued build in the browser dashboard.
4. Watch the pipeline unfold live:
   - `setup` completes with `[SUCCESS]`.
   - `test` deliberately fails with `exit 1` and marks status `FAILED`.
   - `lint` is on an independent branch: **it continues running and finishes `SUCCESS`**.
   - `package` requires `test`: **it is halted immediately and logged as `[SKIPPED]`**.
   - The overall build terminates with status `FAILED`.

### Spoken Narration
> "This is a critical pipeline correctness guarantee:
> 
> When `test` failed with non-zero exit code 1, the engine did not crash or abort unrelated tasks. `lint` had already met its prerequisites, so it continued executing to completion.
> 
> However, because `package` requires both `test` AND `lint`, its readiness condition evaluated to false. The DAG engine halted its execution branch, tagged it as skipped, and transitioned the overall build to `FAILED`.
> 
> In BullMQ, notice how the job worker handled the failure cleanly: the BullMQ job itself completed its lifecycle routines—flushing ANSI failure logs and cleaning up ephemeral scratch directories—while accurately recording the pipeline status as `FAILED` in the database."

---

## Phase 6: Local Previews, Artifacts & Architectural Close (6:45 – 8:00)

### Actions
1. In the dashboard, click on the **first successful build** (from Phase 3).
2. Point to the **"Artifacts & Live Preview"** section:
   - Click the **"Live Preview"** link: browser opens `http://localhost:5001/preview/<buildId>/` displaying the generated HTML output.
   - Click the downloadable artifact: `demo-output.tar.gz`.
3. Conclude the presentation.

### Spoken Narration
> "In the post-build phase, MagnusCI automatically harvests build outputs:
> 
> If a pipeline produces web assets, `previewService` detects the output directory (`dist/`, `build/`) and mounts it to an isolated preview route (`/preview/:buildId/`). Developers and reviewers can inspect running UI artifacts immediately on localhost without pulling the branch or running a dev server.
> 
> To summarize the core architectural trade-offs:
> 
> 1. **Asynchronous Decoupling vs. Synchronous Execution:** We traded instant webhook responses for decoupled BullMQ queue processing, preventing ingress denial-of-service under burst traffic.
> 2. **Dynamic Readiness Frontier vs. Static Topological Queues:** We traded simple level barriers for `Promise.race()` dynamic dispatch, maximizing multi-core concurrency across stages with variable runtimes.
> 3. **Disposable Scratch Workspaces vs. Persistent Runners:** We traded brief container spin-up overhead for 100% clean host isolation, ensuring zero leaked processes, dirty caches, or disk bloat.
> 
> I am happy to dive deeper into the DAG algorithms, container isolation boundaries, or database persistence design."

---

## The 5 Interviewer "Trap Cards" & Winning Responses

### Question 1: *"Why did you use BullMQ and Redis instead of a message broker like Apache Kafka or RabbitMQ?"*
> **Answer:** *"For a CI/CD build engine, jobs require state machine transitions (`waiting` $\to$ `active` $\to$ `completed` / `failed`), heartbeat leases for stalled worker detection, and priority queueing. Kafka is an append-only distributed commit log optimized for sequential event streaming and high-throughput analytical ingestion; implementing per-job worker acknowledgment, lock renewal, and random job deletion in Kafka requires complex custom offset management. BullMQ on Redis provides atomic Lua scripts for job claiming, automatic worker crash recovery via stall intervals, and built-in pub/sub with sub-millisecond dispatch latency."*

---

### Question 2: *"Why did you choose a dynamic readiness frontier with `Promise.race()` over standard Kahn's algorithm?"*
> **Answer:** *"Kahn's algorithm produces a static linear or layered topological ordering (e.g., Level 1, then Level 2). In real CI/CD pipelines, stages have wildly variable runtimes—a lint stage might finish in 2 seconds while a test stage takes 45 seconds. Level-based barriers force fast stages to wait for the slowest stage in the same tier before proceeding. By evaluating a dynamic readiness frontier with `Promise.race()`, the moment any stage completes, its downstream dependents are checked. If their individual prerequisites are satisfied, they launch immediately, minimizing idle CPU time."*

---

### Question 3: *"How do you prevent side-channel timing attacks during webhook verification?"*
> **Answer:** *"Standard JavaScript string equality operators (`===` or `==`) return `false` as soon as the first non-matching character is evaluated. An attacker sending thousands of forged signatures can measure response time variations down to the nanosecond to infer matching characters byte-by-byte. We mitigate this by using Node's native `crypto.timingSafeEqual()`, which compares the underlying memory buffers in constant time regardless of where or whether a mismatch occurs."*

---

### Question 4: *"If untrusted code runs inside a stage, what prevents it from compromising the host or escaping the container?"*
> **Answer:** *"We enforce isolation across four distinct layers:
> 1. **Socket Isolation:** The host `/var/run/docker.sock` is never mounted into user containers.
> 2. **Linux Cgroups:** Memory is hard-capped at 2GB (`memory.max`) and CPU quota is restricted to 100% of 1 core (`cpu.max`), preventing host starvation.
> 3. **Filesystem Boundaries:** The container only receives a bind mount of its dedicated ephemeral scratch directory (`/tmp/magnus-builds/...`), leaving the host root filesystem inaccessible.
> 4. **Process Constraints:** Containers execute under non-root users with dropped Linux capabilities (`CAP_SYS_ADMIN` excluded)."*

---

### Question 5: *"What happens if the background worker process crashes midway through executing a build?"*
> **Answer:** *"BullMQ maintains active worker leases in Redis with periodic heartbeats. If the worker process is killed or panics, its lock expires after the stall interval. BullMQ detects the stalled job and either re-enqueues it or routes it to a failed handler. Furthermore, during local startup (`start.sh`), the engine executes a database reconciliation query: any builds previously stuck in `PENDING` or `RUNNING` from an ungraceful shutdown are transitioned to `FAILED` with timestamps updated, preventing zombie builds from polluting the dashboard."*

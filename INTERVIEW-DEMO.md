# MagnusCI — Interview Demo Playbook

**Project:** MagnusCI — Container-Native CI/CD Automation Engine  
**Target Local URL:** `http://localhost:5001/ci/` (Dev HMR: `http://localhost:5173/ci/`)  
**Default Mode:** `DEMO_LIGHT=true` with `ENABLE_DOCKER=true` (local Docker containers + clean UI; tarball cache, container telemetry polling, and GitHub OAuth disabled)

---

## 3-Step Interview-Day Launch

1. **Run the anti-fumble preflight check:**
   ```bash
   npm run demo:check
   ```
   Verifies Node.js, `backend/.env`, `node_modules`, PostgreSQL (`5432`), Redis (`6379`), Docker daemon + `alpine:latest`, port availability (`5001`, `5173`), and seeds the local demo user & `magnus-ci-demo` repository.

2. **Start the full local stack (clears stale ports if needed):**
   ```bash
   npm run demo
   ```
   Runs `scripts/interview-preflight.sh --fix-ports --start`, builds the frontend, and launches the Express/Socket.IO gateway (`127.0.0.1:5001`), BullMQ worker, and Vite dev server (`127.0.0.1:5173`).

3. **Open the dashboard & run the walkthrough:**
   - Open `http://localhost:5001/ci/` and click **"Interviewer Demo Access"**.
   - Click **Run** on `magnus-ci-demo` (or run `npm run demo:run` / `npm run demo:fail` / `npm run trigger` in a second terminal).

---

## 3–5 Minute Walkthrough Flow

1. **Systems Hook (0:00 – 0:45):** Point out the `Demo Light` and `DB Online` indicators in the header, plus the 4-stage DAG (`setup` → parallel `test` + `lint` → `package`) in [demo/magnus-ci.json](demo/magnus-ci.json).
2. **Signed Webhook Ingress (0:45 – 1:45):** Run `npm run trigger`. Show the `X-Hub-Signature-256` HMAC-SHA256 verification on `req.rawBody` via `crypto.timingSafeEqual()`, `HTTP 202 Accepted` queueing to BullMQ, and instant `PENDING` row appearance in the UI.
3. **Parallel DAG + Docker Sandboxing + Live Logs (1:45 – 3:15):** Click **Run** on `magnus-ci-demo` and open the build modal. Show `test` and `lint` running concurrently in isolated `alpine:latest` containers (2GB RAM, 1 CPU quota, `/tmp` workspace bind) while Redis Pub/Sub streams ANSI logs to Socket.IO.
4. **Cascade Failure & Branch Isolation (3:15 – 4:15):** Run `npm run demo:fail`. `setup` passes, `test` exits `1` (`FAILED`), independent `lint` finishes `SUCCESS`, and `package` (which needs both `test` and `lint`) is marked `SKIPPED`.
5. **Local Preview & Artifacts (4:15 – 5:00):** Open the passing build's modal and show the harvested `demo-output.tar.gz` artifact and `/preview/<buildId>/` static preview route.

---

## Contingency Table

| Failure / Glitch | Fast Recovery |
| :--- | :--- |
| **Port `5001` or `5173` already in use** | Run `npm run demo` (`--fix-ports` terminates stale listeners on `5001`/`5173` before launching). |
| **Docker Desktop is stopped or `alpine:latest` missing** | Either start Docker Desktop (`docker pull alpine:latest`), or run with `ENABLE_DOCKER=false npm start` to use the local `/bin/sh` process sandbox fallback. |
| **PostgreSQL (`5432`) not accepting connections** | Start PostgreSQL (`brew services start postgresql@14` or Postgres.app) and re-run `npm run demo:check`. |
| **Redis (`6379`) not responding to `PING`** | Start Redis (`brew services start redis`) and re-run `npm run demo:check`. |
| **`npm run trigger` fails with missing webhook secret** | Ensure `GITHUB_WEBHOOK_SECRET` is set in `backend/.env` (copied from `backend/.env.example`). |
| **Need full production-like flags (cache + OAuth + metrics chart)** | Launch with `DEMO_LIGHT=false npm start`. |

---

## Interviewer Q&A

1. **Why BullMQ + Redis instead of Kafka or RabbitMQ?**  
   Build jobs need per-job state transitions (`waiting` → `active` → `completed`/`failed`), heartbeat leases for stalled-worker detection, and sub-millisecond pub/sub. BullMQ handles atomic job claiming via Lua scripts and crash recovery out of the box without Kafka's consumer-offset overhead.
2. **Why a `Promise.race()` readiness frontier instead of Kahn's level-by-level algorithm?**  
   Static level barriers force fast stages (e.g. 2s lint) to wait for the slowest stage in the same tier (e.g. 45s tests). `executeDAG()` in [backend/src/utils/dag.js](backend/src/utils/dag.js) re-evaluates unblocked descendants the moment any stage resolves, while `hasCycle()` validates the graph in $O(V + E)$ DFS before launch.
3. **How do you prevent timing side-channel attacks on webhooks?**  
   [webhookSignature.js](backend/src/middleware/webhookSignature.js) captures `req.rawBody` before JSON parsing (preventing whitespace/key-order mismatches) and compares the SHA-256 HMAC digest using `crypto.timingSafeEqual()` in constant time, failing closed with `500` if `GITHUB_WEBHOOK_SECRET` is unset.
4. **How are build stages isolated from the host?**  
   Each container mounts only its ephemeral workspace directory (never `/var/run/docker.sock`) and is clamped via Docker `HostConfig` to `2GB` memory and `1` CPU (`CpuQuota: 100000`, `CpuPeriod: 100000`), with a 5-minute stage timeout and automatic workspace cleanup.
5. **How do live logs scale without hammering PostgreSQL?**  
   The worker publishes incremental log diffs to Redis Pub/Sub (`magnus:build-log`), which the Express/Socket.IO gateway forwards to `build-<id>` rooms, while PostgreSQL writes in `build_logs` are throttled to a 1-second interval.

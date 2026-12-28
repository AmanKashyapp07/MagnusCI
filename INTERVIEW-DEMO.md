# MagnusCI — Interview Demo Playbook (`4:00` Cut)

**Candidate:** Aman Kashyap  
**Project:** MagnusCI — Containerized CI/CD Automation Engine  
**Authoritative Demo URL:** `http://localhost:5001/ci/` *(use this single URL — do not juggle Vite `:5173` during the demo)*  
**Mode:** `DEMO_LIGHT=true` with `ENABLE_DOCKER=true` (local `alpine:latest` containers)  
**Target Duration:** **4 minutes** (combined with NexusIDE: **10 minutes total**)

---

## 1. T-15 Min Pre-Flight & Screen-Share Checklist

Do this **15 minutes before** the call — never 2 minutes before.

1. **Services up:** Start Docker Desktop (`alpine:latest` pulled), PostgreSQL (`:5432`), and Redis (`:6379`).
2. **Clean reset & launch (setup only):**
   ```bash
   npm run demo:check   # verifies Node, .env, PG, Redis, Docker + alpine:latest, seeds magnus-ci-demo
   npm run demo         # runs interview-preflight.sh --fix-ports --start (builds UI, starts :5001 + worker)
   ```
   *(Never run `--fix-ports` live in front of the interviewer — it terminates stale listeners and is setup-only.)*
3. **Open ONE browser tab:** `http://localhost:5001/ci/` → click **"Interviewer Demo Access"**. (125% zoom.)
4. **Open ONE clean terminal tab** positioned beside/below the browser, already `cd`'d to `Magnus-CI`, ready for `npm run trigger` and `npm run demo:fail`.
5. **Keep fallback ready in a hidden tab/window:**
   - Recorded backup video of this exact 4-minute flow.
   - [diagrams/magnus-p-final.excalidraw](file:///Users/amankashyap/Documents/Nexus-IDE/diagrams/magnus-p-final.excalidraw) and [diagrams/magnus-n.excalidraw](file:///Users/amankashyap/Documents/Nexus-IDE/diagrams/magnus-n.excalidraw) ready if live Docker/DB stalls.
6. **Screen-share hygiene:** Do Not Disturb **ON**, charger plugged in, audio checked. Close `.env` files, personal tabs, secrets, and clear terminal history.
7. **Rehearsal note:** Confirm in rehearsal that `setup` (`sleep 1`) → parallel `test` + `lint` (`sleep 2` each) → `package` in [demo/magnus-ci.json](file:///Users/amankashyap/Documents/Magnus-CI/demo/magnus-ci.json) displays overlap clearly with timestamps/stage status in your UI.

---

## 2. The 4-Minute Core Timeline

```
0:00 ──── 0:40 ──── 1:35 ──── 2:40 ──── 3:40 ──── 4:00
 Hook &   Signed    Parallel  Cascade   Honest Gap
 4-Stage  Local     DAG &     Failure   & Closing
 DAG      Trigger   Live Logs Run       Bridge
```

---

### Phase 1: Hook & 4-Stage DAG (0:00 – 0:40)

**State on screen:** Dashboard already open on `http://localhost:5001/ci/` showing `magnus-ci-demo` and the `Demo Light` / `DB Online` header indicators.

**Spoken Narration**
> "MagnusCI is a self-hosted, containerized CI/CD engine written in plain JavaScript. The core idea is decoupling build acceptance from execution: HTTP requests verify and enqueue immediately, while a BullMQ worker runs DAG stages inside disposable Docker containers.
>
> This demo pipeline has four stages: `setup` prepares a fixture, then `test` and `lint` fan out in parallel, and `package` waits for both."

---

### Phase 2: Locally Signed Trigger — Single Main Build (0:40 – 1:35)

*(Follow **this exact build** end-to-end. Do **not** click **Run** to create a competing second build under `worker.js` `concurrency: 1`.)*

**Actions**
1. In the clean terminal, run:
   ```bash
   npm run trigger
   ```
2. Point out the terminal response (`HTTP 202 Accepted`) and immediately focus on the new `PENDING` build appearing in the dashboard.

**Spoken Narration**
> "`npm run trigger` sends a **locally signed payload simulating a GitHub webhook** — with `X-Hub-Signature-256` and `X-GitHub-Delivery`. Express buffers `req.rawBody` before JSON parsing, verifies HMAC-SHA256 using `crypto.timingSafeEqual()` (failing closed with 500 if the secret is missing; 2.92 µs median locally), deduplicates the delivery ID against a partial unique index in PostgreSQL, saves a `PENDING` build, enqueues to BullMQ, and returns `HTTP 202`."

---

### Phase 3: Parallel DAG, Docker Stages & Live Logs (1:35 – 2:40)

**Actions**
1. Click the build created by `npm run trigger` to open its live build modal.
2. Watch `setup` (~1s) finish, then point out `test` (~2s) and `lint` (~2s) running **concurrently** with live ANSI logs streaming, followed by `package`.

**Spoken Narration**
> "The live worker defaults to `concurrency: 1` to protect host RAM during real Docker builds, and claims the row atomically with `UPDATE builds SET status='RUNNING' WHERE id=$1 AND status='PENDING'`.
>
> Before running, `hasCycle()` checks the graph with `O(V+E)` DFS. Then a `Promise.race()` readiness frontier launches ready stages immediately instead of waiting on a static Kahn level barrier — cutting uneven simulated DAG latency by 17.1% (`122.47 → 101.16 ms`, `n=30`).
>
> Each stage runs in a fresh disposable `alpine:latest` container capped at 2 GB RAM, 1 CPU, 512 PIDs, and a 300s timeout with `no-new-privileges` and no Docker socket. Logs stream as 1-second diffs over Redis Pub/Sub to JWT-authorized, owner-checked Socket.IO rooms (`19,647 chunks/s` single-client loopback; `132.6K` client deliveries/s across 20 mock WS clients)."

---

### Phase 4: Cascade Failure & Branch Isolation (2:40 – 3:40)

**Actions**
1. Wait until the first build finishes, then run:
   ```bash
   npm run demo:fail
   ```
2. Open the failing build modal and point out the final stage statuses:
   - `setup` → **`SUCCESS`**
   - `test` → **`FAILED`** (exit `1`)
   - `lint` → **`SUCCESS`** (independent branch still completes)
   - `package` → **`SKIPPED`** (blocked because it needs both `test` and `lint`)

**Spoken Narration**
> "Here `test` fails deliberately. Because `lint` is independent and the worker runs with `cancelOnFailure = false`, `lint` finishes cleanly as `SUCCESS`, while `package` — which depends on both `test` and `lint` — is marked `SKIPPED` instead of wasting container time."

---

### Phase 5: Honest Gaps & Closing Bridge (3:40 – 4:00)

**Spoken Narration**
> "To be transparent about v1 boundaries: this is plain JavaScript with no K3s runtime in `backend/src/` — stages run via `dockerode` directly. Containers still run as root without `CapDrop` or `--network=none`, and the `/bin/sh` fallback is **not** isolated. BullMQ retries, backoff, DLQ, a transactional outbox, and automatic stale-`RUNNING` recovery are also not wired yet, and `logStreamer` currently overwrites the full `build_logs` string every second (`O(N²)` on long builds).
>
> If we separate what's benchmarked: BullMQ mock throughput is `1,348 jobs/s` at `c=8` (`5 ms` mocks), simulated 4-stage speedup is `3.97×`, and real 4-container `alpine:latest` throughput is `2.72×` median (`n=5`). Happy to dive into the HMAC middleware, DAG scheduler, or failure modes."

---

## 3. The 30-Second Abort Rule

If **any** step stalls or fails for more than **30 seconds**:
1. Stop debugging live on camera.
2. Say: *"Rather than debug local Docker/Redis live, let me walk through the recorded clip / architecture diagram."*
3. Switch to the pre-opened recording or [diagrams/magnus-p-final.excalidraw](file:///Users/amankashyap/Documents/Nexus-IDE/diagrams/magnus-p-final.excalidraw).

---

## 4. Safe Contingency Table

| Issue | Recovery (Setup-Safe) |
| :--- | :--- |
| Pre-interview port conflict (`:5001`) | Run `npm run demo` during **T-15 setup**. Do **not** auto-kill ports live. |
| Docker daemon stopped / `alpine:latest` missing | Start Docker Desktop before the call. If you ever run `ENABLE_DOCKER=false`, **explicitly state** it uses an unisolated `/bin/sh` fallback with host env and no timeout. |
| PostgreSQL (`5432`) or Redis (`6379`) down | Start the service before the call and verify with `npm run demo:check`. Live during call: switch to recording after 30s. |
| `npm run trigger` fails with missing secret | Confirm `GITHUB_WEBHOOK_SECRET` is set in `backend/.env` during T-15 check. |

---

## 5. Combined 10-Minute Bridge (Both Projects)

1. **NexusIDE (`6:00`):** Run [Nexus-IDE/INTERVIEW-DEMO.md](file:///Users/amankashyap/Documents/Nexus-IDE/INTERVIEW-DEMO.md).
2. **MagnusCI (`4:00`):** Run Phases 1–5 above on `http://localhost:5001/ci/`.
3. **Close:** *Problem → Decision → Tradeoff → Dec 27 Verified Evidence → Honest Gap.*

---

## 6. Optional Appendix (Only If Asked & Rehearsed Clean)

- **Artifacts & Static Preview:** Open the passing build modal and show `demo-output.tar.gz` plus the `/preview/<buildId>/` route. *(Keep out of the 4-minute core cut unless verified clean in both rehearsals.)*

---

## 7. Quick Trap Q&A (Synced with `p2.md`)

1. **Why BullMQ + Redis instead of Kafka or RabbitMQ?** Reuses Redis (already needed for Pub/Sub) with much lower operational overhead than Kafka/RabbitMQ for single-host CI/CD. **Honest caveat:** v1 uses default `Queue` settings — retries, backoff, DLQ, transactional outbox, and automatic stale-`RUNNING` recovery are *not* implemented yet.
2. **Why `Promise.race()` readiness frontier over Kahn's level-barrier?** Static barriers stall fast stages behind slow siblings. Readiness frontier launches unblocked dependents immediately (`-17.1%` on uneven simulated DAGs, `n=30`; zero gain on linear/uniform graphs).
3. **Why `worker.js` `c=1` if `M1` reports `c=8`?** `M1` (`1,348 jobs/s`, `-90.24%` wait) benchmarks `5 ms` mock jobs. Real Docker builds share host RAM, so the live worker defaults to `c=1`.
4. **How are containers isolated — and what's missing?** Enforces `2 GB` RAM, `1` CPU, `512` PIDs, `300s` timeout, `no-new-privileges`, and no Docker socket — **but** still runs as root without `CapDrop` or `--network=none`. Never call the `/bin/sh` fallback isolated.
5. **Is K3s running v1 builds?** No — K3s is not in `backend/src/`; v1 uses `dockerode` directly.
6. **How do logs handle reconnects?** Socket.IO checks JWT + build ownership (`build-<id>` room) for live diffs. Redis Pub/Sub is transient (no replay/sequence IDs), so reconnects hydrate from PostgreSQL `build_logs` + 4s polling fallback.

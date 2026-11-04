# MagnusCI — Local CI/CD Interview Demo

MagnusCI demonstrates a signed webhook → asynchronous build queue → dependency-aware pipeline → local execution → logs and results. The API, worker, PostgreSQL and Redis run on your own computer. The dashboard is at **http://localhost:5001/ci/**.

## Local architecture

```text
Signed webhook simulator / dashboard Run button
             |
             v
Express API (127.0.0.1:5001) ---> PostgreSQL: builds, ownership, log snapshots
             |
             v
BullMQ build queue in local Redis
             |
             v
Background worker -> validate graph -> DFS cycle check -> readiness scheduler
             |                              |
             +------------------------------+-> local Docker stage containers
             |                                  shared temporary workspace
             v
Local artifacts + static preview + final build status
             |
             +-> Redis Pub/Sub -> API Socket.IO -> React dashboard
```

`executeDAG()` dynamically scans for successful prerequisites and uses `Promise.race()` to react to individual stage completions. It does not maintain a Kahn indegree queue. Failed prerequisites block descendants; independent branches continue. Blocked descendants remain `PENDING` internally and are logged as skipped.

Docker stages use 2 GiB memory, one CPU-equivalent quota, and a five-minute container-wait timeout. If Docker is unavailable, the existing worker falls back to a host shell. Use only trusted local pipelines in that mode; it does not have Docker isolation or limits.

## Setup

Use Node **20.19+** (or a compatible newer release), npm, PostgreSQL, Redis, and Docker Desktop/Colima for container execution. Install dependencies once:

```sh
npm --prefix backend ci
npm --prefix frontend ci
cp backend/.env.example backend/.env
```

Set `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` in `backend/.env` for your local database. Create that database if needed; for example, use `createdb ci_cd_engine` with your local PostgreSQL account. Start PostgreSQL and Redis yourself. On a Homebrew installation, the relevant commands may be `brew services start postgresql@14` and `brew services start redis`; use the versions actually installed on your machine.

Host addresses are fixed to `127.0.0.1` in code. Old remote Redis/database hosts, public URLs and frontend redirect URLs are ignored. Default ports are API 5001, Vite 5173, PostgreSQL 5432 and Redis 6379. Keep API port 5001 when using the Vite proxy.

## Run the interview demo

```sh
npm start
```

The launcher initializes the local schema and demo identity, builds the dashboard, and starts API, worker and Vite. It does not drain queues, reset build history, kill unrelated processes or auto-open a browser. If a dashboard port is occupied, stop the process yourself first. Ctrl+C stops the processes launched by this script.

1. Open **http://localhost:5001/ci/**.
2. Click **Interviewer Demo Access**; no GitHub credentials are required.
3. Click **Run** on **magnus-ci-demo**.
4. Open the build to inspect parallel stages, output and status.
5. After package succeeds, inspect `/preview/<buildId>/` and the generated archive in artifacts.

The local demo stages prepare a fixture, check its contents and format in parallel, then generate a real HTML preview and tar archive. They are fixture checks, not MagnusCI application unit tests. The Docker image `alpine:latest` must already be available for an offline Docker demonstration; the first pull needs internet access.

Additional commands, in another terminal:

```sh
npm run demo          # successful local four-stage pipeline
npm run demo:fail     # failing test stage; package is blocked
npm run trigger       # signed push sent to the localhost API
npm test              # service-free regression tests
npm run build:frontend
```

`npm run trigger` uses `GITHUB_WEBHOOK_SECRET` from backend configuration and targets the local demo repository, so the worker stages local files instead of cloning its placeholder URL. Real GitHub webhooks cannot reach ordinary localhost directly; a local signed simulator exercises the same verification/controller path.

## Local scope

The application contains no Kubernetes runner, cloud object-store cache, application hosting Dockerfile, multi-instance Socket.IO adapter, auto-revert, GitHub status/PR write bot or remote webhook management. Existing token values or `autoRevert` settings do not enable removed actions. The dashboard no longer registers a PWA/service worker or caches its bundle for a year; old local registrations are retired on reload.

Registering or removing a repository changes local records only. Public GitHub repositories can still be cloned and built locally when network access is available. Optional GitHub identity login remains in the backend with `read:user` scope and a localhost callback; the demo does not need it.

Existing database history, old previews and local `.env` credentials are not erased. New initialization seeds only the local user/repository, not fabricated test results, logs or resource metrics.

## Important files and checks

- `backend/src/index.js`: loopback API, raw JSON bytes, static files and live-log bridge.
- `backend/src/middleware/webhookSignature.js`: HMAC-SHA256 verification.
- `backend/src/controllers/webhooksController.js`: event → local build → queue.
- `backend/src/queue.js` and `worker.js`: job submission and active execution path.
- `backend/src/utils/dag.js`: DFS, validation and readiness scheduler.
- `backend/src/services/demoWorkspace.js`: local demo fixture staging.
- `backend/test/local-mode.test.js`: service-free checks for local configuration, callbacks, worker success/failure, HMAC and DAG behavior. External dependencies are stubbed in worker checks; these are not Docker/Redis integration tests.

See [the demo walkthrough](demo.md) for a short presentation sequence. Interview preparation files describe the original inspected snapshot where marked; consult their localhost-change note before using old feature claims.

# MagnusCI localhost interview walkthrough

## Before the interview

Install backend/frontend dependencies, configure the local PostgreSQL account in `backend/.env`, create the database, and start local PostgreSQL/Redis. Start Docker and make `alpine:latest` available if presenting container execution without internet. Run `npm test` and `npm run build:frontend`, then `npm start`.

Open **http://localhost:5001/ci/** and select **Interviewer Demo Access**. Initialization adds a `magnus-ci-demo` repository with local fixture execution; no OAuth, public webhook endpoint or remote deployment is required. Old build history is preserved; new builds are distinguishable by their IDs/timestamps.

## Five-minute walkthrough

1. **Explain the flow:** signed event/dashboard → SQL pending build → BullMQ → worker → DAG → local commands → SQL/log stream/static output.
2. **Show success:** click Run on magnus-ci-demo or run `npm run demo`. Open its logs and show setup, overlapping test/lint, then package.
3. **Show real output:** visit `/preview/<buildId>/`; inspect `demo-output.tar.gz` through artifacts. These files are created by the demo package command.
4. **Show dependency failure:** run `npm run demo:fail`. Test exits nonzero; lint can succeed; package never launches and is logged skipped. The build becomes FAILED.
5. **Show webhook verification:** run `npm run trigger`. The CLI signs raw JSON with the configured local secret and posts to `127.0.0.1`; the API returns 202 after queuing a build. Explain why reserializing JSON would break HMAC validation.

## Source navigation for follow-ups

| Topic | Open |
| --- | --- |
| Raw bytes and middleware order | `backend/src/index.js`, `routes/webhooks.js` |
| Signature verification | `middleware/webhookSignature.js` |
| Pending record and enqueue | `controllers/webhooksController.js`, `repositories/webhookRepository.js` |
| Producer and worker | `queue.js`, `worker.js` |
| DFS / readiness / Promise.race | `utils/dag.js` |
| Container limits / timeout / fallback | worker-local `executeStageContainer()` |
| Live output | worker publisher → index subscriber → `frontend/src/hooks/useBuildLogs.js` |
| Local demo fixtures | `demo/magnus-ci.json`, `services/demoWorkspace.js` |

## Accuracy notes

- The scheduler uses DFS for cycle detection and scan/race readiness scheduling, not a Kahn indegree queue.
- Blocked stages stay PENDING internally; skipped is a log/UI description.
- A BullMQ completed job can correspond to a failed build because the processor consumes pipeline errors.
- HMAC authenticates bytes; it does not deduplicate deliveries or ensure exactly-once execution.
- The five-minute timeout covers Docker wait after startup, not the whole pull/create lifecycle.
- Host shell fallback is for trusted local fixtures and does not provide Docker sandboxing.
- Live logs have SQL snapshots and polling fallback; they are not a lossless delivery protocol.
- Local caching still has a `hash` versus `cacheHash` integration defect; do not promise measured warm-build savings.
- Preview metadata is process-local and its TTL lifecycle is incomplete; static files can still be served from shared local disk.
- `npm test` runs actual assertion-based regression checks with stubs; demo fixture output is not application test coverage.

## What has been removed

Cloud/cluster runners, object-store cache helpers, remote GitHub write bots, auto-revert, automatic webhook changes, application hosting image and multi-instance socket adapter are absent. Local builds do not publish, deploy or push to a remote branch. Optional GitHub login and public repository cloning remain network-dependent reads used only when deliberately configured/selected.

Stop the launcher with Ctrl+C when finished. It stops its own processes and preserves build history and queued jobs.

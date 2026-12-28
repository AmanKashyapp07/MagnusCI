# Security Policy

## Reporting a Vulnerability

If you find a security issue in MagnusCI, please report it privately rather than opening a public issue. Open a GitHub Security Advisory on this repository or reach out directly via the maintainer's GitHub profile (`@AmanKashyapp07`).

## Supported Scope & Known v1 Limitations

MagnusCI v1 is a self-hosted, local-first CI/CD engine — **not** hardened for hostile public multi-tenant execution.

**Implemented protections:**
- Fail-closed raw-body HMAC-SHA256 webhook verification (`crypto.timingSafeEqual()`, `500` if secret missing, `401` on invalid signature).
- Replay deduplication via `X-GitHub-Delivery` backed by a PostgreSQL partial unique index.
- Docker path excludes `/var/run/docker.sock` and applies `2 GB` RAM, `1` CPU, `512` PIDs, `300s` timeout, and `no-new-privileges`.
- JWT handshake auth and repository-owner checks on Socket.IO `build-<id>` log rooms.

**Known v1 limitations:**
- Containers run as `root` with default bridge networking and no `CapDrop: ['ALL']`.
- The `/bin/sh` local fallback (used when Docker is unavailable or `ENABLE_DOCKER=false`) inherits host `process.env` and has no execution timeout.
- OAuth `access_token` is stored in plaintext in PostgreSQL.
- `/artifacts` and `/preview/:buildId` static routes currently serve files without auth middleware, and no Express rate-limiter middleware is mounted.

Hardening roadmap: non-root `CapDrop ALL` containers or K3s/Firecracker runners, encrypted tokens, signed URLs / auth on artifacts & previews, webhook rate limiting, and secret rotation.

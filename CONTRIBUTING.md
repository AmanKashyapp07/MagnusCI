# Contributing

Thanks for checking out MagnusCI!

## Local Setup
1. Start local prerequisites (`Docker`, `Redis`, `PostgreSQL`).
2. Run preflight: `bash scripts/interview-preflight.sh`
3. Start the stack: `bash scripts/dev.sh`

## Running Tests & Checks
- **Backend regression:** `npm test`
- **Full pyramid:** `bash scripts/test.sh`
- **Benchmarks:** `./scripts/benchmark-update.sh`

## Pull Requests
1. Create a focused branch from `main`.
2. Keep diffs minimal and follow `kebab-case.test.*` naming for new tests.
3. Paste exact test output in the PR template and ensure no secrets or `.env` files are committed.

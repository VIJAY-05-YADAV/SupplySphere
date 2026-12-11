# Local verification record

Executed in the artifact workspace on 2026-12-11:

- `node --check services/api/src/server.js` — passed (syntax check).
- `cd services/api && npm test` — 2 passed, 0 failed (domain calculation tests).
- `cd services/planning && pytest -q` — 3 passed, 0 failed (FastAPI MRP and health tests).

Not executed in this workspace:

- Docker Compose build/start and PostgreSQL integration tests: Docker CLI is not installed in the build workspace.
- Next.js production build: dependency installation timed out in the isolated build workspace, so Next.js dependencies were not available for a production compile.
- Live browser, Playwright, external provider, cloud HTTPS and backup/restore tests.

Run these checks in the target environment using the commands in README.md. Do not treat the local unit test results as proof of production readiness.

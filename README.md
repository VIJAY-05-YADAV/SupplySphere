# SupplySphere — Manufacturing & Supply Chain Operations Platform

A runnable educational full-stack implementation for **PROJECT 15 – SupplySphere** (Orion LMS handbook, v1.0). It covers supplier procurement, purchasing, goods receipt, warehouse inventory, BOM-driven production planning, work orders, material reservations, production batches, quality inspection, dispatch, MRP, analytics, integrations, tests, containers and CI.

> **Scope honesty:** This is a complete local demonstration baseline with working core flows and seeded synthetic data. Analytics report endpoints currently return clearly-labelled synthetic demonstration metrics; supplier/shipping integrations are sandbox-ready seams, not live third-party integrations. Barcode lookup is supported through SKU/scan API rather than a device-specific camera SDK. Cloud DNS/HTTPS, real supplier credentials, and production backup destinations must be configured by the deployer.

## Start the whole stack

Requirements: Docker Desktop (or Docker Engine + Compose v2), 4 GB free RAM, ports 3000, 4000, 5432, 6379 and 8000 available.

```bash
# from the repository root
cp .env.example .env
docker compose up --build
```

Open:
- Web application: http://localhost:3000
- Express API health: http://localhost:4000/health
- Express API base: http://localhost:4000/api/v1
- FastAPI docs: http://localhost:8000/docs
- FastAPI OpenAPI: http://localhost:8000/openapi.json
- Express API OpenAPI contract: `docs/openapi.yaml`
- Postman collection: `postman/SupplySphere.postman_collection.json`

Demo accounts (password for all: `Supply@123`):

| Role | Email |
|---|---|
| Administrator | admin@supplysphere.local |
| Procurement | procurement@supplysphere.local |
| Warehouse | warehouse@supplysphere.local |
| Planner | planner@supplysphere.local |
| Quality | quality@supplysphere.local |
| Finance | finance@supplysphere.local |

The API seeds demo users, suppliers, warehouses, materials, BOM and a sample purchase/work order after PostgreSQL becomes ready. Use synthetic data only.

Quick launch scripts are included: `./start.sh` (macOS/Linux) or `start.bat` (Windows). Stop services: `docker compose down`. Reset local database and seed data: `docker compose down -v` then `docker compose up --build` (this permanently removes the local database volume).

## Main workflows

1. Sign in as Procurement/Admin and review suppliers and purchase orders. Create suppliers/items/warehouses from their modules.
2. Sign in as Warehouse and receive an approved PO using `POST /api/v1/purchase-orders/{id}/receive` with a unique idempotency key. Stock and ledger changes commit together.
3. Sign in as Planner. Create a work order for a product with a BOM. Reserve materials; row-level locks prevent concurrent over-allocation. Release the order, then complete production to consume reserved components and create a batch.
4. Sign in as Quality. Inspect the batch. A passed inspection posts finished goods into the finished-goods warehouse once; failed/hold outcomes keep the work order on quality hold.
5. Sign in as Warehouse. Dispatch is allowed only for a ready dispatch whose batch passed quality inspection.
6. Use `POST /api/v1/planning/mrp` for MRP calculations and `GET /api/v1/analytics/{report}` for operations reports.

### Example MRP request

```json
{
  "product_sku": "FG-PUMP",
  "planned_quantity": 50,
  "safety_stock": 10,
  "materials": [
    {"sku":"RM-STEEL","per_unit":2,"on_hand":1200,"reserved":100,"incoming":50,"reorder_point":100,"lead_time_days":4},
    {"sku":"RM-BOLT","per_unit":4,"on_hand":6000,"reserved":300,"incoming":0,"reorder_point":500,"lead_time_days":3}
  ]
}
```

## API essentials

All protected endpoints use `Authorization: Bearer <token>`. Login: `POST /api/v1/auth/login`. Standard response shape is `{data: ...}`; errors are `{error:{code,message},requestId}`. Collections accept `limit` and `offset` (max 200). Every request receives an `x-request-id` for support correlation.

| Area | Endpoints |
|---|---|
| Auth/dashboard | `POST /auth/login`, `GET /auth/me`, `GET /dashboard` |
| Master data | `GET/POST /suppliers`, `/items`, `/warehouses` |
| Procurement | `GET/POST /purchaseOrders`, `GET/POST /purchase-orders/:id/lines`, `POST /purchase-orders/:id/approve`, `POST /purchase-orders/:id/receive` |
| Inventory | `GET /inventory`, `GET /ledger`, `GET /scan/:sku`, `POST /import/items`, `GET /export/items.csv` |
| Production | `GET/POST /workOrders`, `POST /work-orders/:id/reserve`, `POST /work-orders/:id/release`, `POST /work-orders/:id/complete` |
| Quality | `GET/POST /batches`, `GET/POST /inspections`, `POST /batches/:id/inspect` |
| Dispatch | `GET/POST /dispatches`, `POST /dispatches/:id/dispatch` |
| Planning/analytics | `POST /planning/mrp`, `GET /analytics/:report` |

Role checks are enforced in the API, not the browser. Important stock mutations use PostgreSQL transactions and `SELECT ... FOR UPDATE`. Goods receipts and ledger movements have unique idempotency keys. Audit events are stored in `audit_logs`.

## Architecture

```mermaid
flowchart LR
  U[Next.js App Router UI] -->|JWT REST| E[Express Business API]
  E --> P[(PostgreSQL System of Record)]
  E --> R[(Redis Cache / Job-ready broker)]
  E --> F[FastAPI MRP & Analytics]
  F --> E
```

- **Next.js** owns presentation, role-aware navigation, forms, responsive dashboard and API calls.
- **Express** owns users, suppliers, POs, receipts, stock ledger, BOM, work orders, reservations, batches, inspections, dispatch and audit records.
- **PostgreSQL** is the only authoritative business data store. Schema constraints, indexes and transactional workflows are in `services/api/db/schema.sql`.
- **FastAPI** owns stateless MRP calculation and bounded analytics endpoints. It does not duplicate authoritative inventory data.
- **Redis** is included and health-checked for the async/cache extension point. The core transaction flows are synchronous to preserve atomicity; no background worker is falsely represented as active.

## Tests and quality

```bash
# API unit tests
cd services/api && npm install && npm test

# Python service tests
cd ../planning && python -m venv .venv
# Windows: .venv\\Scripts\\activate | macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
pytest -q

# Frontend production build
cd ../../apps/web && npm install && npm run build
```

GitHub Actions runs API tests, Python tests and frontend build on pushes and pull requests. Add Playwright browser flows and real database concurrency integration tests before a production release.

## Operations and security

- Change `JWT_SECRET` and `POSTGRES_PASSWORD` in `.env` before sharing or deploying. Never commit `.env`.
- Local HTTP is for development only. Production requires HTTPS/reverse proxy, secure cookie/token policy, managed secrets, private database networking, rate-limit tuning, monitoring, backup/restore drills and migration orchestration.
- Use synthetic data and sandbox providers. Do not enter real payment, identity, medical or payroll information.
- `docker compose` persists PostgreSQL in the `pgdata` volume. Back up with `scripts/backup.sh` and restore with `scripts/restore.sh backups/file.dump`; validate restores in a separate environment. Example reverse proxy configuration is in `deploy/nginx.conf.example`.
- API and FastAPI health endpoints: `/health`; API readiness: `/ready`.

## Handbook assessment coverage

| Assessment | Implementation evidence |
|---|---|
| 01 Manufacturing frontend | Next.js operations dashboard and module screens for procurement, suppliers, warehouse, work orders, quality, dispatch and analytics |
| 02 Backend APIs | Express REST endpoints for core business entities and workflows |
| 03 Supply chain database | PostgreSQL schema, constraints, ledger, BOM, batches, indexes and transactions |
| 04 Industrial authorization | JWT, role allow-lists, server-side authorization, audit log; production plant/department scoping is an extension point |
| 05 Python MRP | Validated FastAPI MRP calculation with shortages, reorder point and lead-time output |
| 06 FastAPI analytics | Supplier performance, inventory aging, yield, fulfillment and downtime endpoints (synthetic metrics marked) |
| 07 Production workflow engine | BOM material reservation, release, consumption, batch creation, quality hold/pass and finished-goods receipt |
| 08 Supply chain integrations | CSV export/import endpoint, supplier/shipping sandbox integration boundary, and keyboard-wedge barcode/SKU lookup |
| 09 Docker stack | Web, Express, FastAPI, PostgreSQL and Redis compose services with health checks and persistent database |
| 10 Git governance | GitHub-ready repository structure; branch protections/reviews must be enabled in repository settings |
| 11 CI/CD | GitHub Actions tests and frontend build; deployment workflow requires environment-specific secrets/approval |
| 12 Inventory/production testing | MRP, validation and domain arithmetic tests; expand with DB-backed concurrency and full browser tests |
| 13 API documentation | This API reference, FastAPI OpenAPI and Postman collection |
| 14 Deployment | Deployment checklist and compose production-like baseline; DNS/HTTPS/cloud deployment is environment-specific |
| 15 Incident simulation | Audit trail, request IDs, health checks, idempotency and regression-test foundation; incident runbook below |

## Incident runbook (assessment 15)

1. Capture request ID, timestamp and affected PO/work order/batch identifiers.
2. Check `/health`, `/ready`, container logs and PostgreSQL connectivity.
3. Inspect `inventory_ledger`, `stock`, `material_reservations`, `goods_receipts` and `audit_logs` before making corrections.
4. Reproduce with synthetic records; never directly overwrite stock without an auditable ledger adjustment workflow.
5. Add a regression test for the exact failure and verify transaction rollback/idempotency behavior.
6. Restore from a tested backup only when data integrity cannot be recovered safely; record root cause and prevention.

## Known limitations (not hidden)

- Supplier scorecards and analytics use synthetic fixtures until live aggregates are wired to PostgreSQL.
- No external ERP, shipping carrier, email/SMS, barcode camera SDK or EDI provider credentials are bundled.
- No cloud deployment, DNS, HTTPS certificate, managed backup or monitoring account can be provisioned from this source package alone.
- The included test suite is a starting automated suite; run the complete live database and browser acceptance tests in your target environment.

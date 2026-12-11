# Architecture and data ownership

| Service | Owns | Does not own |
|---|---|---|
| Next.js | UI state, forms, navigation | Authorization decisions or business truth |
| Express | Identity, suppliers, purchasing, stock, BOM, production, quality, dispatch, audit | MRP optimization/analytics computation |
| PostgreSQL | Durable system of record for all business entities | UI/session state |
| FastAPI | Stateless MRP calculation and bounded analytics | Duplicate supplier, stock or work-order records |
| Redis | Optional cache/job broker infrastructure | Authoritative stock balances |

All inventory-changing operations must update the stock projection and append a ledger row in the same database transaction. Reservations lock the stock row before comparing available quantity. Receipt requests require an idempotency key; retrying the same key returns the original receipt.

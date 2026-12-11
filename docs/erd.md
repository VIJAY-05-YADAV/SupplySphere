# Core entity relationships

```mermaid
erDiagram
 SUPPLIERS ||--o{ PURCHASE_ORDERS : supplies
 PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_LINES : contains
 ITEMS ||--o{ PURCHASE_ORDER_LINES : ordered
 WAREHOUSES ||--o{ STOCK : stores
 ITEMS ||--o{ STOCK : balanced
 ITEMS ||--o{ INVENTORY_LEDGER : moved
 ITEMS ||--o{ BOM : component
 ITEMS ||--o{ WORK_ORDERS : produced
 WORK_ORDERS ||--o{ MATERIAL_RESERVATIONS : reserves
 WORK_ORDERS ||--o{ PRODUCTION_BATCHES : outputs
 PRODUCTION_BATCHES ||--o{ QUALITY_INSPECTIONS : inspected
 PRODUCTION_BATCHES ||--o{ DISPATCHES : shipped
 USERS ||--o{ AUDIT_LOGS : performs
```

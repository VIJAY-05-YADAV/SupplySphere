$ErrorActionPreference = 'Stop'

# SupplySphere verified core-fix patch
# Run from: ...\SupplySphere-Complete-Project\supplysphere
$root = (Get-Location).Path
$api = Join-Path $root 'services\api\src\server.js'
$docs = Join-Path $root 'README.md'
$openapi = Join-Path $root 'docs\openapi.yaml'
$apiDocker = Join-Path $root 'services\api\Dockerfile'
$planningDocker = Join-Path $root 'services\planning\Dockerfile'

foreach ($p in @($api, $docs, $openapi, $apiDocker, $planningDocker)) {
    if (-not (Test-Path $p)) { throw "Required project file not found: $p. Open PowerShell in the SupplySphere project root." }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $root "backups\pre-core-fix-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item $api (Join-Path $backupDir 'server.js')
Copy-Item $docs (Join-Path $backupDir 'README.md')
Copy-Item $openapi (Join-Path $backupDir 'openapi.yaml')
Copy-Item $apiDocker (Join-Path $backupDir 'api.Dockerfile')
Copy-Item $planningDocker (Join-Path $backupDir 'planning.Dockerfile')

function Replace-Once([string]$Text, [string]$Old, [string]$New, [string]$Label) {
    $count = ([regex]::Matches($Text, [regex]::Escape($Old))).Count
    if ($count -ne 1) { throw "Patch stopped safely: '$Label' expected exactly once, found $count. No files have been written yet." }
    return $Text.Replace($Old, $New)
}

$server = [System.IO.File]::ReadAllText($api)

$server = Replace-Once $server "    fields: ['po_number', 'supplier_id', 'status', 'expected_date', 'total']" "    fields: ['po_number', 'supplier_id', 'expected_date', 'total']" 'prevent purchase-order status bypass'
$server = Replace-Once $server "    fields: ['batch_number', 'work_order_id', 'item_id', 'quantity', 'status']" "    fields: ['batch_number', 'work_order_id', 'item_id', 'quantity']" 'prevent batch status bypass'
$server = Replace-Once $server "    fields: ['dispatch_number', 'batch_id', 'destination', 'quantity', 'status']" "    fields: ['dispatch_number', 'batch_id', 'destination', 'quantity']" 'prevent dispatch status bypass'

$server = Replace-Once $server @"
    if (!po) throw Object.assign(Error('Purchase order not found'), { status: 404 });

    const dup = await c.query(
      'SELECT id FROM goods_receipts WHERE idempotency_key=$1',
      [parsed.data.idempotency_key]
    );

    if (dup.rowCount) {
      await c.query('COMMIT');
      return res.json({ data: { receipt_id: dup.rows[0].id, replayed: true } });
    }
"@ @"
    if (!po) throw Object.assign(Error('Purchase order not found'), { status: 404 });

    const dup = await c.query(
      'SELECT id,po_id FROM goods_receipts WHERE idempotency_key=$1',
      [parsed.data.idempotency_key]
    );

    if (dup.rowCount) {
      if (dup.rows[0].po_id !== po.id) {
        throw Object.assign(Error('Idempotency key was already used for another purchase order'), { status: 409 });
      }
      await c.query('COMMIT');
      return res.json({ data: { receipt_id: dup.rows[0].id, replayed: true } });
    }

    if (!['approved', 'part_received'].includes(po.status)) {
      throw Object.assign(Error('Only approved purchase orders can be received'), { status: 409 });
    }
"@ 'require approved PO and preserve safe idempotent replay'

$server = Replace-Once $server "      'SELECT component_item_id,quantity FROM bom WHERE product_item_id=$1'," "      'SELECT component_item_id,quantity FROM bom WHERE product_item_id=$1 AND version=(SELECT MAX(version) FROM bom WHERE product_item_id=$1)'," 'use latest BOM version'

$server = Replace-Once $server @"
    if (!['released', 'in_progress'].includes(wo.status)) {
      throw Object.assign(Error('Work order must be released before production completion'), { status: 409 });
    }

    const reservations = await c.query(
"@ @"
    if (!['released', 'in_progress'].includes(wo.status)) {
      throw Object.assign(Error('Work order must be released before production completion'), { status: 409 });
    }
    if (Number(p.data.produced_qty) > Number(wo.planned_qty)) {
      throw Object.assign(Error('Produced quantity cannot exceed the planned work-order quantity'), { status: 400 });
    }

    const reservations = await c.query(
"@ 'prevent overproduction'

$server = Replace-Once $server @"
    for (const r of reservations.rows) {
      const s = (await c.query(
        'SELECT * FROM stock WHERE item_id=$1 AND warehouse_id=$2 FOR UPDATE',
        [r.item_id, r.warehouse_id]
      )).rows[0];

      if (!s || Number(s.quantity) < Number(r.quantity) || Number(s.reserved) < Number(r.quantity)) {
        throw Object.assign(Error('Reserved stock integrity check failed'), { status: 409 });
      }

      await c.query(
        'UPDATE stock SET quantity=quantity-$1,reserved=reserved-$1 WHERE id=$2',
        [r.quantity, s.id]
      );

      await c.query(
        "UPDATE material_reservations SET status='consumed' WHERE id=$1",
        [r.id]
      );

      await c.query(
        "INSERT INTO inventory_ledger(item_id,warehouse_id,movement_type,quantity,reference_type,reference_id,idempotency_key,created_by) VALUES($1,$2,'material_consumption',$3,'work_order',$4,$5,$6)",
        [r.item_id, r.warehouse_id, -Number(r.quantity), wo.id, `consume:${wo.id}:${r.id}`, req.user.id]
      );
    }
"@ @"
    for (const r of reservations.rows) {
      const reservedQty = Number(r.quantity);
      const consumeQty = Number((reservedQty * (Number(p.data.produced_qty) / Number(wo.planned_qty))).toFixed(3));
      const s = (await c.query(
        'SELECT * FROM stock WHERE item_id=$1 AND warehouse_id=$2 FOR UPDATE',
        [r.item_id, r.warehouse_id]
      )).rows[0];

      if (!s || Number(s.quantity) < consumeQty || Number(s.reserved) < reservedQty) {
        throw Object.assign(Error('Reserved stock integrity check failed'), { status: 409 });
      }

      // Consume only the material proportion for actual output; release unused reservation.
      await c.query(
        'UPDATE stock SET quantity=quantity-$1,reserved=reserved-$2 WHERE id=$3',
        [consumeQty, reservedQty, s.id]
      );

      await c.query(
        "UPDATE material_reservations SET status='consumed' WHERE id=$1",
        [r.id]
      );

      await c.query(
        "INSERT INTO inventory_ledger(item_id,warehouse_id,movement_type,quantity,reference_type,reference_id,idempotency_key,created_by) VALUES($1,$2,'material_consumption',$3,'work_order',$4,$5,$6)",
        [r.item_id, r.warehouse_id, -consumeQty, wo.id, `consume:${wo.id}:${r.id}`, req.user.id]
      );
    }
"@ 'consume actual output and release unused reservation'

$server = Replace-Once $server "app.get('/api/v1/planning/mrp', auth, allow('planner', 'procurement'), asyncRoute(async (req, res) => {" "app.post('/api/v1/planning/mrp', auth, allow('planner', 'procurement'), asyncRoute(async (req, res) => {" 'correct MRP endpoint to POST'

# Validate documentation replacement before writing any changed source.
$readme = [System.IO.File]::ReadAllText($docs)
$readme = Replace-Once $readme 'Use `/api/v1/planning/mrp` for MRP calculations and `/api/v1/analytics/{report}` for operations reports.' 'Use `POST /api/v1/planning/mrp` for MRP calculations and `GET /api/v1/analytics/{report}` for operations reports.' 'document correct MRP method'

# Include automated test files in their service images so they can be run after build.
$apiDockerText = [System.IO.File]::ReadAllText($apiDocker)
$apiDockerText = Replace-Once $apiDockerText "COPY src ./src`nCOPY db ./db" "COPY src ./src`nCOPY db ./db`nCOPY test ./test" 'include API tests in image'

$planningDockerText = [System.IO.File]::ReadAllText($planningDocker)
$planningDockerText = Replace-Once $planningDockerText "COPY app ./app`nEXPOSE 8000" "COPY app ./app`nCOPY tests ./tests`nEXPOSE 8000" 'include planning tests in image'

# All preconditions passed; now write the patched files.
[System.IO.File]::WriteAllText($api, $server, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($docs, $readme, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($apiDocker, $apiDockerText, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($planningDocker, $planningDockerText, [System.Text.UTF8Encoding]::new($false))

Write-Host "`nSupplySphere core fixes applied." -ForegroundColor Green
Write-Host "Backup: $backupDir"
Write-Host "Fixed: PO receipt approval gate, latest BOM version, production quantity/reservation accounting, MRP POST method, and workflow status bypasses."
Write-Host "Next run: docker compose up -d --build api web planning; then run API and planning tests inside their containers."

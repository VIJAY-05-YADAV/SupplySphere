$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$api = Join-Path $root 'services\api\src\server.js'
$readme = Join-Path $root 'README.md'

foreach ($p in @($api, $readme)) {
    if (-not (Test-Path $p)) { throw "Required file not found: $p. PowerShell project root mein chalao." }
}

function Replace-Once([string]$Text, [string]$Old, [string]$New, [string]$Label) {
    $count = ([regex]::Matches($Text, [regex]::Escape($Old))).Count
    if ($count -ne 1) { throw "Safe stop: '$Label' expected once, found $count. Source files unchanged." }
    return $Text.Replace($Old, $New)
}

# Read and validate every change in memory first. No files are written until all checks pass.
$server = [System.IO.File]::ReadAllText($api)
$docs = [System.IO.File]::ReadAllText($readme)

$server = Replace-Once $server "fields: ['po_number', 'supplier_id', 'status', 'expected_date', 'total']" "fields: ['po_number', 'supplier_id', 'expected_date', 'total']" 'protect purchase order status'
$server = Replace-Once $server "fields: ['batch_number', 'work_order_id', 'item_id', 'quantity', 'status']" "fields: ['batch_number', 'work_order_id', 'item_id', 'quantity']" 'protect batch status'
$server = Replace-Once $server "fields: ['dispatch_number', 'batch_id', 'destination', 'quantity', 'status']" "fields: ['dispatch_number', 'batch_id', 'destination', 'quantity']" 'protect dispatch status'

$oldReceipt = @'
    if (!po) throw Object.assign(Error('Purchase order not found'), { status: 404 });

    const dup = await c.query(
      'SELECT id FROM goods_receipts WHERE idempotency_key=$1',
      [parsed.data.idempotency_key]
    );

    if (dup.rowCount) {
      await c.query('COMMIT');
      return res.json({ data: { receipt_id: dup.rows[0].id, replayed: true } });
    }
'@
$newReceipt = @'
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
'@
$server = Replace-Once $server $oldReceipt $newReceipt 'require approved PO and safe idempotent replay'

$server = Replace-Once $server "'SELECT component_item_id,quantity FROM bom WHERE product_item_id=$1'" "'SELECT component_item_id,quantity FROM bom WHERE product_item_id=$1 AND version=(SELECT MAX(version) FROM bom WHERE product_item_id=$1)'" 'use latest BOM version'

$oldQtyGuard = @'
    if (!['released', 'in_progress'].includes(wo.status)) {
      throw Object.assign(Error('Work order must be released before production completion'), { status: 409 });
    }

    const reservations = await c.query(
'@
$newQtyGuard = @'
    if (!['released', 'in_progress'].includes(wo.status)) {
      throw Object.assign(Error('Work order must be released before production completion'), { status: 409 });
    }
    if (Number(p.data.produced_qty) > Number(wo.planned_qty)) {
      throw Object.assign(Error('Produced quantity cannot exceed the planned work-order quantity'), { status: 400 });
    }

    const reservations = await c.query(
'@
$server = Replace-Once $server $oldQtyGuard $newQtyGuard 'prevent production above planned quantity'

$oldConsume = @'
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
'@
$newConsume = @'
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

      // Consume material proportional to actual output and release the unused reservation.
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
'@
$server = Replace-Once $server $oldConsume $newConsume 'consume proportional materials and release unused reservation'

$server = Replace-Once $server "app.get('/api/v1/planning/mrp'" "app.post('/api/v1/planning/mrp'" 'use POST for MRP request'
$docs = Replace-Once $docs 'Use `/api/v1/planning/mrp` for MRP calculations and `/api/v1/analytics/{report}` for operations reports.' 'Use `POST /api/v1/planning/mrp` for MRP calculations and `GET /api/v1/analytics/{report}` for operations reports.' 'document MRP HTTP method'

# Backup only after all exact-match checks have passed.
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $root "backups\pre-core-fix-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item $api (Join-Path $backupDir 'server.js')
Copy-Item $readme (Join-Path $backupDir 'README.md')

[System.IO.File]::WriteAllText($api, $server, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($readme, $docs, [System.Text.UTF8Encoding]::new($false))

Write-Host "`nSupplySphere core patch applied successfully." -ForegroundColor Green
Write-Host "Backup: $backupDir"
Write-Host "Changed: PO receipt approval/idempotency, latest BOM version, production quantity/material consumption, protected workflow statuses, MRP POST method."
Write-Host "Next: docker compose up -d --build api web planning"

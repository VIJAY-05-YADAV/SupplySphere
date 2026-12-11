
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import Redis from 'ioredis';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('dotenv').config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://supplysphere:supply_dev_password@localhost:5432/supplysphere'
});

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || true }));
app.use(express.json({ limit: '2mb' }));

app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || randomUUID();
  res.setHeader('x-request-id', req.requestId);
  next();
});

app.use('/api', rateLimit({
  windowMs: 60000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false
}));

const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
  : null;

const roles = ['admin', 'procurement', 'supplier', 'warehouse', 'planner', 'quality', 'finance'];

const asyncRoute = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const auth = (req, res, next) => {
  const h = req.headers.authorization || '';

  try {
    if (!h.startsWith('Bearer ')) throw Error();

    req.user = jwt.verify(
      h.slice(7),
      process.env.JWT_SECRET || 'local_only_change_this_secret_please_123456789'
    );

    next();
  } catch {
    return res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Valid bearer token required'
      },
      requestId: req.requestId
    });
  }
};

const allow = (...permitted) => (req, res, next) =>
  permitted.includes(req.user.role) || req.user.role === 'admin'
    ? next()
    : res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'You do not have permission for this action'
        },
        requestId: req.requestId
      });

const audit = async (req, action, entity, id, details = {}, db = pool) => {
  await db.query(
    'INSERT INTO audit_logs(user_id,action,entity,entity_id,details,request_id) VALUES($1,$2,$3,$4,$5,$6)',
    [
      req.user?.id || null,
      action,
      entity,
      String(id || ''),
      JSON.stringify(details),
      req.requestId
    ]
  );
};

const sendError = (res, req, status, code, message) =>
  res.status(status).json({
    error: { code, message },
    requestId: req.requestId
  });

app.get('/health', asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok', service: 'supplysphere-api' });
}));

app.get('/ready', asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ready' });
}));

app.post('/api/v1/auth/login', asyncRoute(async (req, res) => {
  const parsed = z.object({
    email: z.string().email(),
    password: z.string().min(1)
  }).safeParse(req.body);

  if (!parsed.success) {
    return sendError(res, req, 400, 'VALIDATION_ERROR', 'Valid email and password are required');
  }

  const { rows } = await pool.query(
    'SELECT id,name,email,password_hash,role,active FROM users WHERE email=$1',
    [parsed.data.email.toLowerCase()]
  );

  const u = rows[0];

  if (!u || !u.active || !await bcrypt.compare(parsed.data.password, u.password_hash)) {
    return sendError(res, req, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }

  const token = jwt.sign(
    { id: u.id, name: u.name, email: u.email, role: u.role },
    process.env.JWT_SECRET || 'local_only_change_this_secret_please_123456789',
    { expiresIn: '8h' }
  );

  res.json({
    data: {
      token,
      user: { id: u.id, name: u.name, email: u.email, role: u.role },
      expiresIn: 28800
    }
  });
}));

app.get('/api/v1/auth/me', auth, (req, res) =>
  res.json({ data: { user: req.user } })
);

app.get('/api/v1/dashboard', auth, asyncRoute(async (req, res) => {
  const q = await pool.query(`
    SELECT
      (SELECT count(*) FROM suppliers) suppliers,
      (SELECT count(*) FROM purchase_orders WHERE status NOT IN ('received','cancelled')) open_purchase_orders,
      (SELECT count(*) FROM work_orders WHERE status NOT IN ('completed','cancelled')) active_work_orders,
      (SELECT count(*) FROM quality_inspections WHERE result IN ('failed','hold')) quality_alerts,
      (SELECT COALESCE(sum(quantity-reserved),0) FROM stock) available_units,
      (SELECT count(*) FROM dispatches WHERE status='ready') ready_dispatches
  `);

  const recent = await pool.query(
    'SELECT id,action,entity,details,created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8'
  );

  res.json({ data: { metrics: q.rows[0], activity: recent.rows } });
}));

const resources = {
  suppliers: {
    table: 'suppliers',
    roles: ['procurement', 'finance'],
    fields: ['code', 'name', 'contact_email', 'phone', 'status', 'rating']
  },
  warehouses: {
    table: 'warehouses',
    roles: ['warehouse', 'admin'],
    fields: ['code', 'name', 'location']
  },
  items: {
    table: 'items',
    roles: ['warehouse', 'procurement', 'planner'],
    fields: ['sku', 'name', 'unit', 'reorder_level']
  },
  purchaseOrders: {
    table: 'purchase_orders',
    roles: ['procurement', 'finance'],
    fields: ['po_number', 'supplier_id', 'expected_date', 'total']
  },
  workOrders: {
    table: 'work_orders',
    roles: ['planner'],
    fields: ['wo_number', 'product_item_id', 'warehouse_id', 'planned_qty', 'due_date']
  },
  batches: {
    table: 'production_batches',
    roles: ['planner', 'quality', 'warehouse'],
    fields: ['batch_number', 'work_order_id', 'item_id', 'quantity']
  },
  inspections: {
    table: 'quality_inspections',
    orderBy: 'inspected_at',
    roles: ['quality'],
    fields: ['batch_id', 'inspector_id', 'result', 'notes']
  },
  dispatches: {
    table: 'dispatches',
    roles: ['warehouse', 'finance'],
    fields: ['dispatch_number', 'batch_id', 'destination', 'quantity']
  }
};

for (const [name, cfg] of Object.entries(resources)) {

  app.get(`/api/v1/${name}`, auth, asyncRoute(async (req, res) => {
    if (
      req.user.role !== 'admin' &&
      !cfg.roles.includes(req.user.role) &&
      !(req.user.role === 'finance' && ['suppliers', 'purchaseOrders', 'dispatches'].includes(name))
    ) {
      return sendError(res, req, 403, 'FORBIDDEN', 'Your role cannot view this resource');
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const result = await pool.query(
      `SELECT * FROM ${cfg.table} ORDER BY ${cfg.orderBy || 'created_at'} DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    const count = await pool.query(`SELECT count(*)::int count FROM ${cfg.table}`);

    res.json({
      data: result.rows,
      pagination: { limit, offset, total: count.rows[0].count }
    });
  }));

  app.post(`/api/v1/${name}`, auth, allow(...cfg.roles), asyncRoute(async (req, res) => {
    const data = {};

    for (const f of cfg.fields) {
      if (req.body[f] !== undefined) data[f] = req.body[f];
    }

    if (!Object.keys(data).length) {
      return sendError(res, req, 400, 'VALIDATION_ERROR', 'At least one supported field is required');
    }

    const cols = Object.keys(data);
    const vals = Object.values(data);

    const sql = `INSERT INTO ${cfg.table}(${cols.join(',')}) VALUES(${vals.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`;

    const r = await pool.query(sql, vals);

    await audit(req, 'create', name, r.rows[0].id, data);

    res.status(201).json({ data: r.rows[0] });
  }));

  // SUPPLIER EDIT API
  if (name === 'suppliers') {
    app.put('/api/v1/suppliers/:id', auth, allow('procurement', 'finance'), asyncRoute(async (req, res) => {
      const fields = ['code', 'name', 'contact_email', 'phone', 'status', 'rating'];
      const data = {};

      for (const f of fields) {
        if (req.body[f] !== undefined) data[f] = req.body[f];
      }

      const cols = Object.keys(data);

      if (!cols.length) {
        return sendError(res, req, 400, 'VALIDATION_ERROR', 'At least one supported field is required');
      }

      const values = Object.values(data);
      const setClause = cols.map((col, i) => `${col}=$${i + 1}`).join(', ');

      const result = await pool.query(
        `UPDATE suppliers SET ${setClause} WHERE id=$${cols.length + 1} RETURNING *`,
        [...values, req.params.id]
      );

      if (!result.rowCount) {
        return sendError(res, req, 404, 'NOT_FOUND', 'Supplier not found');
      }

      await audit(req, 'update', 'suppliers', result.rows[0].id, data);

      res.json({ data: result.rows[0] });
    }));

    // SUPPLIER DELETE API
    app.delete('/api/v1/suppliers/:id', auth, allow('procurement', 'finance'), asyncRoute(async (req, res) => {
      try {
        const result = await pool.query(
          'DELETE FROM suppliers WHERE id=$1 RETURNING id',
          [req.params.id]
        );

        if (!result.rowCount) {
          return sendError(res, req, 404, 'NOT_FOUND', 'Supplier not found');
        }

        await audit(req, 'delete', 'suppliers', result.rows[0].id, {});
        return res.json({ message: 'Supplier deleted successfully' });
      } catch (error) {
        if (error.code === '23503') {
          return sendError(res, req, 409, 'SUPPLIER_IN_USE', 'Supplier is linked to existing records and cannot be deleted');
        }
        throw error;
      }
    }));
  }
}

// WAREHOUSE AND ITEM CRUD API
const masterResources = {
  warehouses: {
    table: 'warehouses',
    roles: ['warehouse', 'admin'],
    fields: ['code', 'name', 'location']
  },
  items: {
    table: 'items',
    roles: ['warehouse', 'procurement', 'planner'],
    fields: ['sku', 'name', 'unit', 'reorder_level']
  }
};

for (const [resourceName, cfg] of Object.entries(masterResources)) {
  app.put(`/api/v1/${resourceName}/:id`, auth, allow(...cfg.roles), asyncRoute(async (req, res) => {
    const data = {};
    for (const field of cfg.fields) {
      if (req.body[field] !== undefined) data[field] = req.body[field];
    }

    if (!Object.keys(data).length) {
      return sendError(res, req, 400, 'VALIDATION_ERROR', 'At least one supported field is required');
    }

    if ((resourceName === 'warehouses' && (!data.code?.toString().trim() || !data.name?.toString().trim())) ||
        (resourceName === 'items' && (!data.sku?.toString().trim() || !data.name?.toString().trim()))) {
      return sendError(res, req, 400, 'VALIDATION_ERROR', 'Code/SKU and name are required');
    }

    const columns = Object.keys(data);
    const values = Object.values(data);
    const setClause = columns.map((column, index) => `${column}=$${index + 1}`).join(', ');
    const result = await pool.query(
      `UPDATE ${cfg.table} SET ${setClause} WHERE id=$${columns.length + 1} RETURNING *`,
      [...values, req.params.id]
    );

    if (!result.rowCount) {
      return sendError(res, req, 404, 'NOT_FOUND', `${resourceName} record not found`);
    }

    await audit(req, 'update', resourceName, result.rows[0].id, data);
    res.json({ data: result.rows[0] });
  }));

  app.delete(`/api/v1/${resourceName}/:id`, auth, allow(...cfg.roles), asyncRoute(async (req, res) => {
    try {
      const result = await pool.query(
        `DELETE FROM ${cfg.table} WHERE id=$1 RETURNING id`,
        [req.params.id]
      );

      if (!result.rowCount) {
        return sendError(res, req, 404, 'NOT_FOUND', `${resourceName} record not found`);
      }

      await audit(req, 'delete', resourceName, result.rows[0].id, {});
      res.json({ message: `${resourceName} record deleted successfully` });
    } catch (error) {
      if (error.code === '23503') {
        return sendError(res, req, 409, 'RECORD_IN_USE', 'This record is linked to existing records and cannot be deleted');
      }
      throw error;
    }
  }));
}
app.get('/api/v1/purchase-orders/:id/lines', auth, asyncRoute(async (req, res) => {
  const r = await pool.query(
    'SELECT l.*,i.sku,i.name item_name FROM purchase_order_lines l JOIN items i ON i.id=l.item_id WHERE l.po_id=$1 ORDER BY i.sku',
    [req.params.id]
  );

  res.json({ data: r.rows });
}));

app.post('/api/v1/purchase-orders/:id/lines', auth, allow('procurement'), asyncRoute(async (req, res) => {
  const p = z.object({
    item_id: z.string().uuid(),
    quantity: z.number().positive(),
    unit_price: z.number().nonnegative()
  }).safeParse(req.body);

  if (!p.success) {
    return sendError(res, req, 400, 'VALIDATION_ERROR', 'Valid item_id, positive quantity and non-negative unit_price required');
  }

  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const po = (await c.query(
      'SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE',
      [req.params.id]
    )).rows[0];

    if (!po || !['draft', 'submitted'].includes(po.status)) {
      throw Object.assign(Error('Purchase order not found or no longer editable'), { status: 409 });
    }

    const r = await c.query(
      'INSERT INTO purchase_order_lines(po_id,item_id,quantity,unit_price) VALUES($1,$2,$3,$4) RETURNING *',
      [po.id, p.data.item_id, p.data.quantity, p.data.unit_price]
    );

    await c.query(
      'UPDATE purchase_orders SET total=total+$1 WHERE id=$2',
      [p.data.quantity * p.data.unit_price, po.id]
    );

    await c.query('COMMIT');

    await audit(req, 'add_line', 'purchase_order', po.id, p.data);

    res.status(201).json({ data: r.rows[0] });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.post('/api/v1/purchase-orders/:id/approve', auth, allow('finance'), asyncRoute(async (req, res) => {
  const r = await pool.query(
    "UPDATE purchase_orders SET status='approved' WHERE id=$1 AND status IN ('draft','submitted') RETURNING *",
    [req.params.id]
  );

  if (!r.rowCount) {
    return sendError(res, req, 409, 'INVALID_STATE', 'Only draft or submitted purchase orders can be approved');
  }

  await audit(req, 'approve', 'purchase_order', req.params.id);

  res.json({ data: r.rows[0] });
}));

app.get('/api/v1/scan/:sku', auth, asyncRoute(async (req, res) => {
  const r = await pool.query(
    'SELECT i.id,i.sku,i.name,i.unit,COALESCE(sum(s.quantity),0) on_hand,COALESCE(sum(s.reserved),0) reserved,COALESCE(sum(s.quantity-s.reserved),0) available FROM items i LEFT JOIN stock s ON s.item_id=i.id WHERE i.sku=$1 GROUP BY i.id',
    [req.params.sku]
  );

  if (!r.rowCount) {
    return sendError(res, req, 404, 'ITEM_NOT_FOUND', 'No item matches this barcode/SKU');
  }

  res.json({ data: r.rows[0] });
}));

app.post('/api/v1/import/items', auth, allow('warehouse', 'procurement'), asyncRoute(async (req, res) => {
  const p = z.object({
    rows: z.array(z.object({
      sku: z.string().min(1),
      name: z.string().min(1),
      unit: z.string().default('pcs'),
      reorder_level: z.number().nonnegative().default(0)
    })).min(1).max(1000)
  }).safeParse(req.body);

  if (!p.success) {
    return sendError(res, req, 400, 'VALIDATION_ERROR', 'Provide 1ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“1000 valid item rows');
  }

  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    let imported = 0;

    for (const item of p.data.rows) {
      await c.query(
        'INSERT INTO items(sku,name,unit,reorder_level) VALUES($1,$2,$3,$4) ON CONFLICT(sku) DO UPDATE SET name=EXCLUDED.name,unit=EXCLUDED.unit,reorder_level=EXCLUDED.reorder_level',
        [item.sku, item.name, item.unit, item.reorder_level]
      );

      imported++;
    }

    await c.query('COMMIT');

    await audit(req, 'import', 'items', 'bulk', { imported });

    res.json({ data: { imported } });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.get('/api/v1/inventory', auth, asyncRoute(async (req, res) => {
  if (!['admin', 'warehouse', 'finance', 'planner'].includes(req.user.role)) {
    return sendError(res, req, 403, 'FORBIDDEN', 'Your role cannot view inventory');
  }

  const r = await pool.query(`
    SELECT s.*,i.sku,i.name item_name,i.unit,w.name warehouse_name,
    (s.quantity-s.reserved) available
    FROM stock s
    JOIN items i ON i.id=s.item_id
    JOIN warehouses w ON w.id=s.warehouse_id
    ORDER BY i.name
  `);

  res.json({ data: r.rows });
}));

app.get('/api/v1/ledger', auth, asyncRoute(async (req, res) => {
  if (!['admin', 'warehouse', 'finance'].includes(req.user.role)) {
    return sendError(res, req, 403, 'FORBIDDEN', 'Your role cannot view the inventory ledger');
  }

  const r = await pool.query(`
    SELECT l.*,i.sku,i.name item_name,w.name warehouse_name
    FROM inventory_ledger l
    JOIN items i ON i.id=l.item_id
    JOIN warehouses w ON w.id=l.warehouse_id
    ORDER BY l.created_at DESC
    LIMIT 200
  `);

  res.json({ data: r.rows });
}));

app.post('/api/v1/purchase-orders/:id/receive', auth, allow('warehouse'), asyncRoute(async (req, res) => {
  const parsed = z.object({
    warehouse_id: z.string().uuid(),
    idempotency_key: z.string().min(8),
    lines: z.array(z.object({
      line_id: z.string().uuid(),
      quantity: z.number().positive()
    })).min(1)
  }).safeParse(req.body);

  if (!parsed.success) {
    return sendError(res, req, 400, 'VALIDATION_ERROR', 'Invalid receipt payload');
  }

  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const po = (await c.query(
      'SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE',
      [req.params.id]
    )).rows[0];

    if (!po) throw Object.assign(Error('Purchase order not found'), { status: 404 });

    const dup = await c.query(
      'SELECT id,po_id FROM goods_receipts WHERE idempotency_key=$1',
      [parsed.data.idempotency_key]
    );

    if (dup.rowCount) {
      if (String(dup.rows[0].po_id) !== String(po.id)) {
        throw Object.assign(Error('Idempotency key was already used for another purchase order'), { status: 409 });
      }
      await c.query('COMMIT');
      return res.json({ data: { receipt_id: dup.rows[0].id, replayed: true } });
    }

    if (!['approved', 'part_received'].includes(po.status)) {
      throw Object.assign(Error('Only approved purchase orders can be received'), { status: 409 });
    }

    const receiptId = randomUUID();

    await c.query(
      'INSERT INTO goods_receipts(id,receipt_number,po_id,warehouse_id,idempotency_key,received_by) VALUES($1,$2,$3,$4,$5,$6)',
      [receiptId, `GR-${Date.now()}`, po.id, parsed.data.warehouse_id, parsed.data.idempotency_key, req.user.id]
    );

    for (const line of parsed.data.lines) {
      const ln = (await c.query(
        'SELECT * FROM purchase_order_lines WHERE id=$1 AND po_id=$2 FOR UPDATE',
        [line.line_id, po.id]
      )).rows[0];

      if (!ln || Number(ln.received_qty) + line.quantity > Number(ln.quantity)) {
        throw Object.assign(Error('Receipt quantity exceeds ordered quantity or line is invalid'), { status: 400 });
      }

      await c.query(
        'UPDATE purchase_order_lines SET received_qty=received_qty+$1 WHERE id=$2',
        [line.quantity, ln.id]
      );

      await c.query(
        'INSERT INTO stock(item_id,warehouse_id,quantity) VALUES($1,$2,$3) ON CONFLICT(item_id,warehouse_id,bin_code) DO UPDATE SET quantity=stock.quantity+EXCLUDED.quantity',
        [ln.item_id, parsed.data.warehouse_id, line.quantity]
      );

      await c.query(
        'INSERT INTO inventory_ledger(item_id,warehouse_id,movement_type,quantity,reference_type,reference_id,idempotency_key,created_by) VALUES($1,$2,\'goods_receipt\',$3,\'receipt\',$4,$5,$6)',
        [ln.item_id, parsed.data.warehouse_id, line.quantity, receiptId, `${parsed.data.idempotency_key}:${ln.id}`, req.user.id]
      );
    }

    const poStatus = (await c.query(
      "UPDATE purchase_orders SET status=CASE WHEN NOT EXISTS(SELECT 1 FROM purchase_order_lines WHERE po_id=$1 AND received_qty<quantity) THEN 'received' ELSE 'part_received' END WHERE id=$1 RETURNING status",
      [po.id]
    )).rows[0].status;

    await c.query('COMMIT');

    await audit(req, 'receive', 'purchase_order', po.id, { receiptId });

    res.status(201).json({ data: { receipt_id: receiptId, status: poStatus } });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.post('/api/v1/work-orders/:id/reserve', auth, allow('planner'), asyncRoute(async (req, res) => {
  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const wo = (await c.query(
      'SELECT * FROM work_orders WHERE id=$1 FOR UPDATE',
      [req.params.id]
    )).rows[0];

    if (!wo) throw Object.assign(Error('Work order not found'), { status: 404 });

    if (wo.status !== 'draft') {
      throw Object.assign(Error('Only draft work orders can be reserved'), { status: 409 });
    }

    const bom = await c.query(
      'SELECT component_item_id,quantity FROM bom WHERE product_item_id=$1 AND version=(SELECT MAX(version) FROM bom WHERE product_item_id=$1)',
      [wo.product_item_id]
    );

    if (!bom.rowCount) {
      throw Object.assign(Error('No BOM configured for product'), { status: 409 });
    }

    for (const b of bom.rows) {
      const need = Number(b.quantity) * Number(wo.planned_qty);

      const s = (await c.query(
        'SELECT * FROM stock WHERE item_id=$1 AND warehouse_id=$2 FOR UPDATE',
        [b.component_item_id, wo.warehouse_id]
      )).rows[0];

      if (!s || Number(s.quantity) - Number(s.reserved) < need) {
        throw Object.assign(Error('Insufficient available raw material'), { status: 409 });
      }

      await c.query('UPDATE stock SET reserved=reserved+$1 WHERE id=$2', [need, s.id]);

      await c.query(
        'INSERT INTO material_reservations(work_order_id,item_id,warehouse_id,quantity) VALUES($1,$2,$3,$4)',
        [wo.id, b.component_item_id, wo.warehouse_id, need]
      );
    }

    await c.query("UPDATE work_orders SET status='reserved' WHERE id=$1", [wo.id]);

    await c.query('COMMIT');

    await audit(req, 'reserve', 'work_order', wo.id);

    res.json({ data: { id: wo.id, status: 'reserved' } });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.post('/api/v1/work-orders/:id/release', auth, allow('planner'), asyncRoute(async (req, res) => {
  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const r = await c.query(
      "UPDATE work_orders SET status='released' WHERE id=$1 AND status='reserved' RETURNING *",
      [req.params.id]
    );

    if (!r.rowCount) {
      await c.query('ROLLBACK');
      return sendError(res, req, 409, 'INVALID_STATE', 'Work order must be reserved before release');
    }

    await audit(req, 'release', 'work_order', req.params.id, {}, c);
    await c.query('COMMIT');

    res.json({ data: r.rows[0] });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.post('/api/v1/work-orders/:id/complete', auth, allow('planner'), asyncRoute(async (req, res) => {
  const p = z.object({
    produced_qty: z.number().positive(),
    batch_number: z.string().min(3).optional()
  }).safeParse(req.body);

  if (!p.success) {
    return sendError(res, req, 400, 'VALIDATION_ERROR', 'A positive produced_qty is required');
  }

  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const wo = (await c.query(
      'SELECT * FROM work_orders WHERE id=$1 FOR UPDATE',
      [req.params.id]
    )).rows[0];

    if (!wo) throw Object.assign(Error('Work order not found'), { status: 404 });

    if (!['released', 'in_progress'].includes(wo.status)) {
      throw Object.assign(Error('Work order must be released before production completion'), { status: 409 });
    }
    if (Number(p.data.produced_qty) > Number(wo.planned_qty)) {
      throw Object.assign(Error('Produced quantity cannot exceed the planned work-order quantity'), { status: 400 });
    }

    const reservations = await c.query(
      "SELECT * FROM material_reservations WHERE work_order_id=$1 AND status='reserved' FOR UPDATE",
      [wo.id]
    );

    if (!reservations.rowCount) {
      throw Object.assign(Error('No active material reservations found'), { status: 409 });
    }

    for (const r of reservations.rows) {
      const reservedQty = Number(r.quantity);
      const consumeQty = reservedQty * (Number(p.data.produced_qty) / Number(wo.planned_qty));
      const s = (await c.query(
        'SELECT * FROM stock WHERE item_id=$1 AND warehouse_id=$2 FOR UPDATE',
        [r.item_id, r.warehouse_id]
      )).rows[0];

      if (!s || Number(s.quantity) < consumeQty || Number(s.reserved) < reservedQty) {
        throw Object.assign(Error('Reserved stock integrity check failed'), { status: 409 });
      }

      // Consume only material used by actual output; release the unused reservation.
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

    const batchId = randomUUID();
    const batchNo = p.data.batch_number || `BATCH-${Date.now()}`;

    await c.query(
      "INSERT INTO production_batches(id,batch_number,work_order_id,item_id,quantity,status) VALUES($1,$2,$3,$4,$5,'awaiting_quality')",
      [batchId, batchNo, wo.id, wo.product_item_id, p.data.produced_qty]
    );

    await c.query(
      "UPDATE work_orders SET produced_qty=$1,status='quality_hold' WHERE id=$2",
      [p.data.produced_qty, wo.id]
    );

    await c.query('COMMIT');

    await audit(req, 'complete_production', 'work_order', wo.id, {
      batchId,
      produced_qty: p.data.produced_qty
    });

    res.status(201).json({
      data: {
        batch_id: batchId,
        batch_number: batchNo,
        status: 'awaiting_quality'
      }
    });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.post('/api/v1/batches/:id/inspect', auth, allow('quality'), asyncRoute(async (req, res) => {
  const p = z.object({
    result: z.enum(['passed', 'failed', 'hold']),
    notes: z.string().max(2000).optional()
  }).safeParse(req.body);

  if (!p.success) {
    return sendError(res, req, 400, 'VALIDATION_ERROR', 'Inspection result must be passed, failed or hold');
  }

  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const b = (await c.query(
      'SELECT * FROM production_batches WHERE id=$1 FOR UPDATE',
      [req.params.id]
    )).rows[0];

    if (!b) throw Object.assign(Error('Batch not found'), { status: 404 });

    if (['quality_passed', 'quality_failed'].includes(b.status)) {
      throw Object.assign(
        Error('This batch already has a final quality decision'),
        { status: 409 }
      );
    }

    const r = await c.query(
      'INSERT INTO quality_inspections(batch_id,inspector_id,result,notes) VALUES($1,$2,$3,$4) RETURNING *',
      [b.id, req.user.id, p.data.result, p.data.notes || '']
    );

    await c.query(
      'UPDATE production_batches SET status=$1 WHERE id=$2',
      [p.data.result === 'passed' ? 'quality_passed' : p.data.result === 'failed' ? 'quality_failed' : 'quality_hold', b.id]
    );

    await c.query(
      'UPDATE work_orders SET status=$1 WHERE id=$2',
      [p.data.result === 'passed' ? 'completed' : 'quality_hold', b.work_order_id]
    );

    if (p.data.result === 'passed') {
      const fg = (await c.query("SELECT id FROM warehouses WHERE code='WH-FG'")).rows[0];

      if (fg) {
        const ledger = await c.query(
          "INSERT INTO inventory_ledger(item_id,warehouse_id,movement_type,quantity,reference_type,reference_id,idempotency_key,created_by) VALUES($1,$2,'finished_goods_receipt',$3,'batch',$4,$5,$6) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id",
          [b.item_id, fg.id, b.quantity, b.id, `fg-receipt:${b.id}`, req.user.id]
        );

        if (ledger.rowCount) {
          await c.query(
            'INSERT INTO stock(item_id,warehouse_id,quantity) VALUES($1,$2,$3) ON CONFLICT(item_id,warehouse_id,bin_code) DO UPDATE SET quantity=stock.quantity+EXCLUDED.quantity',
            [b.item_id, fg.id, b.quantity]
          );
        }
      }
    }

    await c.query('COMMIT');

    await audit(req, 'inspect', 'batch', b.id, p.data);

    res.status(201).json({ data: r.rows[0] });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

app.post('/api/v1/dispatches/:id/dispatch', auth, allow('warehouse'), asyncRoute(async (req, res) => {
  const client = await pool.connect();
  let dispatch;
  try {
    await client.query('BEGIN');

    const locked = await client.query(
      `SELECT d.*, b.item_id,
              (SELECT id FROM warehouses WHERE code='WH-FG') AS warehouse_id,
              b.status AS batch_status
       FROM dispatches d
       JOIN production_batches b ON b.id=d.batch_id
       WHERE d.id=$1
       FOR UPDATE OF d, b`,
      [req.params.id]
    );

    if (!locked.rowCount) {
      await client.query('ROLLBACK');
      return sendError(res, req, 404, 'NOT_FOUND', 'Dispatch not found');
    }

    const d = locked.rows[0];
    if (d.status !== 'ready') {
      await client.query('ROLLBACK');
      return sendError(res, req, 409, 'NOT_READY', 'Dispatch is not ready');
    }
    if (d.batch_status !== 'quality_passed') {
      await client.query('ROLLBACK');
      return sendError(res, req, 409, 'QC_REQUIRED', 'Only quality-passed batches can be dispatched');
    }

    if (!d.warehouse_id) {
      await client.query('ROLLBACK');
      return sendError(res, req, 500, 'FG_WAREHOUSE_MISSING', 'Finished-goods warehouse WH-FG is not configured');
    }

    const stock = await client.query(
      `SELECT id, quantity, reserved
       FROM stock
       WHERE item_id=$1 AND warehouse_id=$2 AND quantity > reserved
       ORDER BY bin_code, id
       FOR UPDATE`,
      [d.item_id, d.warehouse_id]
    );

    let remaining = Number(d.quantity);
    const available = stock.rows.reduce(
      (sum, row) => sum + Number(row.quantity) - Number(row.reserved), 0
    );

    if (!Number.isFinite(remaining) || remaining <= 0 || available + 0.000001 < remaining) {
      await client.query('ROLLBACK');
      return sendError(
        res, req, 409, 'INSUFFICIENT_FINISHED_GOODS',
        `Insufficient unreserved finished-goods stock. Required: ${remaining}; available: ${available}`
      );
    }

    for (const row of stock.rows) {
      if (remaining <= 0.000001) break;
      const free = Number(row.quantity) - Number(row.reserved);
      const take = Math.min(free, remaining);
      if (take <= 0) continue;

      await client.query(
        'UPDATE stock SET quantity=quantity-$1 WHERE id=$2',
        [take, row.id]
      );

      await client.query(
        `INSERT INTO inventory_ledger
         (item_id, warehouse_id, movement_type, quantity, reference_type, reference_id, idempotency_key, notes, created_by)
         VALUES ($1, $2, 'dispatch', $3, 'dispatch', $4, $5, $6, $7)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          d.item_id, d.warehouse_id, -take, d.id,
          `dispatch:${d.id}:${row.id}`,
          `Finished goods dispatched on ${new Date().toISOString()}`,
          req.user.id
        ]
      );
      remaining -= take;
    }

    const updated = await client.query(
      `UPDATE dispatches
       SET status='dispatched', dispatched_at=now()
       WHERE id=$1 AND status='ready'
       RETURNING *`,
      [d.id]
    );

    if (!updated.rowCount) {
      throw new Error('Dispatch state changed during processing');
    }

    await client.query('COMMIT');
    dispatch = updated.rows[0];
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  await audit(req, 'dispatch', 'dispatch', req.params.id);
  res.json({ data: dispatch });
}));

app.post('/api/v1/dispatches/:id/deliver', auth, allow('warehouse'), asyncRoute(async (req, res) => {
  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const r = await c.query(
      `UPDATE dispatches
       SET status='delivered'
       WHERE id=$1 AND status='dispatched'
       RETURNING *`,
      [req.params.id]
    );

    if (!r.rowCount) {
      await c.query('ROLLBACK');
      return sendError(res, req, 409, 'INVALID_TRANSITION',
        'Only a dispatched order can be marked delivered');
    }

    await audit(req, 'deliver', 'dispatch', req.params.id, {}, c);
    await c.query('COMMIT');

    res.json({ data: r.rows[0] });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));
app.post('/api/v1/planning/mrp', auth, allow('planner', 'procurement'), asyncRoute(async (req, res) => {
  const url = (process.env.PYTHON_SERVICE_URL || 'http://localhost:8000') + '/mrp';

  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req.body || {})
  });

  res.status(r.status).json(await r.json());
}));

app.get('/api/v1/analytics/:report', auth, asyncRoute(async (req, res) => {
  const allowed = [
    'supplier-performance',
    'inventory-aging',
    'production-yield',
    'fulfillment',
    'downtime'
  ];

  if (!allowed.includes(req.params.report)) {
    return sendError(res, req, 404, 'NOT_FOUND', 'Report not found');
  }

  const r = await fetch(
    `${process.env.PYTHON_SERVICE_URL || 'http://localhost:8000'}/analytics/${req.params.report}`
  );

  res.status(r.status).json(await r.json());
}));

app.get('/api/v1/export/items.csv', auth, asyncRoute(async (_req, res) => {
  const r = await pool.query(
    'SELECT sku,name,unit,reorder_level FROM items ORDER BY sku'
  );

  res.type('text/csv').attachment('items.csv').send([
    'sku,name,unit,reorder_level',
    ...r.rows.map(x =>
      [x.sku, x.name, x.unit, x.reorder_level]
        .map(v => `"${String(v ?? '').replaceAll('"', '""')}"`)
        .join(',')
    )
  ].join('\n'));
}));

app.use((err, req, res, _next) => {
  console.error(JSON.stringify({
    level: 'error',
    requestId: req.requestId,
    message: err.message
  }));

  const status = err.status || 500;

  res.status(status).json({
    error: {
      code: status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED',
      message: status === 500 ? 'An unexpected server error occurred' : err.message
    },
    requestId: req.requestId
  });
});

async function seed() {
  const hash = await bcrypt.hash('Supply@123', 10);

  await pool.query(`
    INSERT INTO users(name,email,password_hash,role)
    VALUES
    ('System Admin','admin@supplysphere.local',$1,'admin'),
    ('Procurement Officer','procurement@supplysphere.local',$1,'procurement'),
    ('Warehouse Operator','warehouse@supplysphere.local',$1,'warehouse'),
    ('Production Planner','planner@supplysphere.local',$1,'planner'),
    ('Quality Inspector','quality@supplysphere.local',$1,'quality'),
    ('Finance Officer','finance@supplysphere.local',$1,'finance')
    ON CONFLICT(email) DO NOTHING
  `, [hash]);

  await pool.query(`
    INSERT INTO suppliers(code,name,contact_email,phone,rating)
    VALUES
    ('SUP-001','Apex Components','sales@apex.example','+91-9000000001',4.7),
    ('SUP-002','Prime Metals','orders@prime.example','+91-9000000002',4.4)
    ON CONFLICT(code) DO NOTHING
  `);

  await pool.query(`
    INSERT INTO warehouses(code,name,location)
    VALUES
    ('WH-MAIN','Main Plant Warehouse','Raipur'),
    ('WH-FG','Finished Goods Store','Raipur')
    ON CONFLICT(code) DO NOTHING
  `);

  await pool.query(`
    INSERT INTO items(sku,name,unit,reorder_level)
    VALUES
    ('RM-STEEL','Steel Sheet','kg',100),
    ('RM-BOLT','Industrial Bolt','pcs',500),
    ('FG-PUMP','Assembly Pump','pcs',10)
    ON CONFLICT(sku) DO NOTHING
  `);

  await pool.query(`
    INSERT INTO stock(item_id,warehouse_id,quantity)
    SELECT i.id,w.id,qty
    FROM (VALUES
      ('RM-STEEL','WH-MAIN',1200::numeric),
      ('RM-BOLT','WH-MAIN',6000::numeric),
      ('FG-PUMP','WH-FG',24::numeric)
    ) v(sku,wh,qty)
    JOIN items i ON i.sku=v.sku
    JOIN warehouses w ON w.code=v.wh
    ON CONFLICT(item_id,warehouse_id,bin_code) DO NOTHING
  `);

  await pool.query(`
    INSERT INTO bom(product_item_id,component_item_id,version,quantity)
    SELECT p.id,c.id,1,q
    FROM (VALUES
      ('FG-PUMP','RM-STEEL',2::numeric),
      ('FG-PUMP','RM-BOLT',4::numeric)
    ) v(p,c,q)
    JOIN items p ON p.sku=v.p
    JOIN items c ON c.sku=v.c
    ON CONFLICT DO NOTHING
  `);

  await pool.query(`
    INSERT INTO purchase_orders(po_number,supplier_id,status,total)
    SELECT 'PO-DEMO-001',id,'approved',25000
    FROM suppliers
    WHERE code='SUP-001'
    ON CONFLICT(po_number) DO NOTHING
  `);

  await pool.query(`
    INSERT INTO purchase_order_lines(po_id,item_id,quantity,unit_price)
    SELECT p.id,i.id,100,250
    FROM purchase_orders p,items i
    WHERE p.po_number='PO-DEMO-001'
      AND i.sku='RM-STEEL'
      AND NOT EXISTS(
        SELECT 1 FROM purchase_order_lines l WHERE l.po_id=p.id
      )
  `);

  await pool.query(`
    INSERT INTO work_orders(wo_number,product_item_id,warehouse_id,planned_qty,status,due_date)
    SELECT 'WO-DEMO-001',i.id,w.id,20,'draft',CURRENT_DATE+7
    FROM items i,warehouses w
    WHERE i.sku='FG-PUMP'
      AND w.code='WH-MAIN'
    ON CONFLICT(wo_number) DO NOTHING
  `);
}

const port = Number(process.env.PORT || 4000);

(async () => {
  for (let i = 0; i < 30; i++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (e) {
      if (i === 29) throw e;
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  await seed();

  app.listen(port, '0.0.0.0', () =>
    console.log(`SupplySphere API listening on ${port}`)
  );
})();




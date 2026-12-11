
'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity, ArrowDownToLine, BarChart3, Boxes, ClipboardCheck,
  Factory, FileSpreadsheet, LayoutDashboard, LogOut, Package,
  Pencil, Plus, RefreshCw, Search, ShieldCheck, Truck, Users, Warehouse
} from 'lucide-react';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

type User = { id: string; name: string; email: string; role: string };
type Row = Record<string, any>;

const modules = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'Workspace' },
  { id: 'suppliers', label: 'Suppliers', icon: Users, group: 'Procurement' },
  { id: 'purchaseOrders', label: 'Purchase orders', icon: FileSpreadsheet, group: 'Procurement' },
  { id: 'items', label: 'Items & materials', icon: Package, group: 'Inventory' },
  { id: 'inventory', label: 'Inventory', icon: Boxes, group: 'Inventory' },
  { id: 'warehouses', label: 'Warehouses', icon: Warehouse, group: 'Inventory' },
  { id: 'workOrders', label: 'Work orders', icon: Factory, group: 'Production' },
  { id: 'batches', label: 'Production batches', icon: Activity, group: 'Production' },
  { id: 'inspections', label: 'Quality inspections', icon: ClipboardCheck, group: 'Quality' },
  { id: 'dispatches', label: 'Dispatch', icon: Truck, group: 'Fulfillment' },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, group: 'Insights' },
];

const titles: Record<string, string> = {
  suppliers: 'Supplier directory',
  purchaseOrders: 'Purchase orders',
  items: 'Items & materials',
  inventory: 'Inventory overview',
  warehouses: 'Warehouse locations',
  workOrders: 'Production work orders',
  batches: 'Production batches',
  inspections: 'Quality inspections',
  dispatches: 'Dispatch management'
};

const fields: Record<string, { key: string; label: string; type?: string }[]> = {
  suppliers: [
    { key: 'code', label: 'Supplier code' },
    { key: 'name', label: 'Supplier name' },
    { key: 'contact_email', label: 'Email', type: 'email' },
    { key: 'phone', label: 'Phone' },
    { key: 'rating', label: 'Rating', type: 'number' }
  ],
  items: [
    { key: 'sku', label: 'SKU' },
    { key: 'name', label: 'Item name' },
    { key: 'unit', label: 'Unit' },
    { key: 'reorder_level', label: 'Reorder level', type: 'number' }
  ],
  warehouses: [
    { key: 'code', label: 'Warehouse code' },
    { key: 'name', label: 'Warehouse name' },
    { key: 'location', label: 'Location' }
  ],
  purchaseOrders: [
    { key: 'po_number', label: 'PO number' },
    { key: 'supplier_id', label: 'Supplier ID' },
    { key: 'status', label: 'Status' },
    { key: 'total', label: 'Total', type: 'number' }
  ],
  workOrders: [
    { key: 'wo_number', label: 'Work order' },
    { key: 'product_item_id', label: 'Product item ID' },
    { key: 'warehouse_id', label: 'Warehouse ID' },
    { key: 'planned_qty', label: 'Planned quantity', type: 'number' }
  ],
  batches: [
    { key: 'batch_number', label: 'Batch number' },
    { key: 'work_order_id', label: 'Work order ID' },
    { key: 'item_id', label: 'Item ID' },
    { key: 'quantity', label: 'Quantity', type: 'number' }
  ],
  inspections: [
    { key: 'batch_id', label: 'Batch ID' },
    { key: 'result', label: 'Result (pending/passed/failed/hold)' },
    { key: 'notes', label: 'Notes' }
  ],
  dispatches: [
    { key: 'dispatch_number', label: 'Dispatch number' },
    { key: 'batch_id', label: 'Batch ID' },
    { key: 'destination', label: 'Destination' },
    { key: 'quantity', label: 'Quantity', type: 'number' }
  ]
};

function pretty(k: string) {
  return k.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function short(v: any) {
  if (v === null || v === undefined || v === '') return 'â€”';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export default function Home() {
  const [token, setToken] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState('admin@supplysphere.local');
  const [password, setPassword] = useState('Supply@123');
  const [loginError, setLoginError] = useState('');
  const [section, setSection] = useState('overview');
  const [data, setData] = useState<Row[]>([]);
  const [metrics, setMetrics] = useState<Row | null>(null);
  const [activity, setActivity] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [modal, setModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Row>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [scanSku, setScanSku] = useState('');
  const [scanResult, setScanResult] = useState<Row | null>(null);

  useEffect(() => {
    const t = localStorage.getItem('ss_token');
    const u = localStorage.getItem('ss_user');

    if (t && u) {
      setToken(t);
      setUser(JSON.parse(u));
    }
  }, []);

  async function request(path: string, opts: RequestInit = {}) {
    const r = await fetch(`${API}${path}`, {
      ...opts,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(opts.headers || {})
      }
    });

    const body = await r.json().catch(() => ({}));

    if (!r.ok) {
      throw new Error(body?.error?.message || `Request failed (${r.status})`);
    }

    return body;
  }

  async function login(e: FormEvent) {
    e.preventDefault();
    setLoginError('');

    try {
      const r = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const b = await r.json();

      if (!r.ok) {
        throw new Error(b?.error?.message || 'Login failed');
      }

      localStorage.setItem('ss_token', b.data.token);
      localStorage.setItem('ss_user', JSON.stringify(b.data.user));
      setToken(b.data.token);
      setUser(b.data.user);
    } catch (e: any) {
      setLoginError(e.message);
    }
  }

  async function load() {
    if (!token) return;

    setLoading(true);
    setError('');

    try {
      if (section === 'overview') {
        const r = await request('/dashboard');
        setMetrics(r.data.metrics);
        setActivity(r.data.activity || []);
        setData([]);
      } else if (section === 'analytics') {
        const reports = [
          'supplier-performance',
          'inventory-aging',
          'production-yield',
          'fulfillment',
          'downtime'
        ];

        const rs = await Promise.all(
          reports.map(async x => {
            try {
              return await request(`/analytics/${x}`);
            } catch {
              return { data: { report: x, error: 'Unavailable' } };
            }
          })
        );

        setData(rs.map(x => x.data));
      } else {
        const r = await request(`/${section}`);
        setData(r.data || []);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [token, section]);

  const filtered = useMemo(
    () => data.filter(row => JSON.stringify(row).toLowerCase().includes(query.toLowerCase())),
    [data, query]
  );

  async function handleScan(e: FormEvent) {
    e.preventDefault();

    if (!scanSku.trim()) return;

    try {
      const r = await request(`/scan/${encodeURIComponent(scanSku.trim())}`);
      setScanResult(r.data);
      setToast(`Scanned ${r.data.sku}: ${r.data.available} available`);
      setTimeout(() => setToast(''), 3500);
    } catch (e: any) {
      setScanResult(null);
      setError(e.message);
    }
  }

  async function exportItems() {
    try {
      const r = await fetch(`${API}/export/items.csv`, {
        headers: { authorization: `Bearer ${token}` }
      });

      if (!r.ok) throw new Error('Export failed');

      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');

      a.href = url;
      a.download = 'items.csv';
      a.click();

      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e.message);
    }
  }

  function logout() {
    localStorage.removeItem('ss_token');
    localStorage.removeItem('ss_user');
    setToken('');
    setUser(null);
  }

  function closeModal() {
    setModal(false);
    setEditingId(null);
    setForm({});
  }

  function openEditSupplier(r: Row) {
    setEditingId(String(r.id));
    setForm({
      code: r.code ?? '',
      name: r.name ?? '',
      contact_email: r.contact_email ?? '',
      phone: r.phone ?? '',
      rating: r.rating ?? ''
    });
    setError('');
    setModal(true);
  }

  function openEditMaster(r: Row) {
    setEditingId(String(r.id));
    if (section === 'warehouses') {
      setForm({
        code: r.code ?? '',
        name: r.name ?? '',
        location: r.location ?? ''
      });
    } else {
      setForm({
        sku: r.sku ?? '',
        name: r.name ?? '',
        unit: r.unit ?? 'pcs',
        reorder_level: r.reorder_level ?? 0
      });
    }
    setError('');
    setModal(true);
  }

  async function updateMaster(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;

    setSaving(true);
    setError('');

    try {
      await request(`/${section}/${encodeURIComponent(editingId)}`, {
        method: 'PUT',
        body: JSON.stringify(form)
      });
      closeModal();
      setToast(`${section === 'warehouses' ? 'Warehouse' : 'Item'} updated successfully`);
      await load();
      setTimeout(() => setToast(''), 3000);
    } catch (e: any) {
      setError(e.message || 'Unable to update record');
    } finally {
      setSaving(false);
    }
  }

  async function deleteMaster(r: Row) {
    const recordName = r.name || r.code || r.sku || 'this record';
    if (!window.confirm(`Are you sure you want to delete ${recordName}?`)) return;

    try {
      await request(`/${section}/${encodeURIComponent(String(r.id))}`, {
        method: 'DELETE'
      });
      setError('');
      setToast(`${section === 'warehouses' ? 'Warehouse' : 'Item'} deleted successfully`);
      await load();
      setTimeout(() => setToast(''), 3000);
    } catch (e: any) {
      setError(e.message || 'Unable to delete record');
    }
  }
  async function createRecord(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');

    try {
      await request(`/${section}`, {
        method: 'POST',
        body: JSON.stringify(form)
      });

      closeModal();
      setToast('Record created successfully');
      await load();
      setTimeout(() => setToast(''), 3000);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function updateSupplier(e: FormEvent) {
    e.preventDefault();

    if (!editingId) return;

    setSaving(true);
    setError('');

    try {
      await request(`/suppliers/${encodeURIComponent(editingId)}`, {
        method: 'PUT',
        body: JSON.stringify(form)
      });

      closeModal();
      setToast('Supplier updated successfully');
      await load();
      setTimeout(() => setToast(''), 3000);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteSupplier(r: Row) {
    const supplierName = r.name || r.code || 'this supplier';

    if (!window.confirm(`Are you sure you want to delete ${supplierName}? This action cannot be undone.`)) {
      return;
    }

    try {
      await request(`/suppliers/${encodeURIComponent(String(r.id))}`, {
        method: 'DELETE'
      });

      setToast('Supplier deleted successfully');
      setError('');
      await load();
      setTimeout(() => setToast(''), 3000);
    } catch (e: any) {
      setError(e.message || 'Unable to delete supplier');
    }
  }
  async function action(path: string, body?: Row) {
    try {
      await request(path, {
        method: 'POST',
        body: JSON.stringify(body || {})
      });

      setToast('Action completed');
      load();
      setTimeout(() => setToast(''), 3000);
    } catch (e: any) {
      setError(e.message);
    }
  }

  if (!user) {
    return (
      <main className="login-wrap">
        <div className="login-card">
          <div className="brand-mark">S</div>
          <div className="eyebrow">MANUFACTURING OPERATIONS PLATFORM</div>
          <h1>Welcome to <span>SupplySphere</span></h1>
          <p className="muted">Sign in to manage your supply chain operations.</p>

          <form onSubmit={login}>
            <label>
              Work email
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
            </label>
            <label>
              Password
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} required />
            </label>

            {loginError && <div className="error">{loginError}</div>}

            <button className="primary full">Sign in to workspace</button>
          </form>

          <div className="demo-note">
            <ShieldCheck size={16} /> Demo admin: admin@supplysphere.local / Supply@123
          </div>
        </div>

        <div className="login-foot">SUPPLYSPHERE Â· CONNECTED OPERATIONS</div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark small">S</div>
          <div>
            <b>SupplySphere</b>
            <small>OPERATIONS CLOUD</small>
          </div>
        </div>

        <div className="workspace-pill">
          <span className="live-dot" /> Main manufacturing plant
        </div>

        <nav>
          {['Workspace', 'Procurement', 'Inventory', 'Production', 'Quality', 'Fulfillment', 'Insights'].map(group => (
            <div className="nav-group" key={group}>
              <div className="nav-label">{group}</div>

              {modules.filter(m => m.group === group).map(m => {
                const Icon = m.icon;

                return (
                  <button
                    key={m.id}
                    className={`nav-item ${section === m.id ? 'active' : ''}`}
                    onClick={() => {
                      setSection(m.id);
                      setQuery('');
                      setError('');
                    }}
                  >
                    <Icon size={17} />
                    {m.label}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-mini">
            <div className="avatar">{user.name.slice(0, 1)}</div>
            <div>
              <b>{user.name}</b>
              <small>{user.role}</small>
            </div>
            <button title="Sign out" className="icon-btn" onClick={logout}>
              <LogOut size={16} />
            </button>
          </div>
          <div className="version">SUPPLYSPHERE v1.0.0</div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="crumb">
            Operations <span>/</span>
            <b>{section === 'overview' ? 'Overview' : section === 'analytics' ? 'Analytics' : titles[section] || section}</b>
          </div>

          <div className="top-actions">
            <span className="system-status"><i /> All systems operational</span>
            <button className="icon-btn" onClick={load} title="Refresh">
              <RefreshCw size={17} />
            </button>
            <div className="top-avatar">{user.name.slice(0, 1)}</div>
          </div>
        </header>

        <div className="content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {section === 'overview' ? 'PLANT PERFORMANCE' : section === 'analytics' ? 'BUSINESS INTELLIGENCE' : 'SUPPLY CHAIN MANAGEMENT'}
              </div>

              <h1>
                {section === 'overview' ? 'Operations overview' : section === 'analytics' ? 'Analytics & insights' : titles[section] || section}
              </h1>

              <p>
                {section === 'overview'
                  ? 'Your manufacturing network at a glance. Here is what needs your attention today.'
                  : section === 'analytics'
                    ? 'Performance signals across procurement, inventory and production.'
                    : `Manage and monitor ${titles[section]?.toLowerCase() || section} across your operation.`}
              </p>
            </div>

            <div className="heading-actions">
              <button className="secondary" onClick={exportItems}>
                <ArrowDownToLine size={16} /> Export items
              </button>

              {fields[section] && (
                <button
                  className="primary"
                  onClick={() => {
                    setEditingId(null);
                    setForm({});
                    setError('');
                    setModal(true);
                  }}
                >
                  <Plus size={17} /> Add new
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="alert">
              <span>{error}</span>
              <button onClick={() => setError('')}>Dismiss</button>
            </div>
          )}

          {toast && <div className="success-toast">{toast}</div>}

          {section === 'overview' ? (
            <>
              <div className="metric-grid">
                {[
                  { label: 'Active suppliers', key: 'suppliers', icon: Users, accent: 'blue' },
                  { label: 'Open purchase orders', key: 'open_purchase_orders', icon: FileSpreadsheet, accent: 'violet' },
                  { label: 'Active work orders', key: 'active_work_orders', icon: Factory, accent: 'amber' },
                  { label: 'Quality alerts', key: 'quality_alerts', icon: ShieldCheck, accent: 'rose' }
                ].map(x => {
                  const I = x.icon;

                  return (
                    <div className="metric-card" key={x.key}>
                      <div className={`metric-icon ${x.accent}`}><I size={19} /></div>
                      <div className="metric-label">{x.label}</div>
                      <div className="metric-value">{metrics?.[x.key] ?? 'â€”'}</div>
                      <div className="metric-foot">Live operational data</div>
                    </div>
                  );
                })}
              </div>

              <div className="overview-grid">
                <section className="panel">
                  <div className="panel-head">
                    <div>
                      <h3>Inventory availability</h3>
                      <p>Current unreserved stock across all warehouses</p>
                    </div>
                    <button className="text-button" onClick={() => setSection('inventory')}>View inventory â†’</button>
                  </div>

                  <div className="stock-highlight">
                    <div>
                      <div className="big-number">{Number(metrics?.available_units || 0).toLocaleString()}</div>
                      <span>Available units</span>
                    </div>
                    <div className="stock-bars">
                      <i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i />
                    </div>
                  </div>

                  <div className="panel-divider" />

                  <div className="quick-links">
                    <button onClick={() => setSection('purchaseOrders')}><FileSpreadsheet />Create purchase order <span>â†’</span></button>
                    <button onClick={() => setSection('workOrders')}><Factory />Review production plan <span>â†’</span></button>
                    <button onClick={() => setSection('inspections')}><ClipboardCheck />Quality inspections <span>â†’</span></button>
                  </div>
                </section>

                <section className="panel">
                  <div className="panel-head">
                    <div>
                      <h3>Recent activity</h3>
                      <p>Latest changes in your workspace</p>
                    </div>
                    <Activity size={18} className="muted-icon" />
                  </div>

                  {activity.length ? activity.map(a => (
                    <div className="activity-row" key={a.id}>
                      <div className="activity-dot" />
                      <div className="activity-copy">
                        <b>{pretty(a.action)} Â· {pretty(a.entity)}</b>
                        <small>{new Date(a.created_at).toLocaleString()}</small>
                      </div>
                    </div>
                  )) : (
                    <div className="empty-state">No activity recorded yet.</div>
                  )}
                </section>
              </div>

              <div className="bottom-note">
                <ShieldCheck size={17} />
                <div>
                  <b>Inventory integrity protected</b>
                  <span>Stock reservations use database row locking and transactional updates to prevent over-allocation.</span>
                </div>
              </div>
            </>
          ) : section === 'analytics' ? (
            <div className="analytics-grid">
              {data.map((r, i) => (
                <div className="panel report-card" key={i}>
                  <div className="eyebrow">OPERATIONS REPORT</div>
                  <h3>{pretty(r.report || 'Report')}</h3>

                  {r.data?.map((x: any, j: number) => (
                    <div className="report-row" key={j}>
                      <span>{x.supplier || x.range}</span>
                      <b>
                        {x.on_time_rate
                          ? `${x.on_time_rate}% on time`
                          : x.quality_acceptance_rate
                            ? `${x.quality_acceptance_rate}% accepted`
                            : `${x.value ?? ''}${r.unit === 'percent' ? '%' : ''}`}
                      </b>
                    </div>
                  ))}

                  {Object.entries(r)
                    .filter(([k]) => !['report', 'data', 'note', 'buckets', 'unit'].includes(k))
                    .map(([k, v]) => (
                      <div className="report-row" key={k}>
                        <span>{pretty(k)}</span>
                        <b>{String(v)}</b>
                      </div>
                    ))}

                  {r.buckets?.map((b: any) => (
                    <div className="report-row" key={b.range}>
                      <span>{b.range}</span>
                      <b>{b.value}%</b>
                    </div>
                  ))}

                  <p className="report-note">{r.note}</p>
                </div>
              ))}
            </div>
          ) : (
            <section className="panel table-panel">
              <div className="table-toolbar">
                <div className="searchbox">
                  <Search size={16} />
                  <input
                    placeholder="Search records..."
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                </div>

                {section === 'inventory' && (
                  <form className="scan-form" onSubmit={handleScan}>
                    <input
                      placeholder="Scan / enter SKU or barcode"
                      value={scanSku}
                      onChange={e => setScanSku(e.target.value)}
                    />
                    <button className="secondary">Lookup</button>
                  </form>
                )}

                <div className="table-count">{filtered.length} records</div>
              </div>

              {section === 'inventory' && scanResult && (
                <div className="scan-result">
                  <b>{scanResult.sku} Â· {scanResult.name}</b>
                  <span>On hand {scanResult.on_hand} Â· Reserved {scanResult.reserved} Â· Available {scanResult.available}</span>
                  <button onClick={() => setScanResult(null)}>Ã—</button>
                </div>
              )}

              {loading ? (
                <div className="empty-state">Loading recordsâ€¦</div>
              ) : section === 'inventory' ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        {['SKU', 'Item', 'Warehouse', 'Bin', 'On hand', 'Reserved', 'Available'].map(x => (
                          <th key={x}>{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((r, i) => (
                        <tr key={r.id || i}>
                          <td className="code-cell">{r.sku}</td>
                          <td>{r.item_name}</td>
                          <td>{r.warehouse_name}</td>
                          <td>{r.bin_code}</td>
                          <td>{r.quantity}</td>
                          <td>{r.reserved}</td>
                          <td><b>{r.available}</b></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        {(filtered[0]
                          ? Object.keys(filtered[0]).filter(k => !['id', 'password_hash'].includes(k)).slice(0, 7)
                          : ['No records']
                        ).map(k => (
                          <th key={k}>{pretty(k)}</th>
                        ))}

                        {(['suppliers', 'warehouses', 'items', 'workOrders', 'batches', 'dispatches'].includes(section)) && (
                          <th>Actions</th>
                        )}
                      </tr>
                    </thead>

                    <tbody>
                      {filtered.map((r, i) => (
                        <tr key={r.id || i}>
                          {Object.keys(r)
                            .filter(k => !['id', 'password_hash'].includes(k))
                            .slice(0, 7)
                            .map(k => (
                              <td key={k}>
                                {k === 'status'
                                  ? <span className={`status status-${String(r[k]).replaceAll('_', '-')}`}>{r[k]}</span>
                                  : short(r[k])}
                              </td>
                            ))}

                          {(['suppliers', 'warehouses', 'items', 'workOrders', 'batches', 'dispatches'].includes(section)) && (
                            <td>
                              {section === 'suppliers' && (
                                <>
                                <button
                                  className="row-action"
                                  onClick={() => openEditSupplier(r)}
                                  title="Edit supplier"
                                >
                                  <Pencil size={14} /> Edit
                                </button>
                                <button
                                  className="row-action"
                                  onClick={() => deleteSupplier(r)}
                                  title="Delete supplier"
                                >
                                  Delete
                                </button>
                                </>
                              )}

                              {['warehouses', 'items'].includes(section) && (
                                <>
                                  <button
                                    className="row-action"
                                    onClick={() => openEditMaster(r)}
                                    title="Edit record"
                                  >
                                    <Pencil size={14} /> Edit
                                  </button>
                                  <button
                                    className="row-action"
                                    onClick={() => deleteMaster(r)}
                                    title="Delete record"
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                              {section === 'workOrders' && r.status === 'draft' && (
                                <button className="row-action" onClick={() => action(`/work-orders/${r.id}/reserve`)}>
                                  Reserve
                                </button>
                              )}

                              {section === 'workOrders' && r.status === 'reserved' && (
                                <button className="row-action" onClick={() => action(`/work-orders/${r.id}/release`)}>
                                  Release
                                </button>
                              )}

                              {section === 'workOrders' && r.status === 'released' && (
                                <button
                                  className="row-action"
                                  onClick={() => action(`/work-orders/${r.id}/complete`, { produced_qty: Number(r.planned_qty) })}
                                >
                                  Complete production
                                </button>
                              )}

                              {section === 'batches' && ['awaiting_quality', 'created', 'quality_hold'].includes(r.status) && (
                                <button
                                  className="row-action"
                                  onClick={() => action(`/batches/${r.id}/inspect`, { result: 'passed', notes: 'Passed final inspection' })}
                                >
                                  Pass QC
                                </button>
                              )}

                              {section === 'dispatches' && r.status === 'ready' && (
                                <button className="row-action" onClick={() => action(`/dispatches/${r.id}/dispatch`)}>
                                  Dispatch
                                </button>
                              )}
                              {section === 'dispatches' && r.status === 'dispatched' && (
                                <button className="row-action" onClick={() => action(`/dispatches/${r.id}/deliver`)}>
                                  Mark delivered
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {!filtered.length && (
                    <div className="empty-state">No records found. Create your first record or change your search.</div>
                  )}
                </div>
              )}
            </section>
          )}

          <footer>
            Â© 2026 SupplySphere
            <span>Built for connected manufacturing operations</span>
          </footer>
        </div>
      </main>

      {modal && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div className="eyebrow">{editingId ? (section === 'suppliers' ? 'EDIT SUPPLIER' : section === 'warehouses' ? 'EDIT WAREHOUSE' : 'EDIT ITEM') : 'NEW RECORD'}</div>
                <h2>
                  {editingId
                    ? (section === 'suppliers' ? 'Edit Supplier' : section === 'warehouses' ? 'Edit Warehouse' : 'Edit Item')
                    : `Add ${titles[section]?.replace(/s$/, '') || 'record'}`}
                </h2>
              </div>

              <button className="icon-btn" onClick={closeModal}>Ã—</button>
            </div>

            <form onSubmit={editingId ? (section === 'suppliers' ? updateSupplier : updateMaster) : createRecord}>
              {(fields[section] || []).map(f => (
                <label key={f.key}>
                  {f.label}
                  <input
                    type={f.type || 'text'}
                    required={f.key !== 'rating'}
                    step={f.type === 'number' ? 'any' : undefined}
                    value={form[f.key] ?? ''}
                    onChange={e => setForm({
                      ...form,
                      [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value
                    })}
                  />
                </label>
              ))}

              <div className="modal-actions">
                <button type="button" className="secondary" onClick={closeModal}>
                  Cancel
                </button>

                <button className="primary" disabled={saving}>
                  {saving
                    ? 'Savingâ€¦'
                    : editingId
                      ? 'Save Changes'
                      : 'Create record'}
                </button>
              </div>
            </form>

            <p className="modal-hint">
              Server-side validation and role permissions are enforced by the API.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}



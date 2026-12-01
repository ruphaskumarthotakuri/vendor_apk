import { useEffect, useMemo, useRef, useState } from 'react';
import { api, formatDateTime, formatPaise, statusBadgeClass } from '../api';

interface OrdersProps {
  mode: 'dashboard' | 'orders';
  refreshTick: number;
}

const NEXT_STEP: Record<string, { label: string; status: string } | undefined> = {
  placed: { label: 'Confirm Order', status: 'confirmed' },
  confirmed: { label: 'Start Preparing', status: 'preparing' },
  preparing: { label: 'Mark Ready for Pickup', status: 'ready_for_pickup' },
  rider_assigned: { label: 'Mark Picked Up', status: 'picked_up' },
  picked_up: { label: 'Out for Delivery', status: 'out_for_delivery' },
  out_for_delivery: { label: 'Mark Delivered', status: 'delivered' },
};
const alertNames: Record<string, string> = { accept: 'Waiting for acceptance', assign: 'Rider assignment overdue', pickup: 'Pickup overdue' };

export function OrdersWorkspace({ mode, refreshTick }: OrdersProps) {
  const [metrics, setMetrics] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [riders, setRiders] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [storeId, setStoreId] = useState('');
  const [stores, setStores] = useState<{ _id: string; name: string }[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [alert, setAlert] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [overdue, setOverdue] = useState(0);
  const [selectedRider, setSelectedRider] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadVersion = useRef(0);

  async function loadData() {
    const version = ++loadVersion.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      for (const [key, value] of Object.entries({ q: query, status: statusFilter === 'all' ? '' : statusFilter, storeId, from, to, alert })) {
        if (value) params.set(key, value);
      }
      const [dashRes, ordersRes, ridersRes, storeRes] = await Promise.all([
        api<{ metrics: any }>('/admin/dashboard'),
        api<{ orders: any[]; total: number; overdue: number }>(`/admin/orders?${params}`),
        api<{ riders: any[] }>('/admin/riders'),
        api<{ stores: { _id: string; name: string }[] }>('/admin/stores'),
      ]);
      if (version !== loadVersion.current) return;
      setMetrics(dashRes.metrics);
      setOrders(ordersRes.orders);
      setRiders(ridersRes.riders);
      setStores(storeRes.stores);
      setTotal(ordersRes.total);
      setOverdue(ordersRes.overdue);
      if (!selectedId && ordersRes.orders.length) {
        setSelectedId(ordersRes.orders[0]._id);
      }
    } catch (err: any) {
      if (version === loadVersion.current) setError(err.message);
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick, query, statusFilter, storeId, from, to, alert, page]);
  useEffect(() => {
    const timer = window.setInterval(loadData, 30000);
    return () => window.clearInterval(timer);
  }, [query, statusFilter, storeId, from, to, alert, page]);

  const filteredOrders = orders;

  const selected = useMemo(
    () => orders.find(o => o._id === selectedId) || filteredOrders[0] || null,
    [orders, filteredOrders, selectedId],
  );

  async function runAction(label: string, fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(`${label} completed.`);
      await loadData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button className="btn btn-secondary" onClick={loadData}>Retry</button>
        </div>
      )}
      {notice && <div className="alert alert-success">{notice}</div>}

      {mode === 'dashboard' && metrics && (
        <div className="kpi-grid">
          <div className="card">
            <div className="kpi-label">Orders Today</div>
            <div className="kpi-value">{metrics.ordersToday}</div>
          </div>
          <div className="card">
            <div className="kpi-label">Revenue Today</div>
            <div className="kpi-value">{formatPaise(metrics.revenueTodayPaise)}</div>
          </div>
          <div className="card">
            <div className="kpi-label">Active Queue</div>
            <div className="kpi-value">{metrics.pendingOrders}</div>
          </div>
          <div className="card">
            <div className="kpi-label">Active Stores / Riders</div>
            <div className="kpi-value">{metrics.activeStores} / {metrics.activeRiders}</div>
          </div>
          <div className="card">
            <div className="kpi-label">Low Stock Alerts</div>
            <div className="kpi-value" style={{ color: metrics.lowStockCount ? 'var(--amber)' : 'var(--green)' }}>
              {metrics.lowStockCount}
            </div>
          </div>
        </div>
      )}

      <div className="split-layout">
        <div className="card">
          <div className="toolbar">
            <div>
              <strong style={{ fontSize: 16 }}>
                {mode === 'dashboard' ? 'Live Incoming Orders Queue' : 'All Orders'}
              </strong>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                {total} matching orders · {overdue} overdue
              </div>
            </div>
            <form onSubmit={event => { event.preventDefault(); setPage(1); setQuery(search.trim()); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                aria-label="Search orders" maxLength={100}
                placeholder="Search order #, address, store…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <button className="btn btn-secondary">Search</button>
              <select aria-label="Order status" className="select" value={statusFilter} onChange={e => { setPage(1); setStatusFilter(e.target.value); }}>
                <option value="all">All Statuses</option>
                {['placed', 'confirmed', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled', 'failed_delivery'].map(s => (
                  <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>
                ))}
              </select>
              <select aria-label="Store" className="select" value={storeId} onChange={e => { setPage(1); setStoreId(e.target.value); }}>
                <option value="">All stores</option>{stores.map(store => <option key={store._id} value={store._id}>{store.name}</option>)}
              </select>
              <label>From <input className="input" type="date" max={to || undefined} value={from} onChange={e => { setPage(1); setFrom(e.target.value); }} /></label>
              <label>To <input className="input" type="date" min={from || undefined} value={to} onChange={e => { setPage(1); setTo(e.target.value); }} /></label>
              <select aria-label="Dispatch alerts" className="select" value={alert} onChange={e => { setPage(1); setAlert(e.target.value); }}>
                <option value="">All alert states</option><option value="any">Any overdue</option>
                {Object.entries(alertNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </form>
          </div>

          {loading ? (
            <div style={{ padding: 24, color: 'var(--muted)' }}>Loading orders…</div>
          ) : !filteredOrders.length ? (
            <div style={{ padding: 24, color: 'var(--muted)' }}>No orders match the current filter.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Store & Address</th>
                    <th>Total</th>
                    <th>Payment</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map(order => (
                    <tr
                      key={order._id}
                      onClick={() => setSelectedId(order._id)}
                      style={{
                        cursor: 'pointer',
                        background: selected?._id === order._id ? 'var(--green-soft)' : undefined,
                      }}
                    >
                      <td>
                        <div style={{ fontWeight: 700 }}>{order.orderNumber}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>{formatDateTime(order.createdAt)}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{order.storeSnapshot?.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--muted)' }}>{order.addressSnapshot?.line1}</div>
                      </td>
                      <td style={{ fontWeight: 700 }}>{formatPaise(order.pricing?.totalPaise)}</td>
                      <td>
                        <div>{order.paymentMethod?.toUpperCase()}</div>
                        <span className={statusBadgeClass(order.paymentStatus)}>{order.paymentStatus}</span>
                      </td>
                      <td>
                        <span className={statusBadgeClass(order.status)}>{order.status.replaceAll('_', ' ')}</span>
                        {order.dispatchAlerts?.map((kind: string) => <div key={kind} className="muted">{alertNames[kind]}</div>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {total > 25 && <div className="row gap-sm" style={{ marginTop: 12 }}>
            <button className="btn btn-secondary btn-sm" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page} of {Math.ceil(total / 25)}</span>
            <button className="btn btn-secondary btn-sm" disabled={loading || page * 25 >= total} onClick={() => setPage(page + 1)}>Next</button>
          </div>}
        </div>

        <div className="card">
          {!selected ? (
            <div style={{ color: 'var(--muted)', padding: 20 }}>Select an order to inspect details and actions.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>{selected.orderNumber}</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    Created {formatDateTime(selected.createdAt)} • Reservation: {selected.reservationStatus}
                  </div>
                </div>
                <span className={statusBadgeClass(selected.status)}>{selected.status.replaceAll('_', ' ')}</span>
              </div>

              <div style={{ background: 'var(--surface-alt)', padding: 12, borderRadius: 8, fontSize: 13 }}>
                <div><strong>Store:</strong> {selected.storeSnapshot?.name}</div>
                <div><strong>Delivery Address:</strong> {selected.addressSnapshot?.label} — {selected.addressSnapshot?.line1}</div>
                {selected.addressSnapshot?.landmark && <div><strong>Landmark:</strong> {selected.addressSnapshot.landmark}</div>}
                <div><strong>Distance:</strong> {selected.addressSnapshot?.distanceMetres} m</div>
              </div>

              <div>
                <strong style={{ fontSize: 13 }}>Items ({selected.items?.length || 0})</strong>
                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {selected.items?.map((item: any, idx: number) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>
                      <span>{item.name} ({item.unit}) × {item.quantity}</span>
                      <strong>{formatPaise(item.lineTotalPaise)}</strong>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Subtotal</span><span>{formatPaise(selected.pricing?.subtotalPaise)}</span></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Discount</span><span>-{formatPaise(selected.pricing?.discountPaise)}</span></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Delivery</span><span>{formatPaise(selected.pricing?.deliveryPaise)}</span></div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 15, paddingTop: 4, borderTop: '1px solid var(--border)' }}>
                  <span>Total ({selected.paymentMethod?.toUpperCase()} • {selected.paymentStatus})</span>
                  <span>{formatPaise(selected.pricing?.totalPaise)}</span>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {NEXT_STEP[selected.status] && (!selected.riderAssignment || ['placed', 'confirmed', 'preparing'].includes(selected.status)) && (
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => runAction(NEXT_STEP[selected.status]!.label, async () => {
                      await api(`/admin/orders/${selected._id}/transition`, {
                        method: 'POST',
                        body: JSON.stringify({ status: NEXT_STEP[selected.status]!.status }),
                      });
                    })}
                  >
                    {NEXT_STEP[selected.status]!.label}
                  </button>
                )}

                {selected.status === 'ready_for_pickup' && !selected.riderAssignment && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select className="select" style={{ flex: 1 }} value={selectedRider} onChange={e => setSelectedRider(e.target.value)}>
                      <option value="">Select Rider…</option>
                      {riders.filter(r => r.active && !r.approval).map(r => (
                        <option key={r._id} value={r._id}>{r.name} ({r.phone})</option>
                      ))}
                    </select>
                    <button
                      className="btn btn-primary"
                      disabled={busy || !selectedRider}
                      onClick={() => runAction('Assign Rider', async () => {
                        await api(`/admin/orders/${selected._id}/assign-rider`, {
                          method: 'POST',
                          body: JSON.stringify({ riderId: selectedRider }),
                        });
                      })}
                    >
                      Assign
                    </button>
                  </div>
                )}

                {!selected.riderAssignment && selected.paymentMethod === 'cod' && selected.paymentStatus !== 'paid' && !['cancelled', 'failed_delivery'].includes(selected.status) && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="COD Receipt Ref (optional)"
                      value={receiptRef}
                      onChange={e => setReceiptRef(e.target.value)}
                    />
                    <button
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() => runAction('Collect COD Payment', async () => {
                        await api(`/admin/orders/${selected._id}/collect-payment`, {
                          method: 'POST',
                          body: JSON.stringify({ receiptRef }),
                        });
                      })}
                    >
                      Record COD Paid
                    </button>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {['placed', 'confirmed', 'preparing', 'ready_for_pickup', 'rider_assigned'].includes(selected.status) && (
                    <button
                      className="btn btn-danger"
                      disabled={busy}
                      onClick={() => runAction('Cancel Order', async () => {
                        await api(`/admin/orders/${selected._id}/transition`, {
                          method: 'POST',
                          body: JSON.stringify({ status: 'cancelled', note: 'Cancelled from Admin Console' }),
                        });
                      })}
                    >
                      Cancel Order
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

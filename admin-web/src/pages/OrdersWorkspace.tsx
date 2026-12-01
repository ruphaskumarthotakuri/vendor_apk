import { useEffect, useMemo, useState } from 'react';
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

export function OrdersWorkspace({ mode, refreshTick }: OrdersProps) {
  const [metrics, setMetrics] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [riders, setRiders] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedRider, setSelectedRider] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [dashRes, ordersRes, ridersRes] = await Promise.all([
        api<{ metrics: any }>('/admin/dashboard'),
        api<{ orders: any[] }>('/admin/orders'),
        api<{ riders: any[] }>('/admin/riders'),
      ]);
      setMetrics(dashRes.metrics);
      setOrders(ordersRes.orders);
      setRiders(ridersRes.riders);
      if (!selectedId && ordersRes.orders.length) {
        setSelectedId(ordersRes.orders[0]._id);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber?.toLowerCase().includes(q)
        || o.addressSnapshot?.line1?.toLowerCase().includes(q)
        || o.storeSnapshot?.name?.toLowerCase().includes(q)
      );
    });
  }, [orders, search, statusFilter]);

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
                {filteredOrders.length} orders shown • real-time Socket.IO active
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                placeholder="Search order #, address, store…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <select className="select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                <option value="all">All Statuses</option>
                {['awaiting_payment', 'placed', 'confirmed', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled'].map(s => (
                  <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>
                ))}
              </select>
            </div>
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
                  {selected.paymentMethod === 'upi' && selected.paymentStatus === 'paid' && (
                    <button
                      className="btn btn-danger"
                      disabled={busy}
                      onClick={() => runAction('Initiate UPI Refund', async () => {
                        await api(`/admin/orders/${selected._id}/refund`, {
                          method: 'POST',
                          headers: { 'Idempotency-Key': `admin-refund-${selected._id}-${Date.now()}` },
                          body: JSON.stringify({ reason: 'Admin initiated refund' }),
                        });
                      })}
                    >
                      Refund UPI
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

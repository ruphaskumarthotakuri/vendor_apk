import React, { useEffect, useState } from 'react';
import { api, connectVendorSocket, Order } from '../api';
import { useToast } from '../App';

const rs = (p: number) => `₹${(p / 100).toFixed(0)}`;
const TABS = [
  { key: '', label: 'All' },
  { key: 'placed', label: 'New' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready_for_pickup', label: 'Ready' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function OrdersPage() {
  const { showToast } = useToast();
  const [status, setStatus] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [rejectModal, setRejectModal] = useState<Order | null>(null);
  const [rejectReason, setRejectReason] = useState('Out of stock');
  const [pickup, setPickup] = useState<{ orderId: string; code: string }>();

  async function load() {
    setLoading(true);
    try {
      const res = await api.orders(status || undefined, 1);
      setOrders(res.items);
      if (selected) {
        const updated = res.items.find(x => x._id === selected._id);
        if (updated) setSelected(updated);
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to load orders', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const socket = connectVendorSocket();
    socket.on('order:updated', () => {
      setPickup(undefined);
      void load();
    });
    socket.on('order:created', () => { void load(); });
    return () => { socket.disconnect(); };
  }, [status, selected?._id]);

  async function runAction(fn: () => Promise<unknown>, msg: string) {
    try {
      await fn();
      showToast(msg, 'success');
      load();
    } catch (err: any) {
      showToast(err.message || 'Action failed', 'error');
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Orders</h1>
          <p className="page-subtitle">Accept, prepare, and mark orders ready for rider pickup</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load}>Refresh</button>
      </div>

      <div className="tabs">
        {TABS.map(t => (
          <button key={t.key} className={`tab ${status === t.key ? 'active' : ''}`} onClick={() => setStatus(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="workspace-split">
        <div className="card">
          {loading ? <div className="spinner" /> : orders.length === 0 ? (
            <div className="empty-state">No orders in this status.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map(o => (
                    <tr key={o._id} style={{ cursor: 'pointer', background: selected?._id === o._id ? 'var(--green-pale)' : undefined }} onClick={() => setSelected(o)}>
                      <td className="font-semibold">{o.orderNumber}</td>
                      <td>{o.items.length}</td>
                      <td>{rs(o.pricing.totalPaise)}</td>
                      <td><span className={`badge status-${o.status}`}>{o.status.replace(/_/g, ' ')}</span></td>
                      <td onClick={e => e.stopPropagation()}>
                        <div className="flex gap-2">
                          {o.status === 'placed' && (
                            <>
                              <button className="btn btn-primary btn-sm" onClick={() => runAction(() => api.acceptOrder(o._id), 'Order accepted')}>Accept</button>
                              <button className="btn btn-danger btn-sm" onClick={() => setRejectModal(o)}>Reject</button>
                            </>
                          )}
                          {o.status === 'confirmed' && (
                            <button className="btn btn-primary btn-sm" onClick={() => runAction(() => api.preparingOrder(o._id), 'Marked preparing')}>Start Preparing</button>
                          )}
                          {o.status === 'preparing' && (
                            <button className="btn btn-primary btn-sm" onClick={() => runAction(() => api.readyOrder(o._id), 'Ready for pickup!')}>Ready for Pickup</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {selected && (
          <div className="card">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold">{selected.orderNumber}</h3>
              <span className={`badge status-${selected.status}`}>{selected.status.replace(/_/g, ' ')}</span>
            </div>
            <div className="text-sm text-muted mb-4">
              {selected.addressSnapshot?.label} — {selected.addressSnapshot?.line1}
            </div>
            {selected.rider && <p className="text-sm">{selected.rider.name} · {selected.riderAssignment?.state.replace(/_/g, ' ') || 'Assigned'}</p>}
            <div style={{ borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)', padding: '10px 0', marginBottom: 12 }}>
              {selected.items.map((it, idx) => (
                <div key={idx} className="flex justify-between text-sm" style={{ marginBottom: 6 }}>
                  <span>{it.name} × {it.quantity}</span>
                  <span className="font-semibold">{rs(it.lineTotalPaise)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between font-bold">
              <span>Total ({selected.paymentMethod.toUpperCase()})</span>
              <span>{rs(selected.pricing.totalPaise)}</span>
            </div>
            {['ready_for_pickup', 'rider_assigned'].includes(selected.status) && (
              <div className="mt-4">
                <button className="btn btn-secondary" onClick={async () => {
                  try {
                    const { code } = await api.pickupCode(selected._id);
                    setPickup({ orderId: selected._id, code });
                  } catch (error) {
                    setPickup(undefined);
                    showToast(error instanceof Error ? error.message : 'Pickup code unavailable.', 'error');
                  }
                }}>Show pickup code</button>
                {pickup?.orderId === selected._id && <p className="font-bold" aria-live="polite">{pickup.code}</p>}
              </div>
            )}
          </div>
        )}
      </div>

      {rejectModal && (
        <div className="modal-backdrop" onClick={() => setRejectModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Reject Order {rejectModal.orderNumber}</div>
            <div className="form-group">
              <label className="form-label">Reason</label>
              <input className="form-input" value={rejectReason} onChange={e => setRejectReason(e.target.value)} />
            </div>
            <div className="flex gap-2 justify-between">
              <button className="btn btn-secondary" onClick={() => setRejectModal(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={() => { runAction(() => api.rejectOrder(rejectModal._id, rejectReason), 'Order rejected'); setRejectModal(null); }}>
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

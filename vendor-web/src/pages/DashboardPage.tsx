import React, { useEffect, useState } from 'react';
import { api, DashboardData, Order, Store } from '../api';
import { useToast } from '../App';

const rs = (p: number) => `₹${(p / 100).toFixed(0)}`;

export default function DashboardPage() {
  const { showToast } = useToast();
  const [data, setData] = useState<DashboardData | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [d, o, s] = await Promise.all([api.dashboard(), api.orders(undefined, 1), api.stores()]);
      setData(d);
      setOrders(o.items.slice(0, 6));
      setStores(s.items);
    } catch (err: any) {
      showToast(err.message || 'Failed to load dashboard', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function toggleStore(store: Store) {
    try {
      await api.updateStore(store._id, { active: !store.active });
      showToast(`Store ${!store.active ? 'opened' : 'closed'}`, 'success');
      load();
    } catch (err: any) {
      showToast(err.message || 'Failed to update store', 'error');
    }
  }

  if (loading || !data) return <div className="spinner" />;

  const primaryStore = stores[0];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Vendor Dashboard</h1>
          <p className="page-subtitle">Today's overview for {primaryStore ? primaryStore.name : 'your store'}</p>
        </div>
        {primaryStore && (
          <div className="flex items-center gap-3">
            <span className={`badge ${primaryStore.active ? 'badge-green' : 'badge-red'}`}>
              {primaryStore.active ? 'Store Open' : 'Store Closed'}
            </span>
            <button className="btn btn-secondary btn-sm" onClick={() => toggleStore(primaryStore)}>
              {primaryStore.active ? 'Close Store' : 'Open Store'}
            </button>
          </div>
        )}
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Today's Orders</div>
          <div className="kpi-value">{data.todayOrders}</div>
          <div className="kpi-sub">{data.pending} pending</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Preparing</div>
          <div className="kpi-value">{data.preparing}</div>
          <div className="kpi-sub">{data.completed} completed</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Today's Sales</div>
          <div className="kpi-value text-green">{rs(data.todaySalesPaise)}</div>
          <div className="kpi-sub">{data.cancelled} cancelled</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active Products</div>
          <div className="kpi-value">{data.activeProducts}</div>
          <div className="kpi-sub">{data.lowStock} low · {data.outOfStock} out</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Pending Payout</div>
          <div className="kpi-value">{rs(data.pendingSettlementPaise)}</div>
          <div className="kpi-sub">{data.pendingSettlements} settlements</div>
        </div>
      </div>

      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h2 className="section-title" style={{ marginBottom: 0 }}>Recent Orders</h2>
          <button className="btn btn-secondary btn-sm" onClick={load}>Refresh</button>
        </div>
        {orders.length === 0 ? (
          <div className="empty-state">No orders yet today.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order #</th>
                  <th>Items</th>
                  <th>Total</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th>Placed</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(o => (
                  <tr key={o._id}>
                    <td className="font-semibold">{o.orderNumber}</td>
                    <td>{o.items.length} items</td>
                    <td className="font-semibold">{rs(o.pricing.totalPaise)}</td>
                    <td><span className="badge badge-grey">{o.paymentMethod.toUpperCase()}</span></td>
                    <td><span className={`badge status-${o.status}`}>{o.status.replace(/_/g, ' ')}</span></td>
                    <td className="text-muted text-sm">{new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

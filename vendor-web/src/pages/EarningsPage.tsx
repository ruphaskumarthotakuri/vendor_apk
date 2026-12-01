import React, { useEffect, useState } from 'react';
import { api, EarningsData, Settlement } from '../api';
import { useToast } from '../App';

const rs = (p: number) => `₹${(p / 100).toFixed(2)}`;

export default function EarningsPage() {
  const { showToast } = useToast();
  const [earnings, setEarnings] = useState<EarningsData | null>(null);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([api.earnings(), api.settlements()])
      .then(([e, s]) => { setEarnings(e); setSettlements(s.items); })
      .catch(err => showToast(err.message, 'error'))
      .finally(() => setLoading(false));
  }, []);

  if (loading || !earnings) return <div className="spinner" />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Earnings &amp; Settlements</h1>
          <p className="page-subtitle">Delivered order revenue, platform commission, and payouts</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Delivered Orders</div>
          <div className="kpi-value">{earnings.orderCount}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Gross Sales</div>
          <div className="kpi-value">{rs(earnings.grossSalesPaise)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Platform Commission</div>
          <div className="kpi-value text-danger">-{rs(earnings.platformCommissionPaise)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Net Earnings</div>
          <div className="kpi-value text-green">{rs(earnings.netEarningsPaise)}</div>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Settlement History</h2>
        {settlements.length === 0 ? (
          <div className="empty-state">No settlements recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Period</th><th>Net Payout</th><th>Status</th><th>Paid On</th></tr>
              </thead>
              <tbody>
                {settlements.map(s => (
                  <tr key={s._id}>
                    <td>{new Date(s.periodStart).toLocaleDateString()} – {new Date(s.periodEnd).toLocaleDateString()}</td>
                    <td className="font-semibold">{rs(s.netEarningsPaise)}</td>
                    <td><span className={`badge ${s.status === 'paid' ? 'badge-green' : 'badge-orange'}`}>{s.status}</span></td>
                    <td className="text-muted text-sm">{s.paidAt ? new Date(s.paidAt).toLocaleDateString() : '—'}</td>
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

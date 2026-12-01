import React, { useEffect, useState } from 'react';
import { api, EarningsData, Settlement } from '../api';
import { useToast } from '../App';

const rs = (p: number) => `₹${(p / 100).toFixed(2)}`;
const date = (value: string) => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });

export default function EarningsPage() {
  const { showToast } = useToast();
  const [earnings, setEarnings] = useState<EarningsData | null>(null);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState({ from: '', to: '' });
  const [statement, setStatement] = useState<Settlement | null>(null);
  const [error, setError] = useState('');

  function load(from?: string, to?: string) {
    setLoading(true);
    setError('');
    Promise.all([api.earnings(from, to), api.settlements()])
      .then(([e, s]) => { setEarnings(e); setSettlements(s.items); })
      .catch(err => { setError(err.message); showToast(err.message, 'error'); })
      .finally(() => setLoading(false));
  }
  useEffect(() => { load(); }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Earnings &amp; Settlements</h1>
          <p className="page-subtitle">Delivered order revenue, platform commission, and payouts</p>
        </div>
      </div>

      <form className="vendor-tools" onSubmit={event => { event.preventDefault(); load(range.from, range.to); }}>
        <label>From<input className="form-input" type="date" value={range.from} onChange={event => setRange({ ...range, from: event.target.value })} /></label>
        <label>To<input className="form-input" type="date" min={range.from || undefined} value={range.to} onChange={event => setRange({ ...range, to: event.target.value })} /></label>
        <button className="btn btn-secondary" disabled={loading}>Filter earnings</button>
      </form>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {loading ? <div className="spinner" /> : earnings && <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">COD Cash Collected</div>
          <div className="kpi-value">{rs(earnings.cashCollectedPaise)}</div>
        </div>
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
      </div>}

      <div className="card">
        <h2 className="section-title">Settlement History</h2>
        {settlements.length === 0 ? (
          <div className="empty-state">No settlements recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Store / Period</th><th>Net Payout</th><th>Status</th><th>Paid On</th><th>Statement</th></tr>
              </thead>
              <tbody>
                {settlements.map(s => (
                  <tr key={s._id}>
                    <td>{s.store?.name && <strong>{s.store.name}<br /></strong>}{date(s.periodStart)} – {date(s.periodEnd)}</td>
                    <td className="font-semibold">{rs(s.netEarningsPaise)}</td>
                    <td><span className={`badge ${s.status === 'paid' ? 'badge-green' : 'badge-orange'}`}>{s.status}</span></td>
                    <td className="text-muted text-sm">{s.paidAt ? date(s.paidAt) : '—'}{s.transactionRef && <div>{s.transactionRef}</div>}</td>
                    <td><button className="btn btn-secondary btn-sm" onClick={() => setStatement(s)}>View orders</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {statement && <section className="card" style={{ marginTop: 12 }} aria-label="Settlement statement">
        <div className="vendor-tools"><h2 className="section-title">Statement for {date(statement.periodStart)} – {date(statement.periodEnd)}</h2>
          <button className="btn btn-secondary btn-sm" onClick={() => setStatement(null)}>Close</button></div>
        {statement.statementOrders?.length ? <div className="table-wrap"><table>
          <thead><tr><th>Order</th><th>Sales</th><th>Cash collected</th><th>Discount</th><th>Commission</th><th>Refund adjustment</th><th>Vendor earnings</th></tr></thead>
          <tbody>{statement.statementOrders.map(row => <tr key={row.orderNumber}><td>{row.orderNumber}</td><td>{rs(row.grossPaise)}</td><td>{rs(row.cashPaise)}</td><td>{rs(row.discountPaise)}</td><td>{rs(row.commissionPaise)}</td><td>{rs(row.refundPaise)}</td><td>{rs(row.netPaise)}</td></tr>)}</tbody>
        </table></div> : <p className="text-muted">This settlement has no itemized orders.</p>}
      </section>}
    </div>
  );
}

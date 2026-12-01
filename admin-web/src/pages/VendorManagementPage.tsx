import { useEffect, useState } from 'react';
import { api, formatPaise, statusBadgeClass } from '../api';

export function VendorManagementPage({ section }: { section: 'vendor-approvals' | 'product-approvals' | 'settlements' }) {
  const [registrations, setRegistrations] = useState<any[]>([]);
  const [productReqs, setProductReqs] = useState<any[]>([]);
  const [settlements, setSettlements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  async function load() {
    setLoading(true);
    try {
      if (section === 'vendor-approvals') {
        const res = await api<{ items: any[] }>('/admin/vendor-registrations');
        setRegistrations(res.items);
      } else if (section === 'product-approvals') {
        const res = await api<{ items: any[] }>('/admin/product-approval-requests');
        setProductReqs(res.items);
      } else {
        const res = await api<{ items: any[] }>('/admin/settlements');
        setSettlements(res.items);
      }
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [section]);

  async function act(path: string, body?: any) {
    setMsg('');
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body || {}) });
      load();
    } catch (e: any) {
      setMsg(e.message);
    }
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2>
            {section === 'vendor-approvals' && 'Vendor Registrations'}
            {section === 'product-approvals' && 'Vendor Product Approvals'}
            {section === 'settlements' && 'Vendor Settlements'}
          </h2>
          {msg && <p className="muted" style={{ color: '#b91c1c' }}>{msg}</p>}
        </div>
        <button className="btn btn-secondary" onClick={load}>Refresh</button>
      </div>

      {loading ? <p className="muted">Loading...</p> : section === 'vendor-approvals' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Shop Name</th><th>Owner</th><th>Phone</th><th>Village</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {registrations.map(r => (
                <tr key={r._id}>
                  <td><strong>{r.shopName}</strong><div className="muted">{r.shopCategory}</div></td>
                  <td>{r.ownerName}</td>
                  <td>{r.phone}</td>
                  <td>{r.villageName}</td>
                  <td><span className={statusBadgeClass(r.status === 'approved' ? 'paid' : r.status === 'rejected' ? 'failed' : 'pending')}>{r.status}</span></td>
                  <td>
                    {r.status === 'pending' && (
                      <div className="row gap-sm">
                        <button className="btn btn-primary btn-sm" onClick={() => act(`/admin/vendor-registrations/${r._id}/approve`)}>Approve</button>
                        <button className="btn btn-danger btn-sm" onClick={() => act(`/admin/vendor-registrations/${r._id}/reject`, { reason: 'Incomplete details' })}>Reject</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {registrations.length === 0 && <tr><td colSpan={6} className="muted">No vendor registrations yet.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : section === 'product-approvals' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Product</th><th>Store</th><th>Unit</th><th>MRP / Price</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {productReqs.map(req => (
                <tr key={req._id}>
                  <td><strong>{req.product?.name}</strong><div className="muted">{req.product?.nameTe || req.product?.sku}</div></td>
                  <td>{req.storeId?.name || '—'}</td>
                  <td>{req.product?.unit}</td>
                  <td>{formatPaise(req.product?.mrpPaise)} / {formatPaise(req.product?.pricePaise)}</td>
                  <td><span className={statusBadgeClass(req.status === 'approved' ? 'paid' : req.status === 'rejected' ? 'failed' : 'pending')}>{req.status}</span></td>
                  <td>
                    {req.status === 'pending' && (
                      <div className="row gap-sm">
                        <button className="btn btn-primary btn-sm" onClick={() => act(`/admin/product-approval-requests/${req._id}/approve`)}>Approve</button>
                        <button className="btn btn-danger btn-sm" onClick={() => act(`/admin/product-approval-requests/${req._id}/reject`, { note: 'Invalid details' })}>Reject</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {productReqs.length === 0 && <tr><td colSpan={6} className="muted">No product requests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Vendor</th><th>Store</th><th>Gross Sales</th><th>Commission</th><th>Net Payout</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {settlements.map(s => (
                <tr key={s._id}>
                  <td>{s.vendor?.name || '—'}</td>
                  <td>{s.store?.name || '—'}</td>
                  <td>{formatPaise(s.grossSalesPaise)}</td>
                  <td>{formatPaise(s.platformCommissionPaise)}</td>
                  <td><strong>{formatPaise(s.netEarningsPaise)}</strong></td>
                  <td><span className={statusBadgeClass(s.status)}>{s.status}</span></td>
                  <td>
                    {s.status !== 'paid' && (
                      <button className="btn btn-primary btn-sm" onClick={() => act(`/admin/settlements/${s._id}/mark-paid`)}>Mark Paid</button>
                    )}
                  </td>
                </tr>
              ))}
              {settlements.length === 0 && <tr><td colSpan={7} className="muted">No settlements yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

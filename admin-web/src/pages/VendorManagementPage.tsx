import { useEffect, useState } from 'react';
import { CodReport } from './AdminReports';
import { api, formatPaise, statusBadgeClass } from '../api';

export function VendorManagementPage({ section }: { section: 'vendor-approvals' | 'settlements' }) {
  const [registrations, setRegistrations] = useState<any[]>([]);
  const [settlements, setSettlements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [villages, setVillages] = useState<{ _id: string; name: string; district?: string; active: boolean }[]>([]);
  const [vendors, setVendors] = useState<{ _id: string; name: string; email?: string }[]>([]);
  const [stores, setStores] = useState<{ _id: string; name: string }[]>([]);
  const [selection, setSelection] = useState<Record<string, { villageId?: string; email?: string }>>({});
  const [period, setPeriod] = useState({ storeId: '', from: '', to: '' });
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [resetVendor, setResetVendor] = useState('');
  const [resetUrl, setResetUrl] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      if (section === 'vendor-approvals') {
        const [res, villageData, vendorData] = await Promise.all([api<{ items: any[] }>('/admin/vendor-registrations'),
          api<{ villages: typeof villages }>('/admin/villages'), api<{ vendors: typeof vendors }>('/admin/vendors')]);
        setRegistrations(res.items);
        setVillages(villageData.villages.filter(v => v.active));
        setVendors(vendorData.vendors);
      } else {
        const [res, storeData] = await Promise.all([api<{ items: any[] }>('/admin/settlements'), api<{ stores: typeof stores }>('/admin/stores')]);
        setSettlements(res.items);
        setStores(storeData.stores);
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
    setBusy(true);
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body || {}) });
      await load();
    } catch (e: any) {
      setMsg(e.message);
    } finally { setBusy(false); }
  }

  async function issueReset() {
    setMsg(''); setResetUrl(''); setBusy(true);
    try {
      const result = await api<{ resetUrl: string }>(`/admin/vendors/${resetVendor}/password-reset`, { method: 'POST' });
      setResetUrl(result.resetUrl);
    } catch (error) { setMsg(error instanceof Error ? error.message : 'Unable to create reset link.'); }
    finally { setBusy(false); }
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2>
            {section === 'vendor-approvals' && 'Vendor Registrations'}
            {section === 'settlements' && 'Vendor Settlements'}
          </h2>
          {msg && <p className="muted" style={{ color: '#b91c1c' }}>{msg}</p>}
        </div>
        <button className="btn btn-secondary" onClick={load}>Refresh</button>
      </div>

      {section === 'vendor-approvals' && <div className="card" style={{ marginBlock: 12 }}>
        <h3>Vendor password reset</h3>
        <div className="row gap-sm">
          <select className="input" aria-label="Vendor account" value={resetVendor} onChange={event => { setResetVendor(event.target.value); setResetUrl(''); }}>
            <option value="">Select a vendor</option>{vendors.map(v => <option key={v._id} value={v._id}>{v.name}{v.email ? ` · ${v.email}` : ''}</option>)}
          </select>
          <button className="btn btn-secondary" disabled={!resetVendor || busy} onClick={issueReset}>Create one-time reset link</button>
        </div>
        {resetUrl && <div className="field"><p>Share the link privately with the verified vendor. It expires in one hour.</p>
          <input className="input" aria-label="One-time reset link" readOnly value={resetUrl} onFocus={event => event.target.select()} />
          <button className="btn btn-secondary" onClick={async () => {
            try { await navigator.clipboard.writeText(resetUrl); } catch { setMsg('Select the link and copy it manually.'); }
          }}>Copy link</button>
        </div>}
      </div>}

      {section === 'settlements' && <CodReport />}

      {section === 'settlements' && <form className="row gap-sm" style={{ flexWrap: 'wrap', marginBlock: 12 }} onSubmit={event => {
        event.preventDefault(); void act('/admin/settlements', period);
      }}>
        <label>Store<select className="input" required value={period.storeId} onChange={event => setPeriod({ ...period, storeId: event.target.value })}>
          <option value="">Select store</option>{stores.map(store => <option key={store._id} value={store._id}>{store.name}</option>)}
        </select></label>
        <label>From<input type="date" className="input" required value={period.from} onChange={event => setPeriod({ ...period, from: event.target.value })} /></label>
        <label>To<input type="date" className="input" required min={period.from || undefined} value={period.to} onChange={event => setPeriod({ ...period, to: event.target.value })} /></label>
        <button className="btn btn-primary" disabled={busy}>Generate COD statement</button>
      </form>}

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
                  <td>{r.ownerName}<div className="muted">{r.email || 'Email needed'}</div></td>
                  <td>{r.phone}</td>
                  <td>{r.villageName}{r.pinCode ? ` · ${r.pinCode}` : ''}<div className="muted">{r.shopAddress}</div></td>
                  <td><span className={statusBadgeClass(r.status === 'approved' ? 'paid' : r.status === 'rejected' ? 'failed' : 'pending')}>{r.status}</span></td>
                  <td>
                    {r.status === 'pending' && (
                      <div className="row gap-sm">
                        {!r.village && !(r.villageName && r.district && r.pinCode && r.coordinates?.length === 2) && <select className="input" aria-label={`Village for ${r.shopName}`} value={selection[r._id]?.villageId || ''} onChange={event => setSelection({ ...selection, [r._id]: { ...selection[r._id], villageId: event.target.value } })}>
                          <option value="">Choose village</option>{villages.map(v => <option key={v._id} value={v._id}>{v.name}{v.district ? `, ${v.district}` : ''}</option>)}
                        </select>}
                        {!r.email && <input className="input" type="email" aria-label={`Email for ${r.shopName}`} value={selection[r._id]?.email || ''} onChange={event => setSelection({ ...selection, [r._id]: { ...selection[r._id], email: event.target.value } })} />}
                        <button className="btn btn-primary btn-sm" disabled={busy || !(r.village || selection[r._id]?.villageId || (r.villageName && r.district && r.pinCode && r.coordinates?.length === 2)) || !(r.email || selection[r._id]?.email)} onClick={() => act(`/admin/vendor-registrations/${r._id}/approve`, selection[r._id])}>Approve</button>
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
                      <div className="row gap-sm"><input className="input" aria-label="Payout reference" placeholder="Payout reference" value={receipts[s._id] || ''} onChange={event => setReceipts({ ...receipts, [s._id]: event.target.value })} />
                        <button className="btn btn-primary btn-sm" disabled={busy || !receipts[s._id]?.trim()} onClick={() => act(`/admin/settlements/${s._id}/mark-paid`, { transactionRef: receipts[s._id] })}>Mark Paid</button></div>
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

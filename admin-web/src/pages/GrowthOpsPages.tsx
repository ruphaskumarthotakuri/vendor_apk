import { FormEvent, useEffect, useState } from 'react';
import { api, formatDateTime, formatPaise, statusBadgeClass } from '../api';
import { SupportWorkspace } from './SupportWorkspace';
import { CodReport } from './AdminReports';

export function GrowthOpsPages({
  section,
}: {
  section: 'riders' | 'coupons' | 'promotions' | 'customers' | 'support' | 'reports' | 'settings';
}) {
  const [data, setData] = useState<any>({});
  const [villages, setVillages] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [rName, setRName] = useState('');
  const [rPhone, setRPhone] = useState('');
  const [rVillage, setRVillage] = useState('');

  const [cCode, setCCode] = useState('');
  const [cValue, setCValue] = useState('1500');

  const [pTitle, setPTitle] = useState('');
  const [pSub, setPSub] = useState('');
  const [pCode, setPCode] = useState('');

  const [settingsForm, setSettingsForm] = useState<any>(null);

  async function load() {
    setError('');
    try {
      if (section === 'riders') {
        const [r, v] = await Promise.all([api('/admin/riders'), api('/admin/villages')]);
        setData({ riders: r.riders }); setVillages(v.villages);
        if (!rVillage && v.villages.length) setRVillage(v.villages[0]._id);
      } else if (section === 'coupons') {
        setData(await api('/admin/coupons'));
      } else if (section === 'promotions') {
        setData(await api('/admin/promotions'));
      } else if (section === 'customers') {
        setData(await api('/admin/customers'));
      } else if (section === 'reports') {
        setData(await api('/admin/reports'));
      } else if (section === 'settings') {
        const res = await api<{ settings: any }>('/admin/settings');
        setSettingsForm(res.settings);
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, [section]);

  async function createRider(e: FormEvent) {
    e.preventDefault(); setError(''); setNotice('');
    try {
      await api('/admin/riders', { method: 'POST', body: JSON.stringify({ name: rName, phone: rPhone, villageId: rVillage }) });
      setRName(''); setRPhone(''); setNotice('Rider added.'); await load();
    } catch (err: any) { setError(err.message); }
  }

  async function createCoupon(e: FormEvent) {
    e.preventDefault(); setError(''); setNotice('');
    try {
      await api('/admin/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: cCode, type: 'fixed', value: Number(cValue), minimumPaise: 5000,
          startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      });
      setCCode(''); setNotice('Coupon created.'); await load();
    } catch (err: any) { setError(err.message); }
  }

  async function createPromotion(e: FormEvent) {
    e.preventDefault(); setError(''); setNotice('');
    try {
      await api('/admin/promotions', { method: 'POST', body: JSON.stringify({ title: pTitle, subtitle: pSub, couponCode: pCode }) });
      setPTitle(''); setPSub(''); setPCode(''); setNotice('Promotion created.'); await load();
    } catch (err: any) { setError(err.message); }
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault(); setError(''); setNotice('');
    try {
      await api('/admin/settings', { method: 'PUT', body: JSON.stringify(settingsForm) });
      setNotice('Business settings saved.');
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {section === 'riders' && (
        <>
          <form className="card form-grid" onSubmit={createRider}>
            <div className="field"><label>Rider Name</label><input className="input" required value={rName} onChange={e => setRName(e.target.value)} /></div>
            <div className="field"><label>Phone</label><input className="input" required value={rPhone} onChange={e => setRPhone(e.target.value)} /></div>
            <div className="field">
              <label>Village</label>
              <select className="select" value={rVillage} onChange={e => setRVillage(e.target.value)}>
                {villages.map(v => <option key={v._id} value={v._id}>{v.name}</option>)}
              </select>
            </div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Rider</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Phone</th><th>Status</th></tr></thead>
              <tbody>{(data.riders || []).map((r: any) => <tr key={r._id}><td><strong>{r.name}</strong></td><td>{r.phone}</td><td><span className={statusBadgeClass(r.active ? 'delivered' : 'cancelled')}>{r.active ? 'Active' : 'Inactive'}</span></td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}

      {section === 'coupons' && (
        <>
          <form className="card form-grid" onSubmit={createCoupon}>
            <div className="field"><label>Coupon Code</label><input className="input" required value={cCode} onChange={e => setCCode(e.target.value)} placeholder="GRAM15" /></div>
            <div className="field"><label>Discount (paise)</label><input className="input" type="number" value={cValue} onChange={e => setCValue(e.target.value)} /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Coupon</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Code</th><th>Type</th><th>Value</th><th>Min Order</th></tr></thead>
              <tbody>{(data.coupons || []).map((c: any) => <tr key={c._id}><td><strong>{c.code}</strong></td><td>{c.type}</td><td>{c.type === 'fixed' ? formatPaise(c.value) : `${c.value}%`}</td><td>{formatPaise(c.minimumPaise)}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}

      {section === 'promotions' && (
        <>
          <form className="card form-grid" onSubmit={createPromotion}>
            <div className="field"><label>Title</label><input className="input" required value={pTitle} onChange={e => setPTitle(e.target.value)} /></div>
            <div className="field"><label>Subtitle</label><input className="input" value={pSub} onChange={e => setPSub(e.target.value)} /></div>
            <div className="field"><label>Coupon Code</label><input className="input" value={pCode} onChange={e => setPCode(e.target.value)} /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Promotion</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Title</th><th>Subtitle</th><th>Coupon</th></tr></thead>
              <tbody>{(data.promotions || []).map((p: any) => <tr key={p._id}><td><strong>{p.title}</strong></td><td>{p.subtitle}</td><td>{p.couponCode || '—'}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}

      {section === 'customers' && (
        <div className="card table-wrap">
          <table>
            <thead><tr><th>Contact</th><th>Name</th><th>Orders</th><th>Total Spend</th><th>Joined</th></tr></thead>
            <tbody>
              {(data.customers || []).map((c: any) => (
                <tr key={c._id}>
                  <td><strong>{c.email || c.phone || '—'}</strong></td>
                  <td>{c.name || '—'}</td>
                  <td>{c.orderCount}</td>
                  <td>{formatPaise(c.totalPaise)}</td>
                  <td>{formatDateTime(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {section === 'support' && <SupportWorkspace />}

      {section === 'reports' && <CodReport />}
      {section === 'reports' && (
        <div className="split-layout">
          <div className="card table-wrap">
            <strong style={{ display: 'block', marginBottom: 8 }}>Orders by Status</strong>
            <table>
              <thead><tr><th>Status</th><th>Count</th><th>Total</th></tr></thead>
              <tbody>{(data.byStatus || []).map((r: any) => <tr key={r._id}><td>{r._id}</td><td>{r.count}</td><td>{formatPaise(r.totalPaise)}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="card table-wrap">
            <strong style={{ display: 'block', marginBottom: 8 }}>Revenue by Payment Method</strong>
            <table>
              <thead><tr><th>Method</th><th>Count</th><th>Total</th></tr></thead>
              <tbody>{(data.byPaymentMethod || []).map((r: any) => <tr key={r._id}><td>{r._id?.toUpperCase()}</td><td>{r.count}</td><td>{formatPaise(r.totalPaise)}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'settings' && settingsForm && (
        <form className="card form-grid" onSubmit={saveSettings}>
          <div className="field"><label>Brand Name</label><input className="input" value={settingsForm.brandName || ''} onChange={e => setSettingsForm({ ...settingsForm, brandName: e.target.value })} /></div>
          <div className="field"><label>Support Phone</label><input className="input" value={settingsForm.supportPhone || ''} onChange={e => setSettingsForm({ ...settingsForm, supportPhone: e.target.value })} /></div>
          <div className="field"><label>ETA (minutes)</label><input className="input" type="number" value={settingsForm.estimatedDeliveryMinutes || 18} onChange={e => setSettingsForm({ ...settingsForm, estimatedDeliveryMinutes: Number(e.target.value) })} /></div>
          <div className="field"><label>Max Radius (m)</label><input className="input" type="number" max={3000} value={settingsForm.maxRadiusMetres || 3000} onChange={e => setSettingsForm({ ...settingsForm, maxRadiusMetres: Number(e.target.value) })} /></div>
          <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Save Settings</button></div>
        </form>
      )}
    </div>
  );
}

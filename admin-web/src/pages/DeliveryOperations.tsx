import { useEffect, useState, type FormEvent } from 'react';
import { API_BASE, api, formatDateTime, formatPaise, getToken } from '../api';

type Rider = { _id: string; name: string; phone: string; vehicle: string; approval: string; online: boolean; available: boolean; residence?: string; emergencyPhone?: string };
type Assignment = { _id: string; rider: string; orderNumber: string; state: string };
type Summary = {
  riders: Rider[];
  locations: { rider: string; point: { coordinates: [number, number] }; capturedAt: string }[];
  documents: { rider: string; kind: string }[];
  assignments: Assignment[];
};
type Order = { _id: string; orderNumber: string; status: string; rider?: string; riderAssignment?: string; dispatchIssue?: string };
type Settings = { automatic: boolean; vehicleTypes: string[] } & Partial<Record<keyof typeof numericSettings, number | null>>;
type Finance = { outstandingCashPaise: number; pendingPayoutPaise: number };
const endpoint = '/admin/delivery';
const numericSettings = {
  offerSeconds: 'Offer timeout (seconds)', searchMetres: 'Rider search radius (metres)', basePaise: 'Base earning (paise)', perKmPaise: 'Earning per km (paise)',
  peakBonusPaise: 'Peak bonus (paise)', peakStartMinute: 'Peak start (minutes after midnight)', peakEndMinute: 'Peak end (minutes after midnight)',
  cashLimitPaise: 'Maximum cash held (paise)', idleLocationSeconds: 'Idle GPS interval (seconds)', activeLocationSeconds: 'Active GPS interval (seconds)',
  codeMinutes: 'Handover code validity (minutes)', codeAttempts: 'Maximum code attempts',
} as const;
const write = (path: string, body: unknown, method = 'POST') => api(`${endpoint}${path}`, { method, body: JSON.stringify(body) });

async function download(rider: string, kind: string) {
  const response = await fetch(`${API_BASE}${endpoint}/riders/${rider}/documents/${kind}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!response.ok) throw new Error('Unable to download this document.');
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${kind}.${blob.type === 'application/pdf' ? 'pdf' : blob.type === 'image/png' ? 'png' : 'jpg'}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DeliveryOperations({ refreshTick }: { refreshTick: number }) {
  const [summary, setSummary] = useState<Summary>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [settings, setSettings] = useState<Settings>();
  const [events, setEvents] = useState<{ _id: string; detail: string; createdAt: string }[]>([]);
  const [rider, setRider] = useState('');
  const [order, setOrder] = useState('');
  const [reason, setReason] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [recipient, setRecipient] = useState('');
  const [villages, setVillages] = useState<{ _id: string; name: string }[]>([]);
  const [villageId, setVillageId] = useState('');
  const [decision, setDecision] = useState('approved');
  const [finance, setFinance] = useState<Finance>();
  const [kind, setKind] = useState('deposit');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = summary?.riders.find(item => item._id === rider);
  const assignment = summary?.assignments.find(item => item.rider === rider);
  const point = summary?.locations.find(item => item.rider === rider);
  const handleError = (error: unknown) => setError(error instanceof Error ? error.message : 'Operation failed.');

  async function load() {
    const [nextSummary, nextOrders, exceptions] = await Promise.all([
      api<Summary>(`${endpoint}/riders`), api<{ orders: Order[] }>('/admin/orders'), api<{ events: typeof events }>(`${endpoint}/exceptions`),
    ]);
    setSummary(nextSummary);
    setOrders(nextOrders.orders.filter(item => ['confirmed', 'preparing', 'ready_for_pickup'].includes(item.status) && !item.rider && !item.riderAssignment));
    setEvents(exceptions.events);
  }
  useEffect(() => {
    void api<{ settings: Settings }>(`${endpoint}/settings`).then(result => setSettings(result.settings)).catch(handleError);
    void api<{ villages: typeof villages }>('/admin/villages').then(result => setVillages(result.villages)).catch(handleError);
  }, []);
  useEffect(() => { void load().catch(handleError); }, [refreshTick]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load().catch(handleError);
    }, 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setFinance(undefined);
    if (!rider) return;
    let cancelled = false;
    void api<Finance>(`${endpoint}/riders/${rider}/finance`).then(result => { if (!cancelled) setFinance(result); }).catch(handleError);
    return () => { cancelled = true; };
  }, [rider, refreshTick]);

  async function run(action: () => Promise<unknown>) {
    setError(''); setBusy(true);
    try { await action(); await load(); }
    catch (err) { handleError(err); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent, action: () => Promise<unknown>) { event.preventDefault(); void run(action); }

  return <div style={{ display: 'grid', gap: 16 }}>
    {error && <div role="alert" className="alert alert-error">{error}</div>}
    <section className="card">
      <h2>Dispatch queue</h2>
      <p>{orders.length} unassigned · {summary?.assignments.length ?? '—'} open assignments · {summary?.riders.filter(item => item.online).length ?? '—'} online</p>
      <button className="btn btn-secondary" onClick={() => void load().catch(handleError)} disabled={busy}>Refresh</button>
      <form className="form-grid" onSubmit={event => submit(event, () => write('/offers', { orderId: order, riderId: rider }))}>
        <label className="field">Order<select required className="input" value={order} onChange={event => setOrder(event.target.value)}>
          <option value="">Choose an order</option>{orders.map(item => <option key={item._id} value={item._id}>{item.orderNumber} · {item.status.replaceAll('_', ' ')}{item.dispatchIssue ? ` · ${item.dispatchIssue.replaceAll('_', ' ').toLowerCase()}` : ''}</option>)}
        </select></label>
        <label className="field">Rider<select className="input" required disabled={busy} value={rider} onChange={event => { setRider(event.target.value); setReason(''); setRefundReference(''); }}>
          <option value="">Choose a rider</option>{summary?.riders.map(item => <option key={item._id} value={item._id}>{item.name} · {item.approval} · {item.online ? 'Online' : 'Offline'}</option>)}
        </select></label>
        <button className="btn btn-primary" disabled={busy || !selected?.online || !selected.available || Boolean(assignment)}>Send delivery offer</button>
      </form>
    </section>
    {selected && <section className="card">
      <h2>{selected.name}</h2>
      <p>{selected.phone} · {selected.vehicle} · {selected.approval}</p>
      {selected.approval === 'approved' && <button className="btn btn-secondary" disabled={busy || reason.trim().length < 3} onClick={() =>
        void run(() => write(`/riders/${rider}/availability`, { available: !selected.available, reason }, 'PUT'))}>
        {selected.available ? 'Pause new delivery offers' : 'Allow new delivery offers'}
      </button>}
      {selected.residence && <p>{selected.residence}</p>}
      {selected.emergencyPhone && <p>Emergency contact {selected.emergencyPhone}</p>}
      {point && <p><a href={`https://www.google.com/maps/search/?api=1&query=${point.point.coordinates[1]},${point.point.coordinates[0]}`} target="_blank" rel="noreferrer">View last location</a> · {formatDateTime(point.capturedAt)}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {summary?.documents.filter(doc => doc.rider === rider).map(doc => <button key={doc.kind} className="btn btn-secondary" disabled={busy} onClick={() => void run(() => download(rider, doc.kind))}>Download {doc.kind}</button>)}
      </div>
      <form className="form-grid" onSubmit={event => submit(event, () => write(`/riders/${rider}/approval`, { approval: decision, detail: reason }, 'PUT'))}>
        <label className="field">Approval decision<select className="input" value={decision} onChange={event => setDecision(event.target.value)}>
          {['approved', 'rejected', 'suspended', 'pending'].map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label className="field">Reason<input className="input" required minLength={3} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <button className="btn btn-secondary" disabled={busy}>Save approval</button>
      </form>
      {!assignment && <form className="form-grid" onSubmit={event => submit(event, () => write(`/riders/${rider}/operating-area`, { villageId, reason }, 'PUT'))}>
        <label className="field">Operating village<select className="input" required value={villageId} onChange={event => setVillageId(event.target.value)}>
          <option value="">Choose a village</option>{villages.map(village => <option key={village._id} value={village._id}>{village.name}</option>)}
        </select></label>
        <button className="btn btn-secondary" disabled={busy || reason.trim().length < 3}>Update operating area</button>
      </form>}
      {assignment && <div>
        <h3>{assignment.orderNumber} · {assignment.state.replaceAll('_', ' ')}</h3>
        {['offered', 'accepted', 'pickup_arrived'].includes(assignment.state) && <button className="btn btn-secondary" disabled={busy} onClick={() => void run(() => write(`/offers/${assignment._id}/release`, {}))}>Release for reassignment</button>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {([
            ['reissue-code', 'Reissue handover code', ['pickup_arrived', 'delivery_arrived']],
            ['record-return', 'Record return', ['out_for_delivery', 'delivery_arrived']],
            ['complete-exception', 'Complete as exception', ['delivery_arrived']],
          ] as const).map(([operation, label, states]) => states.some(state => state === assignment.state) &&
            <button key={operation} className="btn btn-secondary" disabled={busy || reason.trim().length < 8} onClick={() => void run(async () => {
              await write(`/assignments/${assignment._id}/resolve`, {
                operation, reason, refundReference: operation === 'record-return' ? refundReference.trim() || undefined : undefined,
              });
              if (operation === 'record-return') setRefundReference('');
            })}>{label}</button>)}
        </div>
        {['out_for_delivery', 'delivery_arrived'].includes(assignment.state) && <label className="field">
          Platform refund receipt for a refund already paid to the customer
          <input className="input" maxLength={100} value={refundReference} onChange={event => setRefundReference(event.target.value)} />
        </label>}
        {['out_for_delivery', 'delivery_arrived'].includes(assignment.state) && <form className="form-grid" onSubmit={event =>
          submit(event, () => write(`/assignments/${assignment._id}/handover`, { recipient, reason }))}>
          <label className="field">Replacement rider<select className="input" required value={recipient} onChange={event => setRecipient(event.target.value)}>
            <option value="">Choose rider</option>{summary?.riders.filter(item => item._id !== rider && item.online && item.approval === 'approved').map(item =>
              <option key={item._id} value={item._id}>{item.name}</option>)}
          </select></label>
          <p>Confirm after the replacement rider has received the package. Previously collected cash stays with the original rider.</p>
          <button className="btn btn-secondary" disabled={busy || reason.trim().length < 8}>Record package handover</button>
        </form>}
      </div>}
      {finance && <>
        <h3>Cash and payouts</h3>
        <p>Cash to deposit {formatPaise(finance.outstandingCashPaise)} · Pending payout {formatPaise(finance.pendingPayoutPaise)}</p>
        <form className="form-grid" onSubmit={event => submit(event, async () => {
          await write(`/riders/${rider}/finance`, { kind, amountPaise: Number(amount), reference });
          setFinance(await api<Finance>(`${endpoint}/riders/${rider}/finance`));
          setAmount(''); setReference('');
        })}>
          <label className="field">Record type<select className="input" value={kind} onChange={event => setKind(event.target.value)}><option value="deposit">Cash deposit</option><option value="payout">Rider payout</option><option value="incentive">Incentive</option><option value="deduction">Deduction</option></select></label>
          <label className="field">Amount in paise<input className="input" required type="number" step="1" min="1" value={amount} onChange={event => setAmount(event.target.value)} /></label>
          <label className="field">Receipt or payout reference<input className="input" required minLength={3} value={reference} onChange={event => setReference(event.target.value)} /></label>
          <button className="btn btn-primary" disabled={busy}>Record transaction</button>
        </form>
      </>}
    </section>}
    <section className="card"><h2>Reported delivery issues</h2>
      {events.length ? <ul>{events.map(event => <li key={event._id}>{formatDateTime(event.createdAt)} · {event.detail}</li>)}</ul> : <p>No issues reported.</p>}
    </section>
    {settings && <section className="card"><h2>Dispatch settings</h2>
      <form className="form-grid" onSubmit={event => submit(event, () => write('/settings', settings, 'PUT'))}>
        <label><input type="checkbox" checked={settings.automatic} onChange={event => setSettings({ ...settings, automatic: event.target.checked })} /> Automatic dispatch</label>
        {(Object.keys(numericSettings) as (keyof typeof numericSettings)[]).map(field => <label key={field} className="field">{numericSettings[field]}
          <input className="input" type="number" required={field !== 'cashLimitPaise'} value={settings[field] ?? ''} onChange={event => setSettings({ ...settings, [field]: event.target.value === '' ? (field === 'cashLimitPaise' ? null : undefined) : Number(event.target.value) })} />
        </label>)}
        <fieldset><legend>Approved vehicles</legend>
          {['motorcycle', 'scooter', 'bicycle'].map(vehicle => <label key={vehicle}><input type="checkbox" checked={settings.vehicleTypes.includes(vehicle)}
            onChange={event => setSettings({ ...settings, vehicleTypes: event.target.checked ? [...settings.vehicleTypes, vehicle] : settings.vehicleTypes.filter(item => item !== vehicle) })} /> {vehicle} </label>)}
        </fieldset>
        <button className="btn btn-primary" disabled={busy}>Save dispatch settings</button>
      </form>
    </section>}
  </div>;
}

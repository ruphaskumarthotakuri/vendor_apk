import { useEffect, useState, type FormEvent } from 'react';
import { api, formatDateTime, formatPaise } from '../api';

type Event = { _id: string; action: string; target: string; summary: string; actor?: { name: string; email: string }; createdAt: string };
type LedgerRow = { kind: string; date: string; reference: string; person: string; amount: number; note: string };
type Finance = {
  totals: { cashCollectedPaise: number; riderCollectedPaise: number; depositsPaise: number; refundsPaise: number; vendorPayoutsPaise: number };
  orders: { orderNumber: string; vendorSettlement?: string; codCollection: { collectedAt: string; amountPaise: number; receiptRef?: string };
    riderCollection?: { rider?: { name: string }; amountPaise: number } }[];
  deposits: { key: string; createdAt: string; rider?: { name: string }; amountPaise: number }[];
  refunds: { order?: { orderNumber: string }; createdAt: string; amountPaise: number; manualReceiptRef: string }[];
  settlements: { transactionRef: string; paidAt: string; vendor?: { name: string }; store?: { name: string }; netEarningsPaise: number }[];
};

function downloadCsv(rows: LedgerRow[]) {
  const cell = (value: string | number) => `"${String(value).replace(/^[\s\uFEFF]*[=+\-@]/, match => typeof value === 'number' ? match : `'${match}`).replaceAll('"', '""')}"`;
  const csv = ['Type,Date,Reference,Rider or vendor,Amount (paise),Notes', ...rows.map(row => [row.kind, row.date, row.reference, row.person, row.amount, row.note].map(cell).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'grambasket-cod-reconciliation.csv' });
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CodReport() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [result, setResult] = useState<Finance>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { setResult(await api<Finance>(`/admin/reports/cod?${new URLSearchParams({ from, to })}`)); }
    catch (err) { setResult(undefined); setError(err instanceof Error ? err.message : 'Unable to load the report.'); }
    finally { setBusy(false); }
  }

  const rows: LedgerRow[] = result ? [
    ...result.orders.map(item => ({ kind: 'Order cash', date: item.codCollection.collectedAt, reference: item.orderNumber,
      person: item.riderCollection?.rider?.name || 'Direct collection', amount: item.codCollection.amountPaise,
      note: [item.codCollection.receiptRef, item.riderCollection ? `Rider ledger ${formatPaise(item.riderCollection.amountPaise)}` : '',
        item.vendorSettlement ? `Vendor settlement ${item.vendorSettlement}` : ''].filter(Boolean).join(' · ') })),
    ...result.deposits.map(item => ({ kind: 'Rider deposit', date: item.createdAt, reference: item.key, person: item.rider?.name || '—', amount: item.amountPaise, note: '' })),
    ...result.refunds.map(item => ({ kind: 'Customer refund', date: item.createdAt, reference: item.order?.orderNumber || '—', person: '', amount: item.amountPaise, note: item.manualReceiptRef })),
    ...result.settlements.map(item => ({ kind: 'Vendor payout', date: item.paidAt, reference: item.transactionRef, person: item.vendor?.name || '—', amount: item.netEarningsPaise, note: item.store?.name || '' })),
  ].sort((first, second) => first.date.localeCompare(second.date)) : [];

  return <section className="card">
    <h2>COD reconciliation</h2>
    <form className="row gap-sm" style={{ flexWrap: 'wrap', marginBlock: 12 }} onSubmit={load}>
      <label className="field">From<input className="input" type="date" required max={to} value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label className="field">To<input className="input" type="date" required min={from} value={to} onChange={event => setTo(event.target.value)} /></label>
      <button className="btn btn-primary" disabled={busy}>Run report</button>
      <button className="btn btn-secondary" type="button" disabled={!rows.length || busy} onClick={() => downloadCsv(rows)}>Export CSV</button>
    </form>
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {result && <><dl className="form-grid">
      {Object.entries({ 'Order cash collected': result.totals.cashCollectedPaise, 'Cash logged by riders': result.totals.riderCollectedPaise,
        'Rider deposits': result.totals.depositsPaise, 'Customer refunds': result.totals.refundsPaise, 'Vendor payouts': result.totals.vendorPayoutsPaise }).map(([label, amount]) =>
        <div key={label}><dt className="muted">{label}</dt><dd style={{ margin: 0 }}><strong>{formatPaise(amount)}</strong></dd></div>)}
    </dl>
      <p className="muted">Rider deposits are recorded against riders and can cover several orders. The report uses India time.</p>
      <div className="table-wrap"><table><thead><tr><th>Type</th><th>Date</th><th>Reference</th><th>Rider or vendor</th><th>Amount</th><th>Notes</th></tr></thead><tbody>
        {rows.map((row, index) => <tr key={index}><td>{row.kind}</td><td>{formatDateTime(row.date)}</td><td>{row.reference}</td><td>{row.person}</td><td>{formatPaise(row.amount)}</td><td>{row.note}</td></tr>)}
        {!rows.length && <tr><td colSpan={6} className="muted">No COD activity in this period.</td></tr>}
      </tbody></table></div>
    </>}
  </section>;
}

export function AdminAuditPage() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [events, setEvents] = useState<Event[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setError('');
    api<{ events: Event[]; total: number }>(`/admin/audit?${new URLSearchParams({ q: query, page: String(page) })}`)
      .then(data => { if (current) { setEvents(data.events); setTotal(data.total); } }).catch(err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [query, page]);
  return <div className="card"><form className="row gap-sm" onSubmit={event => { event.preventDefault(); setPage(1); setQuery(search.trim()); }}>
    <input className="input" aria-label="Search audit events" type="search" placeholder="Action, target, or description" maxLength={100} value={search} onChange={event => setSearch(event.target.value)} />
    <button className="btn btn-primary">Search</button></form>
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    <div className="table-wrap"><table><thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>
      {events.map(event => <tr key={event._id}><td>{formatDateTime(event.createdAt)}</td><td>{event.actor?.email || event.actor?.name || '—'}</td><td>{event.action}</td><td>{event.target}</td><td>{event.summary}</td></tr>)}
      {!events.length && <tr><td colSpan={5} className="muted">No matching audit events.</td></tr>}
    </tbody></table></div>
    {total > 25 && <div className="row gap-sm"><button className="btn btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.ceil(total / 25)}</span><button className="btn btn-secondary" disabled={page * 25 >= total} onClick={() => setPage(page + 1)}>Next</button></div>}
  </div>;
}

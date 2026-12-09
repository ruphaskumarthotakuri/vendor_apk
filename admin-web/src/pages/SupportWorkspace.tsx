import { useEffect, useState } from 'react';
import { api, formatDateTime, statusBadgeClass } from '../api';

type Ticket = { _id: string; status: string; subject: string; message: string; customer?: { email?: string; phone?: string };
  order?: { orderNumber: string }; internalNotes?: { text: string; at: string }[]; adminNote?: string };
const ticketStatuses = ['open', 'in_progress', 'resolved'];

export function SupportWorkspace() {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticket, setTicket] = useState<Ticket>();
  const [ticketStatus, setTicketStatus] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ page: String(page), ...(status && { status }) });
    api<{ tickets: Ticket[]; total: number }>(`/admin/support?${params}`).then(data => {
      if (!active) return;
      setTickets(data.tickets);
      setTotal(data.total);
      if (page > 1 && data.total <= (page - 1) * 25) setPage(Math.max(1, Math.ceil(data.total / 25)));
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [status, page, revision]);

  async function save() {
    if (!ticket || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await api(`/admin/support/${ticket._id}`, { method: 'PATCH', body: JSON.stringify({ status: ticketStatus }) });
      setTicket(undefined); setRevision(value => value + 1); setMessage('Changes saved.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.'); }
    finally { setBusy(false); }
  }

  return <>
    {error && <div className="alert alert-error" role="alert">{error}</div>}
    {message && <div className="alert alert-success" role="status">{message}</div>}
    <div className="toolbar">
      <select className="select" aria-label="Filter by status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All statuses</option>{ticketStatuses.map(value => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
      </select>
    </div>
    <div className="card table-wrap"><table><thead><tr><th>Ticket</th><th>Contact</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {tickets.map(row => <tr key={row._id}><td><strong>{row.subject}</strong><div className="muted">{row.order?.orderNumber || 'No linked order'}</div></td>
        <td>{row.customer?.email || row.customer?.phone || '—'}</td><td><span className={statusBadgeClass(row.status)}>{row.status}</span></td>
        <td><button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setTicket(row); setTicketStatus(row.status); }}>Open</button></td></tr>)}
      {!total && <tr><td colSpan={4} className="muted">No matching records.</td></tr>}
    </tbody></table></div>
    {total > 25 && <div className="row gap-sm"><button className="btn btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.ceil(total / 25)}</span><button className="btn btn-secondary" disabled={page * 25 >= total} onClick={() => setPage(page + 1)}>Next</button></div>}
    {ticket && <form className="card form-grid" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div style={{ gridColumn: '1 / -1' }}><h3>{ticket.subject}</h3><p>{ticket.message}</p></div>
      <label className="field">Status<select className="select" value={ticketStatus} disabled={busy} onChange={event => setTicketStatus(event.target.value)}>
        {ticketStatuses.map(value => <option key={value} value={value}>{ticket?.status === 'resolved' && value === 'open' ? 'Reopen' : value.replaceAll('_', ' ')}</option>)}
      </select></label>
      {(ticket.adminNote || !!ticket.internalNotes?.length) && <div style={{ gridColumn: '1 / -1' }}><strong>Internal notes</strong>{ticket.adminNote && <p>{ticket.adminNote}</p>}
        <ul>{ticket.internalNotes?.map((note, index) => <li key={index}>{formatDateTime(note.at)} · {note.text}</li>)}</ul></div>}
      <button className="btn btn-primary" disabled={busy || ticketStatus === ticket.status}>Save status</button>
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setTicket(undefined)}>Close</button>
    </form>}
  </>;
}

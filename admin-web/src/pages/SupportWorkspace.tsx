import { useEffect, useState } from 'react';
import { api, formatDateTime, statusBadgeClass } from '../api';
import { LocationPicker, type Coordinates } from './LocationPicker';

type Admin = { _id: string; name?: string; email?: string };
type Ticket = { _id: string; status: string; subject: string; message: string; customer?: Admin & { phone?: string };
  assignedAdmin?: Admin; order?: { orderNumber: string }; internalNotes?: { text: string; at: string }[]; adminNote?: string };
type Coverage = { _id: string; villageName: string; landmark: string; phone: string; status: string; adminNote?: string; location?: { coordinates: Coordinates } };

const ticketStatuses = ['open', 'in_progress', 'resolved'];
const coverageStatuses = ['pending', 'reviewed', 'planned', 'resolved'];

export function SupportWorkspace() {
  const [section, setSection] = useState<'support' | 'coverage-requests'>('support');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [requests, setRequests] = useState<Coverage[]>([]);
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [ticket, setTicket] = useState<Ticket>();
  const [request, setRequest] = useState<Coverage>();
  const [draft, setDraft] = useState({ status: '', assignedAdmin: '', orderNumber: '', note: '' });
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ page: String(page), ...(status && { status }) });
    const query = `/admin/${section}?${params}`;
    const result = section === 'support'
      ? api<{ tickets: Ticket[]; admins: Admin[]; total: number }>(query).then(data => { if (active) { setTickets(data.tickets); setAdmins(data.admins); return data.total; } })
      : api<{ requests: Coverage[]; total: number }>(query).then(data => { if (active) { setRequests(data.requests); return data.total; } });
    result.then(count => { if (active && count !== undefined) { setTotal(count); if (page > 1 && count <= (page - 1) * 25) setPage(Math.max(1, Math.ceil(count / 25))); } })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [section, status, page, revision]);

  async function save() {
    const id = ticket?._id ?? request?._id;
    if (!id) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await api(`/admin/${section}/${id}`, { method: 'PATCH', body: JSON.stringify(ticket ? {
        status: draft.status, assignedAdmin: draft.assignedAdmin || null, orderNumber: draft.orderNumber, ...(draft.note.trim() && { note: draft.note }),
      } : { status: draft.status, adminNote: draft.note }) });
      setTicket(undefined); setRequest(undefined); setRevision(value => value + 1); setMessage('Changes saved.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.'); }
    finally { setBusy(false); }
  }

  const statuses = section === 'support' ? ticketStatuses : coverageStatuses;
  return <>
    {error && <div className="alert alert-error" role="alert">{error}</div>}
    {message && <div className="alert alert-success" role="status">{message}</div>}
    <div className="toolbar">
      <div className="row gap-sm">{(['support', 'coverage-requests'] as const).map(view => <button key={view} className={`btn ${view === section ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => { setSection(view); setStatus(''); setPage(1); setTicket(undefined); setRequest(undefined); setError(''); setMessage(''); }}>
        {view === 'support' ? 'Support tickets' : 'Coverage requests'}
      </button>)}</div>
      <select className="select" aria-label="Filter by status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All statuses</option>{statuses.map(value => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
      </select>
    </div>
    <div className="card table-wrap"><table><thead><tr><th>{section === 'support' ? 'Ticket' : 'Village'}</th><th>Contact</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {section === 'support' ? tickets.map(row => <tr key={row._id}><td><strong>{row.subject}</strong><div className="muted">{row.order?.orderNumber || 'No linked order'}{row.assignedAdmin?.name && ` · ${row.assignedAdmin.name}`}</div></td>
        <td>{row.customer?.email || row.customer?.phone || '—'}</td><td><span className={statusBadgeClass(row.status)}>{row.status}</span></td>
        <td><button className="btn btn-secondary btn-sm" onClick={() => { setTicket(row); setDraft({ status: row.status, assignedAdmin: row.assignedAdmin?._id || '', orderNumber: row.order?.orderNumber || '', note: '' }); }}>Open</button></td></tr>)
        : requests.map(row => <tr key={row._id}><td><strong>{row.villageName}</strong><div className="muted">{row.landmark}</div></td><td>{row.phone || '—'}</td><td>{row.status}</td>
          <td><button className="btn btn-secondary btn-sm" onClick={() => { setRequest(row); setDraft({ status: row.status, assignedAdmin: '', orderNumber: '', note: row.adminNote || '' }); }}>Review</button></td></tr>)}
      {!total && <tr><td colSpan={4} className="muted">No matching records.</td></tr>}
    </tbody></table></div>
    {total > 25 && <div className="row gap-sm"><button className="btn btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.ceil(total / 25)}</span><button className="btn btn-secondary" disabled={page * 25 >= total} onClick={() => setPage(page + 1)}>Next</button></div>}
    {(ticket || request) && <form className="card form-grid" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div style={{ gridColumn: '1 / -1' }}><h3>{ticket?.subject || request?.villageName}</h3><p>{ticket?.message || request?.landmark}</p></div>
      {request?.location && <LocationPicker key={request._id} value={request.location.coordinates} label="Requested service location" />}
      <label className="field">Status<select className="select" value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })}>
        {statuses.map(value => <option key={value} value={value}>{ticket?.status === 'resolved' && value === 'open' ? 'Reopen' : value.replaceAll('_', ' ')}</option>)}
      </select></label>
      {ticket && <><label className="field">Assigned administrator<select className="select" value={draft.assignedAdmin} onChange={event => setDraft({ ...draft, assignedAdmin: event.target.value })}>
        <option value="">Unassigned</option>{admins.map(admin => <option key={admin._id} value={admin._id}>{admin.name || admin.email}</option>)}
      </select></label><label className="field">Linked order number<input className="input" maxLength={80} value={draft.orderNumber} onChange={event => setDraft({ ...draft, orderNumber: event.target.value })} /></label></>}
      <label className="field" style={{ gridColumn: '1 / -1' }}>{ticket ? 'Add internal note' : 'Review note'}<textarea className="textarea" maxLength={500} value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} /></label>
      {ticket && (ticket.adminNote || !!ticket.internalNotes?.length) && <div style={{ gridColumn: '1 / -1' }}><strong>Internal notes</strong>{ticket.adminNote && <p>{ticket.adminNote}</p>}
        <ul>{ticket.internalNotes?.map((note, index) => <li key={index}>{formatDateTime(note.at)} · {note.text}</li>)}</ul></div>}
      <button className="btn btn-primary" disabled={busy}>Save changes</button>
      <button className="btn btn-secondary" type="button" onClick={() => { setTicket(undefined); setRequest(undefined); }}>Close</button>
    </form>}
  </>;
}

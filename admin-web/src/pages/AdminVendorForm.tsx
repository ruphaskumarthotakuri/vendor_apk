import { useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { api } from '../api';
import { LocationPicker, type Coordinates } from './LocationPicker';

const blank = { ownerName: '', phone: '', shopName: '', shopCategory: 'grocery', email: '', password: '', confirmation: '',
  villageName: '', district: '', pinCode: '', shopAddress: '' };
type Village = { name: string; district?: string; pinCode?: string };

export function AdminVendorForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState(blank);
  const [point, setPoint] = useState<Coordinates | null>(null);
  const [locationMessage, setLocationMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const lookup = useRef(0);

  function update(field: keyof typeof blank, value: string) { setForm(current => ({ ...current, [field]: value })); }

  async function detect(location: Coordinates) {
    const version = ++lookup.current;
    setDetecting(true); setLocationMessage(''); setPoint(location);
    try {
      const { village } = await api<{ village: Village }>('/vendor/registration-location', { method: 'POST', body: JSON.stringify({ coordinates: location }) });
      if (version !== lookup.current) return;
      setForm(current => ({ ...current, villageName: current.villageName || village.name, district: current.district || village.district || '',
        pinCode: current.pinCode || village.pinCode || '',
        shopAddress: current.shopAddress || [village.name, village.district].filter(Boolean).join(', ') }));
      setLocationMessage('Village detected. Confirm the PIN and the exact shop address.');
    } catch { if (version === lookup.current) setLocationMessage('Shop location saved. Enter the village, district, and PIN code.'); }
    finally { if (version === lookup.current) setDetecting(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.password !== form.confirmation) { setError('Passwords must match.'); return; }
    const { confirmation, ...registration } = form;
    setBusy(true); setError('');
    try {
      await api('/admin/vendor-registrations', { method: 'POST', body: JSON.stringify({ ...registration,
        coordinates: point ?? undefined }) });
      setForm(blank); setPoint(null); setLocationMessage(''); onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to register vendor.'); }
    finally { setBusy(false); }
  }

  function input(field: keyof typeof blank, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}) {
    return <label className="field">{label}<input {...props} className="input" value={form[field]} onChange={event => update(field, event.target.value)} /></label>;
  }

  return <form className="card form-grid" onSubmit={submit}>
    <h3 style={{ gridColumn: '1 / -1' }}>Register a vendor shop</h3>
    {error && <div className="alert alert-error" role="alert" style={{ gridColumn: '1 / -1' }}>{error}</div>}
    {input('ownerName', 'Owner name', { required: true, maxLength: 120 })}
    {input('phone', 'Mobile number', { required: true, type: 'tel', maxLength: 24 })}
    {input('shopName', 'Shop name', { required: true, maxLength: 120 })}
    <label className="field">Shop category<select className="select" value={form.shopCategory} onChange={event => update('shopCategory', event.target.value)}>
      <option value="grocery">Kirana / Grocery</option><option value="vegetables">Vegetables &amp; Fruits</option>
      <option value="dairy">Dairy &amp; Bakery</option><option value="supermarket">Mini Supermarket</option>
    </select></label>
    {input('email', 'Email', { required: true, type: 'email', autoComplete: 'off', maxLength: 254 })}
    {input('password', 'Choose password', { required: true, type: 'password', autoComplete: 'new-password', minLength: 10, maxLength: 128 })}
    {input('confirmation', 'Confirm password', { required: true, type: 'password', autoComplete: 'new-password', minLength: 10, maxLength: 128 })}
    {input('villageName', 'Village name', { required: true, maxLength: 120 })}
    {input('district', 'District', { required: true, maxLength: 120 })}
    {input('pinCode', 'PIN code', { required: true, inputMode: 'numeric', pattern: '[1-9][0-9]{5}', maxLength: 6 })}
    {input('shopAddress', 'Shop address', { required: true, maxLength: 350 })}
    <LocationPicker value={point} onChange={location => void detect(location)} />
    {locationMessage && <p className="muted" role="status" style={{ gridColumn: '1 / -1' }}>{locationMessage}</p>}
    <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary" disabled={busy || detecting || !point}>Submit for approval</button></div>
    {!point && <p className="muted" style={{ gridColumn: '1 / -1' }}>Choose the shop location before submitting.</p>}
  </form>;
}

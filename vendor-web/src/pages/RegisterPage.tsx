import React, { useEffect, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { api, RegistrationVillage } from '../api';
import { useToast } from '../App';

export default function RegisterPage({ onBack }: { onBack: () => void }) {
  const { showToast } = useToast();
  const [form, setForm] = useState({
    ownerName: '', phone: '', email: '', shopName: '', shopCategory: 'grocery',
    shopAddress: '', villageId: '', pinCode: '', password: '', confirmPassword: '',
    accountName: '', accountNumber: '', ifsc: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [villages, setVillages] = useState<RegistrationVillage[]>([]);
  const [coordinates, setCoordinates] = useState<[number, number]>();
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [villagesLoading, setVillagesLoading] = useState(true);
  useEffect(() => {
    api.registrationVillages().then(({ items }) => setVillages(items))
      .catch(error => setLocationMessage(error.message)).finally(() => setVillagesLoading(false));
  }, []);

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  function detectLocation() {
    if (!navigator.geolocation) {
      setLocationMessage('Location is unavailable. Select your village below.');
      return;
    }
    setLocating(true);
    setLocationMessage('');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const detected: [number, number] = [coords.longitude, coords.latitude];
      try {
        const { village } = await api.detectVillage(detected);
        setVillages(items => items.some(item => item._id === village._id) ? items : [...items, village]);
        setCoordinates(detected);
        setForm(f => ({ ...f, villageId: village._id, pinCode: village.pinCode || f.pinCode,
          shopAddress: f.shopAddress || [village.name, village.district].filter(Boolean).join(', ') }));
        setLocationMessage('Village detected. Confirm your PIN and add the street or landmark to the shop address.');
      } catch (error) {
        setLocationMessage(error instanceof Error ? error.message : 'Select your village manually.');
      } finally { setLocating(false); }
    }, () => { setLocating(false); setLocationMessage('Location could not be detected. Select your village below.'); }, { timeout: 12000 });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password !== form.confirmPassword) { showToast('Passwords must match.', 'error'); return; }
    setBusy(true);
    try {
      await api.register({
        ownerName: form.ownerName,
        phone: form.phone,
        email: form.email,
        shopName: form.shopName,
        shopCategory: form.shopCategory,
        shopAddress: form.shopAddress,
        villageId: form.villageId,
        pinCode: form.pinCode,
        coordinates,
        password: form.password,
        bankDetails: {
          accountName: form.accountName,
          accountNumber: form.accountNumber,
          ifsc: form.ifsc,
        },
      });
      setSubmitted(true);
      showToast('Registration submitted for admin approval!', 'success');
    } catch (err: any) {
      showToast(err.message || 'Registration failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <div className="auth-wrap">
        <div className="auth-card text-center">
          <div style={{ fontSize: 40, marginBottom: 12 }}>⏳</div>
          <h2 className="page-title mb-4">Registration Pending Approval</h2>
          <p className="text-muted mb-6">
            Thank you, <strong>{form.ownerName}</strong>! Your shop <strong>{form.shopName}</strong> has been submitted.
            Our admin team will review and approve your account shortly.
          </p>
          <button className="btn btn-primary w-full" style={{ justifyContent: 'center' }} onClick={onBack}>
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap" style={{ padding: '24px 12px' }}>
      <div className="auth-card" style={{ maxWidth: 540 }}>
        <div className="auth-logo">
          <div className="auth-logo-name">Register Your Village Shop</div>
          <div className="auth-logo-sub">Start selling groceries on GramBasket</div>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label">Owner Name *</label>
              <input className="form-input" value={form.ownerName} onChange={e => set('ownerName', e.target.value)} required />
            </div>
            <div className="form-group flex-1">
              <label className="form-label">Mobile Number *</label>
              <input className="form-input" type="tel" value={form.phone} onChange={e => set('phone', e.target.value)} required />
            </div>
          </div>

          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label">Shop Name *</label>
              <input className="form-input" value={form.shopName} onChange={e => set('shopName', e.target.value)} required />
            </div>
            <div className="form-group flex-1">
              <label className="form-label">Shop Category</label>
              <select className="form-select" value={form.shopCategory} onChange={e => set('shopCategory', e.target.value)}>
                <option value="grocery">Kirana / Grocery</option>
                <option value="vegetables">Vegetables &amp; Fruits</option>
                <option value="dairy">Dairy &amp; Bakery</option>
                <option value="supermarket">Mini Supermarket</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="vendor-register-email">Email *</label>
            <input id="vendor-register-email" className="form-input" type="email" autoComplete="email" value={form.email} onChange={e => set('email', e.target.value)} required />
          </div>

          <div className="vendor-tools">
            <label>Choose password<input className="form-input" type="password" autoComplete="new-password" minLength={10} maxLength={128} value={form.password} onChange={e => set('password', e.target.value)} required /></label>
            <label>Confirm password<input className="form-input" type="password" autoComplete="new-password" minLength={10} maxLength={128} value={form.confirmPassword} onChange={e => set('confirmPassword', e.target.value)} required /></label>
          </div>
          <div className="form-group">
            <button type="button" className="btn btn-secondary" disabled={locating} onClick={detectLocation}><LocateFixed size={16} /> {locating ? 'Finding your village…' : 'Use my location'}</button>
            {locationMessage && <p className="text-sm text-muted" role="status">{locationMessage}</p>}
          </div>

          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label" htmlFor="register-village">Village Name *</label>
              <select id="register-village" className="form-select" value={form.villageId} disabled={locating || villagesLoading} required onChange={e => {
                const village = villages.find(item => item._id === e.target.value);
                setCoordinates(undefined);
                setForm(f => ({ ...f, villageId: e.target.value, pinCode: village?.pinCode || '' }));
              }}>
                <option value="">{villagesLoading ? 'Loading villages…' : villages.length ? 'Select a village' : 'No villages available'}</option>
                {villages.map(village => <option key={village._id} value={village._id}>{village.name}{village.district && `, ${village.district}`}</option>)}
              </select>
            </div>
            <div className="form-group" style={{ width: 120 }}>
              <label className="form-label">PIN Code</label>
              <input className="form-input" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={form.pinCode} onChange={e => set('pinCode', e.target.value)} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Shop Address</label>
            <input className="form-input" value={form.shopAddress} onChange={e => set('shopAddress', e.target.value)} required />
          </div>

          <div className="section-title mt-4" style={{ fontSize: 13 }}>Bank / Settlement Details (optional)</div>
          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label">Account Holder Name</label>
              <input className="form-input" value={form.accountName} onChange={e => set('accountName', e.target.value)} />
            </div>
          </div>
          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label">Account Number</label>
              <input className="form-input" value={form.accountNumber} onChange={e => set('accountNumber', e.target.value)} />
            </div>
            <div className="form-group flex-1">
              <label className="form-label">IFSC Code</label>
              <input className="form-input" value={form.ifsc} onChange={e => set('ifsc', e.target.value)} />
            </div>
          </div>

          <button className="btn btn-primary w-full" style={{ justifyContent: 'center', padding: '10px 14px' }} disabled={busy || locating || !villages.length}>
            {busy ? 'Submitting...' : 'Submit Registration'}
          </button>
        </form>

        <div className="text-center mt-4">
          <button type="button" className="text-sm text-muted" style={{ background: 'none', border: 'none' }} onClick={onBack}>
            ← Back to Sign In
          </button>
        </div>
      </div>
    </div>
  );
}

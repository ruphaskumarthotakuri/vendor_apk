import React, { useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { api } from '../api';
import { useToast } from '../App';

export default function RegisterPage({ onBack }: { onBack: () => void }) {
  const { showToast } = useToast();
  const [form, setForm] = useState({
    ownerName: '', phone: '', email: '', shopName: '', shopCategory: 'grocery',
    shopAddress: '', villageName: '', district: '', pinCode: '', password: '', confirmPassword: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [coverage, setCoverage] = useState<boolean>();
  const [coordinates, setCoordinates] = useState<[number, number]>();
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  function detectLocation() {
    if (!navigator.geolocation) {
      setLocationMessage('Location is unavailable in this browser.');
      return;
    }
    setLocating(true);
    setLocationMessage('');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const detected: [number, number] = [coords.longitude, coords.latitude];
      setCoordinates(detected);
      try {
        const { village, available } = await api.detectVillage(detected);
        setForm(f => ({ ...f, villageName: f.villageName || village.name, district: f.district || village.district || '',
          pinCode: f.pinCode || village.pinCode || '' }));
        setLocationMessage(available ? 'There is an active store near this location. Confirm your village and address.'
          : 'Delivery is currently unavailable near this location. You can still register your shop.');
      } catch {
        setLocationMessage('Shop location saved. Enter your village, district, and PIN code.');
      } finally { setLocating(false); }
    }, () => { setLocating(false); setLocationMessage('Location could not be detected. Allow location access and try again.'); }, { timeout: 12000 });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password !== form.confirmPassword) { showToast('Passwords must match.', 'error'); return; }
    if (!coordinates) { showToast('Use your shop location before registering.', 'error'); return; }
    setBusy(true);
    try {
      const result = await api.register({
        ownerName: form.ownerName,
        phone: form.phone,
        email: form.email,
        shopName: form.shopName,
        shopCategory: form.shopCategory,
        shopAddress: form.shopAddress,
        villageName: form.villageName,
        district: form.district,
        pinCode: form.pinCode,
        coordinates,
        password: form.password,
      });
      setCoverage(result.available);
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
            Delivery in this village is currently {coverage ? 'available' : 'unavailable'}. Your shop will appear after approval.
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
          <div className="auth-logo-name">Register Your Shop</div>
          <div className="auth-logo-sub">Create your vendor account and register your shop together.</div>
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

          <label className="form-group">
            <span className="form-label">Village Name *</span>
            <input className="form-input" required maxLength={120} value={form.villageName} onChange={e => set('villageName', e.target.value)} />
          </label>
          <div className="flex gap-3">
            <label className="form-group flex-1">
              <span className="form-label">District *</span>
              <input className="form-input" required maxLength={120} value={form.district} onChange={e => set('district', e.target.value)} />
            </label>
            <label className="form-group" style={{ width: 120 }}>
              <span className="form-label">PIN Code *</span>
              <input className="form-input" required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={form.pinCode} onChange={e => set('pinCode', e.target.value)} />
            </label>
          </div>

          <div className="form-group">
            <label className="form-label">Shop Address</label>
            <input className="form-input" value={form.shopAddress} onChange={e => set('shopAddress', e.target.value)} required />
          </div>

          <button className="btn btn-primary w-full" style={{ justifyContent: 'center', padding: '10px 14px' }} disabled={busy || locating}>
            {busy ? 'Submitting...' : 'Register Shop'}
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

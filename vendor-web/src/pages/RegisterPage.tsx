import React, { useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';

export default function RegisterPage({ onBack }: { onBack: () => void }) {
  const { showToast } = useToast();
  const [form, setForm] = useState({
    ownerName: '', phone: '', email: '', shopName: '', shopCategory: 'grocery',
    shopAddress: '', villageName: '', pinCode: '',
    accountName: '', accountNumber: '', ifsc: '', upiId: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.register({
        ownerName: form.ownerName,
        phone: form.phone,
        email: form.email,
        shopName: form.shopName,
        shopCategory: form.shopCategory,
        shopAddress: form.shopAddress,
        villageName: form.villageName,
        pinCode: form.pinCode,
        bankDetails: {
          accountName: form.accountName,
          accountNumber: form.accountNumber,
          ifsc: form.ifsc,
          upiId: form.upiId,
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
            <label className="form-label">Email (optional)</label>
            <input className="form-input" type="email" value={form.email} onChange={e => set('email', e.target.value)} />
          </div>

          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label">Village Name *</label>
              <input className="form-input" value={form.villageName} onChange={e => set('villageName', e.target.value)} required />
            </div>
            <div className="form-group" style={{ width: 120 }}>
              <label className="form-label">PIN Code</label>
              <input className="form-input" value={form.pinCode} onChange={e => set('pinCode', e.target.value)} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Shop Address</label>
            <input className="form-input" value={form.shopAddress} onChange={e => set('shopAddress', e.target.value)} />
          </div>

          <div className="section-title mt-4" style={{ fontSize: 13 }}>Bank / Settlement Details (optional)</div>
          <div className="flex gap-3">
            <div className="form-group flex-1">
              <label className="form-label">Account Holder Name</label>
              <input className="form-input" value={form.accountName} onChange={e => set('accountName', e.target.value)} />
            </div>
            <div className="form-group flex-1">
              <label className="form-label">UPI ID</label>
              <input className="form-input" placeholder="shop@upi" value={form.upiId} onChange={e => set('upiId', e.target.value)} />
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

          <button className="btn btn-primary w-full" style={{ justifyContent: 'center', padding: '10px 14px' }} disabled={busy}>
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

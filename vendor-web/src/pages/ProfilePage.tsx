import { useEffect, useState, type FormEvent } from 'react';
import { api, type VendorProfile } from '../api';
import { useToast } from '../App';

export default function ProfilePage() {
  const { showToast } = useToast();
  const [profile, setProfile] = useState<VendorProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [bankForm, setBankForm] = useState({ accountName: '', accountNumber: '', ifsc: '' });
  const [savingBankDetails, setSavingBankDetails] = useState(false);

  useEffect(() => {
    api.me().then(result => {
      setProfile(result);
      setBankForm({ accountName: result.bankDetails?.accountName || '', accountNumber: '', ifsc: result.bankDetails?.ifsc || '' });
    }).catch(e => showToast(e.message, 'error')).finally(() => setLoading(false));
  }, []);

  async function saveBankDetails(event: FormEvent) {
    event.preventDefault();
    if (!profile?.canEditBankDetails || savingBankDetails) return;
    setSavingBankDetails(true);
    try {
      const { bankDetails } = await api.updateBankDetails(bankForm);
      setProfile(current => current && { ...current, bankDetails });
      setBankForm({ accountName: bankDetails.accountName, accountNumber: '', ifsc: bankDetails.ifsc });
      showToast('Bank details saved.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to save bank details.', 'error');
    } finally {
      setSavingBankDetails(false);
    }
  }

  if (loading) return <div className="spinner" />;
  if (!profile) return <div className="empty-state">Unable to load your profile.</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Profile</h1>
          <p className="page-subtitle">Account &amp; business details</p>
        </div>
      </div>
      <div className="card" style={{ maxWidth: 540 }}>
        <div className="form-group">
          <div className="form-label">Owner Name</div>
          <div className="font-semibold">{profile.user.name || '—'}</div>
        </div>
        <div className="form-group">
          <div className="form-label">Email</div>
          <div>{profile.user.email || '—'}</div>
        </div>
        <div className="form-group">
          <div className="form-label">Phone</div>
          <div>{profile.user.phone || '—'}</div>
        </div>
        {profile.vendor && (
          <>
            <div className="form-group">
              <div className="form-label">Business / Shop Name</div>
              <div className="font-semibold">{profile.vendor.name}</div>
            </div>
            <div className="form-group">
              <div className="form-label">Registration Status</div>
              <span className="badge badge-green">{profile.vendor.registrationStatus || 'approved'}</span>
            </div>
            <div className="form-group">
              <div className="form-label">Platform Commission</div>
              <div>{profile.vendor.commissionPercent ?? 10}%</div>
            </div>
          </>
        )}
      </div>
      {profile.canEditBankDetails && (
        <form className="card mt-4" style={{ maxWidth: 540 }} onSubmit={saveBankDetails}>
          <h2 className="section-title">Bank Details</h2>
          {profile.bankDetails && <p className="form-group text-muted">Saved account ending in {profile.bankDetails.accountLast4}</p>}
          <label className="form-group">
            <span className="form-label">Account Holder Name</span>
            <input className="form-input" value={bankForm.accountName} maxLength={120} pattern=".*\S.*" required disabled={savingBankDetails}
              onChange={event => setBankForm(form => ({ ...form, accountName: event.target.value }))} />
          </label>
          <label className="form-group">
            <span className="form-label">Account Number</span>
            <input className="form-input" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6,20}" maxLength={20}
              value={bankForm.accountNumber} required disabled={savingBankDetails}
              onChange={event => setBankForm(form => ({ ...form, accountNumber: event.target.value }))} />
          </label>
          <label className="form-group">
            <span className="form-label">IFSC Code</span>
            <input className="form-input" value={bankForm.ifsc} pattern="[A-Z]{4}0[A-Z0-9]{6}" maxLength={11} required disabled={savingBankDetails}
              onChange={event => setBankForm(form => ({ ...form, ifsc: event.target.value.toUpperCase() }))} />
          </label>
          <button className="btn btn-primary" disabled={savingBankDetails}>
            {savingBankDetails ? 'Saving…' : 'Save Bank Details'}
          </button>
        </form>
      )}
    </div>
  );
}

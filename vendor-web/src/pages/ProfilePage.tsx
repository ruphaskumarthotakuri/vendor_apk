import React, { useEffect, useState } from 'react';
import { api, User, VendorDoc } from '../api';
import { useToast } from '../App';

export default function ProfilePage() {
  const { showToast } = useToast();
  const [profile, setProfile] = useState<{ user: User; vendor: VendorDoc | null } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.me().then(setProfile).catch(e => showToast(e.message, 'error')).finally(() => setLoading(false));
  }, []);

  if (loading || !profile) return <div className="spinner" />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Vendor Profile</h1>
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
    </div>
  );
}

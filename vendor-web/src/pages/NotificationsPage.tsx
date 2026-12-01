import React, { useEffect, useState } from 'react';
import { api, Notification } from '../api';
import { useToast } from '../App';

export default function NotificationsPage() {
  const { showToast } = useToast();
  const [items, setItems] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.notifications().then(r => setItems(r.items)).catch(e => showToast(e.message, 'error')).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="spinner" />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="page-subtitle">Order alerts, product approvals &amp; payouts</p>
        </div>
      </div>

      <div className="card">
        {items.length === 0 ? (
          <div className="empty-state">No notifications yet.</div>
        ) : (
          items.map(n => (
            <div key={n._id} style={{ padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
              <div className="flex justify-between">
                <span className="font-semibold">{n.title}</span>
                <span className="text-sm text-muted">{new Date(n.createdAt).toLocaleString()}</span>
              </div>
              <div className="text-sm text-muted" style={{ marginTop: 4 }}>{n.body}</div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

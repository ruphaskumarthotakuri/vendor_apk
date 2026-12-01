import React, { useEffect, useState } from 'react';
import { api, Store } from '../api';
import { useToast } from '../App';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function minsToTime(m: number) {
  const h = String(Math.floor(m / 60)).padStart(2, '0');
  const min = String(m % 60).padStart(2, '0');
  return `${h}:${min}`;
}
function timeToMins(t: string) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export default function StoreSettingsPage() {
  const { showToast } = useToast();
  const [stores, setStores] = useState<Store[]>([]);
  const [store, setStore] = useState<Store | null>(null);
  const [name, setName] = useState('');
  const [active, setActive] = useState(true);
  const [hours, setHours] = useState<{ weekday: number; start: number; end: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.stores().then(res => {
      setStores(res.items);
      if (res.items[0]) {
        const s = res.items[0];
        setStore(s);
        setName(s.name);
        setActive(s.active);
        setHours(s.hours || Array.from({ length: 7 }, (_, w) => ({ weekday: w, start: 360, end: 1380 })));
      }
    }).catch(e => showToast(e.message, 'error')).finally(() => setLoading(false));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!store) return;
    try {
      await api.updateStore(store._id, { name, active, hours });
      showToast('Store settings saved!', 'success');
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  }

  if (loading) return <div className="spinner" />;
  if (!store) return <div className="empty-state">No store assigned to your account.</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Store Settings</h1>
          <p className="page-subtitle">Delivery radius ({(store.radiusMetres / 1000).toFixed(1)} km) &amp; GPS pin are platform-managed</p>
        </div>
      </div>

      <form onSubmit={handleSave} className="card" style={{ maxWidth: 640 }}>
        <div className="form-group">
          <label className="form-label">Store Name</label>
          <input className="form-input" value={name} onChange={e => setName(e.target.value)} required />
        </div>

        <div className="form-group flex items-center gap-3">
          <input id="store-active" type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
          <label htmlFor="store-active" className="font-semibold">Store is currently Open for orders</label>
        </div>

        <div className="section-title mt-4">Operating Hours</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
          {hours.map((h, idx) => (
            <div key={h.weekday} className="flex items-center gap-3">
              <span style={{ width: 100, fontSize: 13, fontWeight: 500 }}>{DAYS[h.weekday]}</span>
              <input
                type="time" className="form-input" style={{ width: 130 }}
                value={minsToTime(h.start)}
                onChange={e => setHours(arr => arr.map((x, i) => i === idx ? { ...x, start: timeToMins(e.target.value) } : x))}
              />
              <span>to</span>
              <input
                type="time" className="form-input" style={{ width: 130 }}
                value={minsToTime(h.end)}
                onChange={e => setHours(arr => arr.map((x, i) => i === idx ? { ...x, end: timeToMins(e.target.value) } : x))}
              />
            </div>
          ))}
        </div>

        <button className="btn btn-primary">Save Settings</button>
      </form>
    </div>
  );
}

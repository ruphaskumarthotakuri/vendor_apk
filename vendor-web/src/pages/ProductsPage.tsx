import React, { useEffect, useState } from 'react';
import { api, InventoryRow, ProductRequest, Store } from '../api';
import { useToast } from '../App';

const rs = (p: number) => `₹${(p / 100).toFixed(0)}`;

export default function ProductsPage() {
  const { showToast } = useToast();
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [requests, setRequests] = useState<ProductRequest[]>([]);
  const [tab, setTab] = useState<'listed' | 'requests'>('listed');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([api.stores(), api.myProductRequests()]).then(([s, r]) => {
      setStores(s.items);
      setRequests(r.items);
      if (s.items[0]) setStoreId(s.items[0]._id);
      else setLoading(false);
    }).catch(e => { showToast(e.message, 'error'); setLoading(false); });
  }, []);

  async function load(sid: string) {
    if (!sid) return;
    setLoading(true);
    try {
      const res = await api.storeInventory(sid);
      setRows(res.items);
    } catch (e: any) { showToast(e.message, 'error'); }
    finally { setLoading(false); }
  }

  useEffect(() => { if (storeId) load(storeId); }, [storeId]);

  async function toggleActive(r: InventoryRow) {
    try {
      await api.updateInventory(storeId, r.product._id, { active: !r.active });
      showToast(r.active ? 'Product hidden from store' : 'Product enabled', 'success');
      load(storeId);
    } catch (e: any) { showToast(e.message, 'error'); }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Store Products</h1>
          <p className="page-subtitle">Manage active listings and track new product approval requests</p>
        </div>
        {stores.length > 1 && (
          <select className="form-select" style={{ width: 220 }} value={storeId} onChange={e => setStoreId(e.target.value)}>
            {stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        )}
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'listed' ? 'active' : ''}`} onClick={() => setTab('listed')}>Store Listings ({rows.length})</button>
        <button className={`tab ${tab === 'requests' ? 'active' : ''}`} onClick={() => setTab('requests')}>Approval Requests ({requests.length})</button>
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : tab === 'listed' ? (
          rows.length === 0 ? <div className="empty-state">No products listed yet.</div> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Product</th><th>Category</th><th>MRP</th><th>Selling Price</th><th>Stock</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r._id}>
                      <td>
                        <div className="font-semibold">{r.product.name}</div>
                        <div className="text-sm text-muted">{r.product.unit}</div>
                      </td>
                      <td>{r.product.category}</td>
                      <td>{rs(r.mrpPaise || r.product.mrpPaise)}</td>
                      <td className="font-semibold">{rs(r.pricePaise || r.product.pricePaise)}</td>
                      <td>{r.availableQty}</td>
                      <td><span className={`badge ${r.active ? 'badge-green' : 'badge-grey'}`}>{r.active ? 'Active' : 'Hidden'}</span></td>
                      <td>
                        <button className="btn btn-secondary btn-sm" onClick={() => toggleActive(r)}>
                          {r.active ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          requests.length === 0 ? <div className="empty-state">No product approval requests submitted.</div> : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Product Name</th><th>MRP</th><th>Price</th><th>Status</th><th>Admin Note</th></tr>
                </thead>
                <tbody>
                  {requests.map(req => (
                    <tr key={req._id}>
                      <td className="font-semibold">{req.product.name}</td>
                      <td>{rs(req.product.mrpPaise)}</td>
                      <td>{rs(req.product.pricePaise)}</td>
                      <td><span className={`badge ${req.status === 'approved' ? 'badge-green' : req.status === 'rejected' ? 'badge-red' : 'badge-orange'}`}>{req.status}</span></td>
                      <td className="text-muted text-sm">{req.adminNote || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </div>
  );
}

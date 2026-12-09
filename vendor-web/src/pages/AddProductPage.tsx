import React, { useEffect, useState } from 'react';
import { api, Product, Store, uploadProductImage } from '../api';
import { ProductImageField } from '../../../ui/ProductImageField';
import { useToast } from '../App';

const rs = (p: number) => `₹${(p / 100).toFixed(0)}`;

export default function AddProductPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'catalogue' | 'new'>('catalogue');
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [q, setQ] = useState('');
  const [catalogue, setCatalogue] = useState<Product[]>([]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('20');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [reqForm, setReqForm] = useState({
    name: '', nameTe: '', sku: '', category: 'groceries', unit: '500 g',
    mrp: '', price: '', description: '', imageUrl: '',
  });

  useEffect(() => {
    api.stores().then(res => {
      setStores(res.items);
      if (res.items[0]) setStoreId(res.items[0]._id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      api.catalogue(q).then(r => setCatalogue(r.items)).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  async function handleAddFromCatalogue(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !storeId) return;
    try {
      await api.addToInventory(storeId, {
        productId: selected._id,
        pricePaise: Math.round(Number(price) * 100),
        mrpPaise: selected.mrpPaise,
        availableQty: Number(qty),
      });
      showToast(`${selected.name} added to your store!`, 'success');
      setSelected(null);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  }

  async function handleSubmitNewRequest(e: React.FormEvent) {
    e.preventDefault();
    if (uploadingImage) return;
    if (!storeId) return showToast('No store found', 'error');
    try {
      await api.submitProductRequest({
        storeId,
        product: {
          name: reqForm.name,
          nameTe: reqForm.nameTe,
          sku: reqForm.sku || `VND-${Date.now().toString().slice(-6)}`,
          category: reqForm.category,
          unit: reqForm.unit,
          mrpPaise: Math.round(Number(reqForm.mrp) * 100),
          pricePaise: Math.round(Number(reqForm.price) * 100),
          description: reqForm.description,
          imageUrl: reqForm.imageUrl,
        },
      });
      showToast('New product submitted for admin approval!', 'success');
      setReqForm({ name: '', nameTe: '', sku: '', category: 'groceries', unit: '500 g', mrp: '', price: '', description: '', imageUrl: '' });
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Add Product</h1>
          <p className="page-subtitle">Pick from the central catalogue or request a new product</p>
        </div>
        {stores.length > 1 && (
          <select className="form-select" style={{ width: 220 }} value={storeId} onChange={e => setStoreId(e.target.value)}>
            {stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        )}
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'catalogue' ? 'active' : ''}`} onClick={() => setTab('catalogue')}>Search Central Catalogue</button>
        <button className={`tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>Request New Product</button>
      </div>

      {tab === 'catalogue' ? (
        <div className="card">
          <div className="form-group">
            <input className="form-input" placeholder="Search by product name, Telugu name, or SKU..." value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Product</th><th>Unit</th><th>MRP</th><th>Suggested</th><th>Action</th></tr>
              </thead>
              <tbody>
                {catalogue.map(p => (
                  <tr key={p._id}>
                    <td>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-sm text-muted">{p.nameTe || p.sku}</div>
                    </td>
                    <td>{p.unit}</td>
                    <td>{rs(p.mrpPaise)}</td>
                    <td>{rs(p.pricePaise)}</td>
                    <td>
                      <button className="btn btn-primary btn-sm" onClick={() => { setSelected(p); setPrice(String(Math.round(p.pricePaise / 100))); setQty('20'); }}>
                        Add to Store
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="card" style={{ maxWidth: 620 }}>
          <form onSubmit={handleSubmitNewRequest}>
            <div className="flex gap-3">
              <div className="form-group flex-1">
                <label className="form-label">Product Name (English) *</label>
                <input className="form-input" value={reqForm.name} onChange={e => setReqForm(f => ({ ...f, name: e.target.value }))} required />
              </div>
              <div className="form-group flex-1">
                <label className="form-label">Product Name (Telugu)</label>
                <input className="form-input" value={reqForm.nameTe} onChange={e => setReqForm(f => ({ ...f, nameTe: e.target.value }))} />
              </div>
            </div>
            <div className="flex gap-3">
              <div className="form-group flex-1">
                <label className="form-label">Category</label>
                <select className="form-select" value={reqForm.category} onChange={e => setReqForm(f => ({ ...f, category: e.target.value }))}>
                  <option value="groceries">Groceries &amp; Staples</option>
                  <option value="vegetables">Vegetables &amp; Fruits</option>
                  <option value="dairy">Dairy &amp; Eggs</option>
                  <option value="snacks">Snacks &amp; Beverages</option>
                  <option value="household">Household</option>
                </select>
              </div>
              <div className="form-group flex-1">
                <label className="form-label">Pack Size / Unit *</label>
                <input className="form-input" placeholder="e.g. 1 kg, 500 ml" value={reqForm.unit} onChange={e => setReqForm(f => ({ ...f, unit: e.target.value }))} required />
              </div>
            </div>
            <div className="flex gap-3">
              <div className="form-group flex-1">
                <label className="form-label">MRP (₹) *</label>
                <input className="form-input" type="number" min={0.01} step={0.01} value={reqForm.mrp} onChange={e => setReqForm(f => ({ ...f, mrp: e.target.value }))} required />
              </div>
              <div className="form-group flex-1">
                <label className="form-label">Selling Price (₹) *</label>
                <input className="form-input" type="number" min={0.01} step={0.01} max={reqForm.mrp || undefined} value={reqForm.price} onChange={e => setReqForm(f => ({ ...f, price: e.target.value }))} required />
              </div>
            </div>
            <div className="form-group"><ProductImageField value={reqForm.imageUrl} onChange={imageUrl => setReqForm(form => ({ ...form, imageUrl }))}
              upload={uploadProductImage} uploading={uploadingImage} onUploading={setUploadingImage} inputClass="form-input" /></div>
            <div className="form-group">
              <label className="form-label">Description</label>
              <textarea className="form-textarea" value={reqForm.description} onChange={e => setReqForm(f => ({ ...f, description: e.target.value }))} />
            </div>
            <button className="btn btn-primary" disabled={uploadingImage}>Submit for Admin Approval</button>
          </form>
        </div>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Add {selected.name} ({selected.unit})</div>
            <form onSubmit={handleAddFromCatalogue}>
              <div className="form-group">
                <label className="form-label">Your Selling Price (₹) — MRP {rs(selected.mrpPaise)}</label>
                <input className="form-input" type="number" min={0.01} step={0.01} max={selected.mrpPaise / 100} value={price} onChange={e => setPrice(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label">Initial Stock Quantity</label>
                <input className="form-input" type="number" min={0} step={1} value={qty} onChange={e => setQty(e.target.value)} required />
              </div>
              <div className="flex gap-2 justify-between">
                <button type="button" className="btn btn-secondary" onClick={() => setSelected(null)}>Cancel</button>
                <button className="btn btn-primary">Add to Store</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

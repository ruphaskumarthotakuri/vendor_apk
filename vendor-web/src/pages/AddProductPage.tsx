import React, { useEffect, useState } from 'react';
import { api, Product, productImageUrl, Store, uploadProductImage } from '../api';
import { ProductImageField } from '../../../ui/ProductImageField';
import { useToast } from '../App';

import { ProductThumbnail, formatPrice } from '../ProductThumbnail';

const emptyRequest = { name: '', price: '', quantity: '', imageUrl: '' };

export default function AddProductPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'catalogue' | 'new'>('catalogue');
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [q, setQ] = useState('');
  const [catalogue, setCatalogue] = useState<Product[]>([]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [savingRequest, setSavingRequest] = useState(false);
  const [reqForm, setReqForm] = useState(emptyRequest);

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
    if (uploadingImage || savingRequest) return;
    if (!storeId) return showToast('No store found', 'error');
    if (!reqForm.imageUrl.trim()) return showToast('Upload a product image or enter its URL.', 'error');
    setSavingRequest(true);
    try {
      await api.submitProductRequest({
        storeId,
        availableQty: Number(reqForm.quantity),
        product: {
          name: reqForm.name.trim(),
          pricePaise: Math.round(Number(reqForm.price) * 100),
          imageUrl: reqForm.imageUrl.trim(),
        },
      });
      showToast('New product submitted for admin approval!', 'success');
      setReqForm(emptyRequest);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSavingRequest(false);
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
          <select className="form-select" aria-label="Store" style={{ width: 220 }} value={storeId} disabled={savingRequest || uploadingImage} onChange={e => setStoreId(e.target.value)}>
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
            <input className="form-input" aria-label="Search by product name" placeholder="Search by product name" value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Image</th><th>Product Name</th><th>Price</th><th>Action</th></tr>
              </thead>
              <tbody>
                {!catalogue.length && <tr><td colSpan={4} className="text-muted">No products found.</td></tr>}
                {catalogue.map(p => (
                  <tr key={p._id}>
                    <td><ProductThumbnail url={p.imageUrl} /></td>
                    <td className="font-semibold">{p.name}</td>
                    <td>{formatPrice(p.pricePaise)}</td>
                    <td>
                      <button className="btn btn-primary btn-sm" disabled={!storeId} onClick={() => { setSelected(p); setPrice((p.pricePaise / 100).toFixed(2)); setQty(''); }}>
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
            <label className="form-group">
              <span className="form-label">Product Name *</span>
              <input className="form-input" value={reqForm.name} maxLength={120} pattern=".*\S.*"
                onChange={e => setReqForm(form => ({ ...form, name: e.target.value }))} required />
            </label>
            <div className="product-request-fields">
              <label className="form-group">
                <span className="form-label">Price (₹) *</span>
                <input className="form-input" type="number" min={0.01} max={1000000} step={0.01} value={reqForm.price}
                  onChange={e => setReqForm(form => ({ ...form, price: e.target.value }))} required />
              </label>
              <label className="form-group">
                <span className="form-label">Quantity *</span>
                <input className="form-input" type="number" min={0} max={1000000} step={1} value={reqForm.quantity}
                  onChange={e => setReqForm(form => ({ ...form, quantity: e.target.value }))} required />
              </label>
            </div>
            <div className="form-group"><ProductImageField value={reqForm.imageUrl} onChange={imageUrl => setReqForm(form => ({ ...form, imageUrl }))}
              upload={uploadProductImage} uploading={uploadingImage} onUploading={setUploadingImage} inputClass="form-input" resolveImage={productImageUrl} /></div>
            <button className="btn btn-primary" disabled={!storeId || uploadingImage || savingRequest}>Submit for Admin Approval</button>
          </form>
        </div>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Add {selected.name} ({selected.unit})</div>
            <form onSubmit={handleAddFromCatalogue}>
              <div className="form-group">
                <label className="form-label">Your Price (₹)</label>
                <input className="form-input" type="number" min={0.01} step={0.01} max={selected.mrpPaise / 100} value={price} onChange={e => setPrice(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label">Initial Stock Quantity</label>
                <input className="form-input" type="number" min={0} max={1000000} step={1} value={qty} onChange={e => setQty(e.target.value)} required />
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

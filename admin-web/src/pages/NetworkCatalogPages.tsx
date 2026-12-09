import { FormEvent, useEffect, useState } from 'react';
import { api, formatPaise, productImageUrl, statusBadgeClass, uploadProductImage } from '../api';
import { ProductImageField } from '../../../ui/ProductImageField';

export function VillagesVendorsStoresPage({ section }: { section: 'villages' | 'vendors' | 'stores' }) {
  const [villages, setVillages] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [commissionEdits, setCommissionEdits] = useState<Record<string, string>>({});

  async function load() {
    setError('');
    try {
      const [v, ven, s] = await Promise.all([
        api<{ villages: any[] }>('/admin/villages'),
        api<{ vendors: any[] }>('/admin/vendors'),
        api<{ stores: any[] }>('/admin/stores'),
      ]);
      setVillages(v.villages);
      setVendors(ven.vendors);
      setStores(s.stores);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, [section]);

  async function updateSetting(path: string, value: { commissionPercent: number }) {
    setError(''); setNotice('');
    try {
      await api(path, { method: 'PATCH', body: JSON.stringify(value) });
      setNotice('Settings updated.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {section === 'villages' && (
        <div className="card table-wrap">
          <table>
            <thead><tr><th>Name</th><th>District</th><th>PIN code</th><th>Availability</th></tr></thead>
            <tbody>
              {villages.map(village => (
                <tr key={village._id}>
                  <td><strong>{village.name}</strong></td>
                  <td>{village.district || '—'}</td>
                  <td>{village.pinCode || '—'}</td>
                  <td><span className={statusBadgeClass(village.available ? 'delivered' : 'cancelled')}>{village.available ? 'Available' : 'Unavailable'}</span></td>
                </tr>
              ))}
              {!villages.length && <tr><td colSpan={4} className="muted">No villages registered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {section === 'vendors' && (
        <>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Vendor</th><th>Phone</th><th>Commission (%)</th><th>Status</th></tr></thead>
              <tbody>
                {vendors.map(v => (
                  <tr key={v._id}>
                    <td><strong>{v.name}</strong></td>
                    <td>{v.phone}</td>
                    <td><form className="row gap-sm" onSubmit={event => { event.preventDefault(); void updateSetting(`/admin/vendors/${v._id}`, { commissionPercent: Number(commissionEdits[v._id]) }); }}>
                      <input className="input" aria-label={`Commission for ${v.name}`} type="number" min={0} max={100} step="0.01" required value={commissionEdits[v._id] ?? String(v.commissionPercent ?? 10)} onChange={event => setCommissionEdits({ ...commissionEdits, [v._id]: event.target.value })} />
                      <button className="btn btn-secondary btn-sm" disabled={commissionEdits[v._id] === undefined || Number(commissionEdits[v._id]) === (v.commissionPercent ?? 10)}>Save</button>
                    </form></td>
                    <td><span className={statusBadgeClass(v.active ? 'delivered' : 'cancelled')}>{v.active ? 'Active' : 'Inactive'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {section === 'stores' && (
        <div className="card table-wrap">
          <table>
            <thead><tr><th>Store</th><th>Village</th><th>Active / Max Orders</th><th>Delivery Fee</th><th>Availability</th></tr></thead>
            <tbody>
              {stores.map(store => (
                <tr key={store._id}>
                  <td><strong>{store.name}</strong></td>
                  <td>{villages.find(village => village._id === store.village)?.name || '—'}</td>
                  <td>{store.activeOrderCount} / {store.maxActiveOrders}</td>
                  <td>{formatPaise(store.deliveryPolicy?.deliveryPaise)}</td>
                  <td><span className={statusBadgeClass(store.active ? 'delivered' : 'cancelled')}>{store.active ? 'Available' : 'Unavailable'}</span></td>
                </tr>
              ))}
              {!stores.length && <tr><td colSpan={5} className="muted">No stores registered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function CatalogAndStockPage({ section }: { section: 'categories' | 'products' }) {
  const [categories, setCategories] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');


  const [pName, setPName] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [pQty, setPQty] = useState('');
  const [pImage, setPImage] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingEditImage, setUploadingEditImage] = useState(false);
  const [productSaving, setProductSaving] = useState(false);
  const [priceEdit, setPriceEdit] = useState<{ id: string; name: string; price: string; quantity: string; expectedQty: number; imageUrl: string } | null>(null);


  const [stockStore, setStockStore] = useState('');
  const inventoryByProduct = new Map(inventory.filter(row => row.store?._id === stockStore && row.product)
    .map(row => [row.product._id, row]));

  async function load() {
    setError('');
    try {
      const [c, p, s, inv] = await Promise.all([
        api<{ categories: any[] }>('/admin/categories'),
        api<{ products: any[] }>('/admin/products'),
        api<{ stores: any[] }>('/admin/stores'),
        api<{ inventory: any[] }>('/admin/inventory'),
      ]);
      setCategories(c.categories);
      setProducts(p.products);
      setStores(s.stores);
      setInventory(inv.inventory);
      if (!stockStore && s.stores.length) setStockStore(s.stores[0]._id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, [section]);

  async function addProduct(e: FormEvent) {
    e.preventDefault();
    if (uploadingImage || productSaving || !stockStore) return;
    if (!pImage.trim()) { setError('Upload a product image or enter its URL.'); return; }
    setProductSaving(true);
    setError(''); setNotice('');
    try {
      await api('/admin/products/store-listing', {
        method: 'POST',
        body: JSON.stringify({
          storeId: stockStore, name: pName.trim(), pricePaise: Math.round(Number(pPrice) * 100), availableQty: Number(pQty), imageUrl: pImage.trim(),
        }),
      });
      setPName(''); setPPrice(''); setPQty(''); setPImage('');
      setNotice('Product created.');
      await load();
    } catch (err: any) { setError(err.message); }
    finally { setProductSaving(false); }
  }

  async function savePrice(event: FormEvent) {
    event.preventDefault();
    if (!priceEdit || uploadingEditImage || productSaving || !stockStore) return;
    setProductSaving(true);
    setError(''); setNotice('');
    try {
      await api(`/admin/products/${priceEdit.id}/store-listing`, { method: 'PATCH', body: JSON.stringify({
        storeId: stockStore, name: priceEdit.name.trim(), pricePaise: Math.round(Number(priceEdit.price) * 100), availableQty: Number(priceEdit.quantity),
        expectedQty: priceEdit.expectedQty, imageUrl: priceEdit.imageUrl.trim(),
      }) });
      setPriceEdit(null); setNotice('Product updated.'); await load();
    } catch (err: any) { setError(err.message); }
    finally { setProductSaving(false); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {section === 'categories' && (
        <>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Telugu</th><th>Slug</th></tr></thead>
              <tbody>
                {categories.map(c => <tr key={c._id}><td><strong>{c.name}</strong></td><td>{c.nameTe || '—'}</td><td>{c.slug}</td></tr>)}
                {!categories.length && <tr><td colSpan={3} className="muted">No categories yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {section === 'products' && (
        <>
          <form className="card form-grid" onSubmit={addProduct}>
            <label className="field">Store<select className="select" required value={stockStore} disabled={productSaving || uploadingImage || uploadingEditImage}
              onChange={event => { setStockStore(event.target.value); setPriceEdit(null); }}>
              <option value="">Select a store</option>{stores.map(store => <option key={store._id} value={store._id}>{store.name}</option>)}
            </select></label>
            <label className="field">Product Name<input className="input" maxLength={120} pattern=".*\S.*" required value={pName} onChange={e => setPName(e.target.value)} /></label>
            <label className="field">Price (₹)<input className="input" type="number" min="0.01" max="1000000" step="0.01" required value={pPrice} onChange={e => setPPrice(e.target.value)} /></label>
            <label className="field">Quantity<input className="input" type="number" min={0} max={1000000} step={1} required value={pQty} onChange={e => setPQty(e.target.value)} /></label>
            <div className="field"><ProductImageField value={pImage} onChange={setPImage} upload={uploadProductImage} uploading={uploadingImage}
              onUploading={setUploadingImage} inputClass="input" resolveImage={productImageUrl} /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary" disabled={!stockStore || uploadingImage || productSaving}>Add Product</button></div>
            {!stores.length && <p className="muted" style={{ gridColumn: '1 / -1' }}>Add a store before setting product stock.</p>}
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Image</th><th>Product Name</th><th>Price</th><th>Quantity</th><th>Action</th></tr></thead>
              <tbody>
                {products.map(p => {
                  const listing = inventoryByProduct.get(p._id);
                  const price = listing?.pricePaise ?? p.pricePaise;
                  const quantity = listing?.availableQty ?? 0;
                  return (
                  <tr key={p._id}>
                    <td>{p.imageUrl ? <img src={productImageUrl(p.imageUrl)} alt="Product" width={64} height={64} style={{ borderRadius: 8, objectFit: 'cover' }} /> : '—'}</td>
                    <td>{p.name}</td>
                    <td><strong>{formatPaise(price)}</strong></td>
                    <td>{quantity}</td>
                    <td><button className="btn btn-secondary btn-sm" disabled={!stockStore || uploadingEditImage || productSaving} onClick={() => setPriceEdit({
                      id: p._id, name: p.name, price: (price / 100).toFixed(2), quantity: String(quantity), expectedQty: quantity, imageUrl: p.imageUrl || '',
                    })}>Edit</button></td>
                  </tr>
                  );
                })}
                {!products.length && <tr><td colSpan={5} className="muted">No products yet.</td></tr>}
              </tbody>
            </table>
          </div>
          {priceEdit && <form className="card form-grid" onSubmit={savePrice}>
            <label className="field">Product Name<input className="input" maxLength={120} pattern=".*\S.*" required value={priceEdit.name} onChange={e => setPriceEdit({ ...priceEdit, name: e.target.value })} /></label>
            <label className="field">Price (₹)<input className="input" type="number" min="0.01" max="1000000" step="0.01" required value={priceEdit.price} onChange={event => setPriceEdit({ ...priceEdit, price: event.target.value })} /></label>
            <label className="field">Quantity<input className="input" type="number" min={0} max={1000000} step={1} required value={priceEdit.quantity} onChange={event => setPriceEdit({ ...priceEdit, quantity: event.target.value })} /></label>
            <div className="field"><ProductImageField key={priceEdit.id} value={priceEdit.imageUrl} onChange={imageUrl => setPriceEdit(current => current && { ...current, imageUrl })}
              upload={uploadProductImage} uploading={uploadingEditImage} onUploading={setUploadingEditImage} inputClass="input" resolveImage={productImageUrl} /></div>
            <button className="btn btn-primary" disabled={uploadingEditImage || productSaving}>Save product</button><button className="btn btn-secondary" type="button" disabled={uploadingEditImage || productSaving} onClick={() => setPriceEdit(null)}>Cancel</button>
          </form>}
        </>
      )}

    </div>
  );
}

import { FormEvent, useEffect, useState } from 'react';
import { api, formatPaise, productImageUrl, statusBadgeClass, uploadProductImage } from '../api';
import { ProductImageField } from '../../../ui/ProductImageField';
import { LocationPicker, type Coordinates } from './LocationPicker';
import { AdminVendorForm } from './AdminVendorForm';

export function VillagesVendorsStoresPage({ section }: { section: 'villages' | 'vendors' | 'stores' | 'service-areas' }) {
  const [villages, setVillages] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Form states
  const [vName, setVName] = useState('');
  const [vDistrict, setVDistrict] = useState('');
  const [vPinCode, setVPinCode] = useState('');
  const [vPoint, setVPoint] = useState<Coordinates | null>(null);
  const [pinEdits, setPinEdits] = useState<Record<string, string>>({});
  const [commissionEdits, setCommissionEdits] = useState<Record<string, string>>({});

  const [sName, setSName] = useState('');
  const [sVillageId, setSVillageId] = useState('');
  const [sVendorId, setSVendorId] = useState('');
  const [sRadius, setSRadius] = useState('2500');
  const [sPoint, setSPoint] = useState<Coordinates | null>(null);
  const [areaStore, setAreaStore] = useState('');
  const [areaPoint, setAreaPoint] = useState<Coordinates | null>(null);
  const [areaRadius, setAreaRadius] = useState('');
  const [editVillage, setEditVillage] = useState('');
  const [villagePoint, setVillagePoint] = useState<Coordinates | null>(null);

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
      if (!sVillageId && v.villages.length) setSVillageId(v.villages[0]._id);
      if (!sVendorId && ven.vendors.length) setSVendorId(ven.vendors[0]._id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, [section]);

  async function createVillage(e: FormEvent) {
    e.preventDefault();
    if (!vPoint) { setError('Choose a village location on the map.'); return; }
    setError(''); setNotice('');
    try {
      await api('/admin/villages', {
        method: 'POST',
        body: JSON.stringify({ name: vName, district: vDistrict, pinCode: vPinCode, coordinates: vPoint }),
      });
      setVName(''); setVDistrict(''); setVPinCode(''); setVPoint(null);
      setNotice('Village created.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  async function createStore(e: FormEvent) {
    e.preventDefault();
    if (!sPoint) { setError('Choose a store location on the map.'); return; }
    setError(''); setNotice('');
    try {
      await api('/admin/stores', {
        method: 'POST',
        body: JSON.stringify({
          name: sName,
          villageId: sVillageId,
          vendorId: sVendorId,
          radiusMetres: Math.min(3000, Number(sRadius) || 2500),
          coordinates: sPoint,
        }),
      });
      setSName(''); setSPoint(null);
      setNotice('Store created.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  async function updateRadius(storeId: string, radiusMetres: number) {
    setError(''); setNotice('');
    try {
      await api(`/admin/stores/${storeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ radiusMetres: Math.min(3000, Math.max(100, radiusMetres)) }),
      });
      setNotice('Service area updated.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  async function updateSetting(path: string, value: { pinCode: string } | { commissionPercent: number } | { coordinates: Coordinates; radiusMetres?: number }) {
    setError(''); setNotice('');
    try {
      await api(path, { method: 'PATCH', body: JSON.stringify(value) });
      setNotice('Settings updated.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  const previewStore = stores.find(store => store._id === areaStore);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {section === 'villages' && (
        <>
          <form className="card form-grid" onSubmit={createVillage}>
            <div className="field"><label>Village Name</label><input className="input" required value={vName} onChange={e => setVName(e.target.value)} /></div>
            <div className="field"><label>District</label><input className="input" value={vDistrict} onChange={e => setVDistrict(e.target.value)} /></div>
            <div className="field"><label htmlFor="village-pin">PIN code</label><input id="village-pin" className="input" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={vPinCode} onChange={e => setVPinCode(e.target.value)} /></div>
            <LocationPicker value={vPoint} onChange={setVPoint} label="Village center" />
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Village</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Name</th><th>District</th><th>Location</th><th>PIN code</th><th>Status</th></tr></thead>
              <tbody>
                {villages.map(v => (
                  <tr key={v._id}>
                    <td><strong>{v.name}</strong></td>
                    <td>{v.district || '—'}</td>
                    <td><button className="btn btn-secondary btn-sm" onClick={() => { setEditVillage(v._id); setVillagePoint(v.center?.coordinates ?? null); }}>Edit location</button></td>
                    <td><form className="row gap-sm" onSubmit={event => { event.preventDefault(); void updateSetting(`/admin/villages/${v._id}`, { pinCode: pinEdits[v._id] ?? v.pinCode ?? '' }); }}>
                      <input className="input" aria-label={`PIN code for ${v.name}`} inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={pinEdits[v._id] ?? v.pinCode ?? ''} onChange={event => setPinEdits({ ...pinEdits, [v._id]: event.target.value })} />
                      <button className="btn btn-secondary btn-sm" disabled={pinEdits[v._id] === undefined || pinEdits[v._id] === (v.pinCode || '')}>Save</button>
                    </form></td>
                    <td><span className={statusBadgeClass(v.active ? 'delivered' : 'cancelled')}>{v.active ? 'Active' : 'Inactive'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editVillage && <form className="card form-grid" onSubmit={event => {
            event.preventDefault(); if (villagePoint) void updateSetting(`/admin/villages/${editVillage}`, { coordinates: villagePoint });
          }}>
            <LocationPicker key={editVillage} value={villagePoint} onChange={setVillagePoint} label="Saved village center" />
            <button className="btn btn-primary" disabled={!villagePoint}>Save village location</button>
            <button className="btn btn-secondary" type="button" onClick={() => setEditVillage('')}>Close</button>
          </form>}
        </>
      )}

      {section === 'vendors' && (
        <>
          <AdminVendorForm villages={villages} onSaved={() => setNotice('Application submitted. Open Vendor Approvals to approve it.')} />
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

      {(section === 'stores' || section === 'service-areas') && (
        <>
          {section === 'service-areas' && <form className="card form-grid" onSubmit={event => {
            event.preventDefault(); if (areaPoint) void updateSetting(`/admin/stores/${areaStore}`, { coordinates: areaPoint, radiusMetres: Number(areaRadius) });
          }}>
            <label className="field">Store coverage<select className="select" value={areaStore} onChange={event => {
              const store = stores.find(item => item._id === event.target.value);
              setAreaStore(event.target.value); setAreaPoint(store?.location?.coordinates ?? null); setAreaRadius(store ? String(store.radiusMetres) : '');
            }}>
              <option value="">Choose a store</option>{stores.map(store => <option key={store._id} value={store._id}>{store.name}</option>)}
            </select></label>
            {previewStore && <><label className="field">Delivery radius (metres)<input className="input" type="number" min={100} max={3000} required value={areaRadius} onChange={event => setAreaRadius(event.target.value)} /></label>
              <LocationPicker key={previewStore._id} value={areaPoint} onChange={setAreaPoint} radius={Math.min(3000, Math.max(100, Number(areaRadius) || 100))} label="Delivery area" />
              <button className="btn btn-primary" disabled={!areaPoint}>Save service area</button></>}
          </form>}
          {section === 'stores' && (
            <form className="card form-grid" onSubmit={createStore}>
              <div className="field"><label>Store Name</label><input className="input" required value={sName} onChange={e => setSName(e.target.value)} /></div>
              <div className="field">
                <label>Village</label>
                <select className="select" value={sVillageId} onChange={e => setSVillageId(e.target.value)}>
                  {villages.map(v => <option key={v._id} value={v._id}>{v.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Vendor</label>
                <select className="select" value={sVendorId} onChange={e => setSVendorId(e.target.value)}>
                  {vendors.map(v => <option key={v._id} value={v._id}>{v.name}</option>)}
                </select>
              </div>
              <div className="field"><label>Radius (m, max 3000)</label><input className="input" type="number" max={3000} min={100} value={sRadius} onChange={e => setSRadius(e.target.value)} /></div>
              <LocationPicker value={sPoint} onChange={setSPoint} radius={Math.min(3000, Math.max(100, Number(sRadius) || 2500))} label="Store location and delivery radius" />
              <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Store</button></div>
            </form>
          )}
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Store</th><th>Radius (max 3000m)</th><th>Active / Max Orders</th><th>Delivery Fee</th><th>Action</th></tr></thead>
              <tbody>
                {stores.map(s => (
                  <tr key={s._id}>
                    <td><strong>{s.name}</strong></td>
                    <td>{s.radiusMetres} m</td>
                    <td>{s.activeOrderCount} / {s.maxActiveOrders}</td>
                    <td>{formatPaise(s.deliveryPolicy?.deliveryPaise)}</td>
                    <td>
                      <button className="btn btn-secondary" onClick={() => updateRadius(s._id, s.radiusMetres === 3000 ? 2000 : 3000)}>
                        Set {s.radiusMetres === 3000 ? '2000m' : '3000m'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function CatalogAndStockPage({ section }: { section: 'categories' | 'products' | 'csv-import' | 'stock' }) {
  const [categories, setCategories] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [catName, setCatName] = useState('');
  const [catTe, setCatTe] = useState('');
  const [catSlug, setCatSlug] = useState('');

  const [pName, setPName] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [pQty, setPQty] = useState('');
  const [pImage, setPImage] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingEditImage, setUploadingEditImage] = useState(false);
  const [productSaving, setProductSaving] = useState(false);
  const [priceEdit, setPriceEdit] = useState<{ id: string; name: string; price: string; quantity: string; expectedQty: number; imageUrl: string } | null>(null);

  const [csvText, setCsvText] = useState('');
  const [csvPreview, setCsvPreview] = useState<{ hash: string; rows: { line: number; sku: string; name: string; action: string; errors: string[] }[] } | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);

  const [stockStore, setStockStore] = useState('');
  const [stockProduct, setStockProduct] = useState('');
  const [stockQty, setStockQty] = useState('25');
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
      if (!stockProduct && p.products.length) setStockProduct(p.products[0]._id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, [section]);

  async function addCategory(e: FormEvent) {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      await api('/admin/categories', { method: 'POST', body: JSON.stringify({ name: catName, nameTe: catTe, slug: catSlug || catName.toLowerCase().replace(/\s+/g, '-') }) });
      setCatName(''); setCatTe(''); setCatSlug('');
      setNotice('Category saved.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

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

  async function importCsv(e: FormEvent) {
    e.preventDefault();
    setError(''); setNotice('');
    setCsvBusy(true);
    try {
      if (!csvPreview) {
        setCsvPreview(await api<NonNullable<typeof csvPreview>>('/admin/products/import/preview', { method: 'POST', body: JSON.stringify({ csv: csvText }) }));
      } else {
        const res = await api<{ imported: number }>('/admin/products/import', { method: 'POST', body: JSON.stringify({ csv: csvText, confirmHash: csvPreview.hash }) });
        setNotice(`Imported ${res.imported} products from CSV.`);
        setCsvPreview(null); setCsvText('');
        await load();
      }
    } catch (err: any) { setError(err.message); }
    finally { setCsvBusy(false); }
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

  async function updateStock(e: FormEvent) {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      await api(`/admin/stores/${stockStore}/inventory/${stockProduct}`, {
        method: 'PUT',
        body: JSON.stringify({ availableQty: Number(stockQty) }),
      });
      setNotice('Inventory updated.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {section === 'categories' && (
        <>
          <form className="card form-grid" onSubmit={addCategory}>
            <div className="field"><label>Category Name</label><input className="input" required value={catName} onChange={e => setCatName(e.target.value)} /></div>
            <div className="field"><label>Telugu Name</label><input className="input" value={catTe} onChange={e => setCatTe(e.target.value)} /></div>
            <div className="field"><label>Slug</label><input className="input" value={catSlug} onChange={e => setCatSlug(e.target.value)} placeholder="staples" /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Category</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Telugu</th><th>Slug</th></tr></thead>
              <tbody>
                {categories.map(c => <tr key={c._id}><td><strong>{c.name}</strong></td><td>{c.nameTe || '—'}</td><td>{c.slug}</td></tr>)}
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

      {section === 'csv-import' && (
        <form className="card" onSubmit={importCsv}>
          <strong style={{ display: 'block', marginBottom: 8 }}>CSV Product Import</strong>
          <label className="field">CSV file<input type="file" accept=".csv,text/csv" disabled={csvBusy} onChange={async event => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (file.size > 500_000) { setError('Choose a CSV file under 500 KB.'); return; }
            setCsvPreview(null);
            try { setCsvText(await file.text()); } catch { setError('Unable to read this file.'); }
          }} /></label>
          <label className="field">CSV contents<textarea className="textarea" rows={6} required disabled={csvBusy} style={{ width: '100%', marginBottom: 10 }} value={csvText}
            placeholder="sku,name,mrpPaise,pricePaise" onChange={e => { setCsvText(e.target.value); setCsvPreview(null); }} /></label>
          {csvPreview && <div className="table-wrap"><table><thead><tr><th>Line</th><th>SKU</th><th>Product</th><th>Action</th><th>Validation</th></tr></thead><tbody>
            {csvPreview.rows.map(row => <tr key={row.line}><td>{row.line}</td><td>{row.sku}</td><td>{row.name}</td><td>{row.action}</td><td>{row.errors.join(' · ') || 'Ready'}</td></tr>)}
          </tbody></table></div>}
          <button className="btn btn-primary" disabled={csvBusy || !!csvPreview?.rows.some(row => row.errors.length)}>{csvPreview ? `Confirm import of ${csvPreview.rows.length} products` : 'Preview CSV'}</button>
        </form>
      )}

      {section === 'stock' && (
        <>
          <form className="card form-grid" onSubmit={updateStock}>
            <div className="field">
              <label>Store</label>
              <select className="select" value={stockStore} onChange={e => setStockStore(e.target.value)}>
                {stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Product</label>
              <select className="select" value={stockProduct} onChange={e => setStockProduct(e.target.value)}>
                {products.map(p => <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>)}
              </select>
            </div>
            <div className="field"><label>Available Qty</label><input className="input" type="number" min={0} value={stockQty} onChange={e => setStockQty(e.target.value)} /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Update Stock</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Store</th><th>Product</th><th>Available</th><th>Reserved</th></tr></thead>
              <tbody>
                {inventory.map(row => (
                  <tr key={row._id}>
                    <td>{row.store?.name || '—'}</td>
                    <td><strong>{row.product?.name || '—'}</strong></td>
                    <td><strong>{row.availableQty}</strong></td>
                    <td>{row.reservedQty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

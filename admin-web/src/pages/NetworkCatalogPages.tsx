import { FormEvent, useEffect, useState } from 'react';
import { api, formatPaise, productImageUrl, statusBadgeClass } from '../api';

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
  const [vLng, setVLng] = useState('79.1288');
  const [vLat, setVLat] = useState('18.4386');

  const [venName, setVenName] = useState('');
  const [venPhone, setVenPhone] = useState('');
  const [pinEdits, setPinEdits] = useState<Record<string, string>>({});
  const [commissionEdits, setCommissionEdits] = useState<Record<string, string>>({});

  const [sName, setSName] = useState('');
  const [sVillageId, setSVillageId] = useState('');
  const [sVendorId, setSVendorId] = useState('');
  const [sRadius, setSRadius] = useState('2500');
  const [sLng, setSLng] = useState('79.1288');
  const [sLat, setSLat] = useState('18.4386');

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
    setError(''); setNotice('');
    try {
      await api('/admin/villages', {
        method: 'POST',
        body: JSON.stringify({ name: vName, district: vDistrict, pinCode: vPinCode, coordinates: [Number(vLng), Number(vLat)] }),
      });
      setVName(''); setVDistrict(''); setVPinCode('');
      setNotice('Village created.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  async function createVendor(e: FormEvent) {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      await api('/admin/vendors', {
        method: 'POST',
        body: JSON.stringify({ name: venName, phone: venPhone }),
      });
      setVenName(''); setVenPhone('');
      setNotice('Vendor created.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  async function createStore(e: FormEvent) {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      await api('/admin/stores', {
        method: 'POST',
        body: JSON.stringify({
          name: sName,
          villageId: sVillageId,
          vendorId: sVendorId,
          radiusMetres: Math.min(3000, Number(sRadius) || 2500),
          coordinates: [Number(sLng), Number(sLat)],
        }),
      });
      setSName('');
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

  async function updateSetting(path: string, value: { pinCode: string } | { commissionPercent: number }) {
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
        <>
          <form className="card form-grid" onSubmit={createVillage}>
            <div className="field"><label>Village Name</label><input className="input" required value={vName} onChange={e => setVName(e.target.value)} /></div>
            <div className="field"><label>District</label><input className="input" value={vDistrict} onChange={e => setVDistrict(e.target.value)} /></div>
            <div className="field"><label htmlFor="village-pin">PIN code</label><input id="village-pin" className="input" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={vPinCode} onChange={e => setVPinCode(e.target.value)} /></div>
            <div className="field"><label>Center Lng</label><input className="input" value={vLng} onChange={e => setVLng(e.target.value)} /></div>
            <div className="field"><label>Center Lat</label><input className="input" value={vLat} onChange={e => setVLat(e.target.value)} /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Village</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Name</th><th>District</th><th>Coordinates</th><th>PIN code</th><th>Status</th></tr></thead>
              <tbody>
                {villages.map(v => (
                  <tr key={v._id}>
                    <td><strong>{v.name}</strong></td>
                    <td>{v.district || '—'}</td>
                    <td>{v.center?.coordinates?.join(', ')}</td>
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
        </>
      )}

      {section === 'vendors' && (
        <>
          <form className="card form-grid" onSubmit={createVendor}>
            <div className="field"><label>Vendor Name</label><input className="input" required value={venName} onChange={e => setVenName(e.target.value)} /></div>
            <div className="field"><label>Phone</label><input className="input" required value={venPhone} onChange={e => setVenPhone(e.target.value)} placeholder="+919876543210" /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Vendor</button></div>
          </form>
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
              <div className="field"><label>Lng</label><input className="input" value={sLng} onChange={e => setSLng(e.target.value)} /></div>
              <div className="field"><label>Lat</label><input className="input" value={sLat} onChange={e => setSLat(e.target.value)} /></div>
              <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Store</button></div>
            </form>
          )}
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Store</th><th>Radius (max 3000m)</th><th>Active / Max Orders</th><th>Delivery Fee</th><th>Action</th></tr></thead>
              <tbody>
                {stores.map(s => (
                  <tr key={s._id}>
                    <td><strong>{s.name}</strong><div style={{ fontSize: 11, color: 'var(--muted)' }}>{s.location?.coordinates?.join(', ')}</div></td>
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

  const [sku, setSku] = useState('');
  const [pName, setPName] = useState('');
  const [pNameTe, setPNameTe] = useState('');
  const [pCategory, setPCategory] = useState('staples');
  const [pUnit, setPUnit] = useState('1 kg');
  const [pPrice, setPPrice] = useState('6000');
  const [pMrp, setPMrp] = useState('7000');
  const [pImage, setPImage] = useState('/assets/products/rice.svg');

  const [csvText, setCsvText] = useState('sku,name,nameTe,category,unit,mrpPaise,pricePaise,imageUrl,aliases\nDAL-1KG,Toor Dal,కందిపప్పు,staples,1 kg,16000,14500,/assets/products/dal.svg,kandipappu|dal');

  const [stockStore, setStockStore] = useState('');
  const [stockProduct, setStockProduct] = useState('');
  const [stockQty, setStockQty] = useState('25');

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
    setError(''); setNotice('');
    try {
      await api('/admin/products', {
        method: 'POST',
        body: JSON.stringify({
          sku, name: pName, nameTe: pNameTe, category: pCategory, unit: pUnit,
          pricePaise: Number(pPrice), mrpPaise: Number(pMrp), imageUrl: pImage,
        }),
      });
      setSku(''); setPName(''); setPNameTe('');
      setNotice('Product created.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  async function importCsv(e: FormEvent) {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      const res = await api<{ imported: number }>('/admin/products/import', { method: 'POST', body: JSON.stringify({ csv: csvText }) });
      setNotice(`Imported ${res.imported} products from CSV.`);
      await load();
    } catch (err: any) { setError(err.message); }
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
            <div className="field"><label>SKU</label><input className="input" required value={sku} onChange={e => setSku(e.target.value)} /></div>
            <div className="field"><label>Name</label><input className="input" required value={pName} onChange={e => setPName(e.target.value)} /></div>
            <div className="field"><label>Telugu Name</label><input className="input" value={pNameTe} onChange={e => setPNameTe(e.target.value)} /></div>
            <div className="field"><label>Category</label><input className="input" value={pCategory} onChange={e => setPCategory(e.target.value)} /></div>
            <div className="field"><label>Pack Size</label><input className="input" value={pUnit} onChange={e => setPUnit(e.target.value)} /></div>
            <div className="field"><label>Price (paise)</label><input className="input" type="number" value={pPrice} onChange={e => setPPrice(e.target.value)} /></div>
            <div className="field"><label>MRP (paise)</label><input className="input" type="number" value={pMrp} onChange={e => setPMrp(e.target.value)} /></div>
            <div className="field"><label>Image Path</label><input className="input" value={pImage} onChange={e => setPImage(e.target.value)} /></div>
            <div className="field" style={{ justifyContent: 'end' }}><button className="btn btn-primary">Add Product</button></div>
          </form>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Image</th><th>Product</th><th>SKU</th><th>Category</th><th>Price / MRP</th></tr></thead>
              <tbody>
                {products.map(p => (
                  <tr key={p._id}>
                    <td>{p.imageUrl ? <img src={productImageUrl(p.imageUrl)} alt={p.name} width={36} height={36} style={{ borderRadius: 6 }} /> : '—'}</td>
                    <td><strong>{p.name}</strong><div style={{ fontSize: 11, color: 'var(--muted)' }}>{p.nameTe} • {p.unit}</div></td>
                    <td>{p.sku}</td>
                    <td>{p.category}</td>
                    <td><strong>{formatPaise(p.pricePaise)}</strong> <span style={{ color: 'var(--muted)', textDecoration: 'line-through' }}>{formatPaise(p.mrpPaise)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {section === 'csv-import' && (
        <form className="card" onSubmit={importCsv}>
          <strong style={{ display: 'block', marginBottom: 8 }}>CSV Product Import</strong>
          <textarea className="textarea" rows={6} style={{ width: '100%', marginBottom: 10 }} value={csvText} onChange={e => setCsvText(e.target.value)} />
          <button className="btn btn-primary">Import CSV Products</button>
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

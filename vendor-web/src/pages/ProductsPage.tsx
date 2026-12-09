import { useEffect, useState } from 'react';
import { api, InventoryRow, Store } from '../api';
import { useToast } from '../App';
import { ProductThumbnail } from '../ProductThumbnail';
import { AddProductForm } from './AddProductForm';

export default function ProductsPage() {
  const { showToast } = useToast();
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [edits, setEdits] = useState<Record<string, { qty: string; price: string }>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    api.stores().then(res => {
      setStores(res.items);
      if (res.items[0]) setStoreId(res.items[0]._id);
      else setLoading(false);
    }).catch(e => { showToast(e.message, 'error'); setLoading(false); });
  }, []);

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    setLoading(true);
    setEdits({});
    setPreview(false);
    api.storeInventory(storeId, page, query).then(res => {
      if (!active) return;
      setRows(res.items.filter(row => row.product));
      setTotal(res.total);
    }).catch(err => { if (active) showToast(err.message, 'error'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [storeId, page, query, revision, showToast]);

  const priceOf = (row: InventoryRow) => row.pricePaise ?? row.product.pricePaise;
  const drafts = rows.flatMap(row => {
    const productId = row.product._id;
    const edit = edits[productId];
    if (!edit) return [];
    const availableQty = Number(edit.qty);
    const pricePaise = Math.round(Number(edit.price) * 100);
    const error = !/^\d+$/.test(edit.qty) || availableQty > 1_000_000 ? 'Enter a whole quantity from 0 to 1,000,000.'
      : !/^\d+(\.\d{1,2})?$/.test(edit.price) || pricePaise < 1 || pricePaise > 100_000_000 || (row.product.vendorStore !== storeId && pricePaise > (row.mrpPaise ?? row.product.mrpPaise))
        ? 'Enter a valid price within the product’s price limit.' : '';
    if (!error && availableQty === row.availableQty && pricePaise === priceOf(row)) return [];
    return [{ row, error, update: { productId, expectedQty: row.availableQty,
      ...(availableQty !== row.availableQty && { availableQty }), ...(pricePaise !== priceOf(row) && { pricePaise }) } }];
  });

  async function save(changes: typeof drafts) {
    if (saving || adding || !changes.length || changes.some(change => change.error)) return;
    setSaving(true);
    try {
      await api.bulkInventory(storeId, changes.map(change => change.update));
      setRows(current => current.map(row => {
        const update = changes.find(change => change.update.productId === row.product._id)?.update;
        return update ? { ...row, availableQty: update.availableQty ?? row.availableQty, pricePaise: update.pricePaise ?? row.pricePaise } : row;
      }));
      setEdits(current => Object.fromEntries(Object.entries(current).filter(([id]) => !changes.some(change => change.update.productId === id))));
      setPreview(false);
      showToast(`${changes.length} ${changes.length === 1 ? 'item' : 'items'} updated`, 'success');
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally { setSaving(false); }
  }

  async function toggleListing(row: InventoryRow) {
    if (saving || adding) return;
    setSaving(true);
    try {
      await api.updateInventory(storeId, row.product._id, { active: !row.active });
      setRows(current => current.map(item => item._id === row._id ? { ...item, active: !row.active } : item));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to update the listing.', 'error');
    } finally { setSaving(false); }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Products</h1>
          <p className="page-subtitle">Add products and manage prices, stock, and visibility.</p>
        </div>
        {stores.length > 1 && (
          <select className="form-select" aria-label="Store" style={{ width: 220 }} value={storeId} disabled={saving || creating || drafts.length > 0} onChange={e => { setPage(1); setStoreId(e.target.value); }}>
            {stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        )}
      </div>

      <form className="vendor-tools" onSubmit={event => { event.preventDefault(); setPage(1); setQuery(search); }}>
        <label>Product name<input className="form-input" type="search" maxLength={100} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <button className="btn btn-secondary" disabled={saving || creating || drafts.length > 0}>Search</button>
        <button className="btn btn-primary" type="button" disabled={!storeId || saving || creating || drafts.length > 0}
          onClick={() => setAdding(value => !value)}>{adding ? 'Close form' : 'Add Product'}</button>
        <button type="button" className="btn btn-secondary" disabled={saving || creating || !drafts.length} onClick={() => { setEdits({}); setPreview(false); }}>Discard edits</button>
        {drafts.length > 1 && <button type="button" className="btn btn-primary" disabled={saving || adding} onClick={() => setPreview(true)}>Review {drafts.length} changes</button>}
      </form>
      {adding && <AddProductForm key={storeId} storeId={storeId} onBusyChange={setCreating} onAdded={() => {
        setAdding(false); setPage(1); setSearch(''); setQuery(''); setRevision(current => current + 1);
      }} />}

      {preview && drafts.length > 1 && <section className="card" aria-label="Stock preview">
        <h2 className="section-title">Review stock updates</h2>
        <ul>{drafts.map(({ row, error, update }) => <li key={row._id}><strong>{row.product.name}</strong>{error
          ? <span className="text-danger"> · {error}</span>
          : <> · {row.availableQty} → {update.availableQty ?? row.availableQty} units · ₹{(priceOf(row) / 100).toFixed(2)} → ₹{((update.pricePaise ?? priceOf(row)) / 100).toFixed(2)}</>}</li>)}</ul>
        <div className="vendor-tools"><button className="btn btn-primary" disabled={saving || creating || !drafts.length || drafts.some(draft => draft.error)} onClick={() => save(drafts)}>Save all changes</button><button className="btn btn-secondary" onClick={() => setPreview(false)}>Continue editing</button></div>
      </section>}

      <div className="card">
        {loading ? <div className="spinner" /> : rows.length === 0 ? (
          <div className="empty-state">No matching products.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Image</th>
                  <th>Product Name</th>
                  <th>Price (₹)</th>
                  <th>Available Qty</th>
                  <th>Reserved</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const ed = edits[r.product._id] || { qty: String(r.availableQty), price: (priceOf(r) / 100).toFixed(2) };
                  const change = drafts.find(draft => draft.update.productId === r.product._id);
                  return (
                    <tr key={r._id}>
                      <td><ProductThumbnail url={r.product.imageUrl} /></td>
                      <td className="font-semibold">{r.product.name}</td>
                      <td>
                        <input
                          type="number" className="qty-input"
                          aria-label={`${r.product.name} price`} min={0.01} step={0.01} disabled={saving || adding}
                          value={ed.price}
                          onChange={e => setEdits(m => ({ ...m, [r.product._id]: { ...ed, price: e.target.value } }))}
                        />
                      </td>
                      <td>
                        <input
                          type="number" className="qty-input"
                          aria-label={`${r.product.name} available quantity`} min={0} step={1} disabled={saving || adding}
                          value={ed.qty}
                          onChange={e => setEdits(m => ({ ...m, [r.product._id]: { ...ed, qty: e.target.value } }))}
                        />
                      </td>
                      <td className="text-muted">{r.reservedQty}</td>
                      <td>
                        <span className={`badge ${!r.active ? 'badge-grey' : r.availableQty === 0 ? 'badge-red' : r.availableQty <= 5 ? 'badge-orange' : 'badge-green'}`}>
                          {!r.active ? 'Hidden' : r.availableQty === 0 ? 'Out of Stock' : r.availableQty <= 5 ? 'Low Stock' : 'In Stock'}
                        </span>
                      </td>
                      <td>
                        {change?.error && <p className="text-danger text-sm">{change.error}</p>}
                        <button className="btn btn-primary btn-sm" disabled={saving || adding || !change || !!change.error} onClick={() => change && save([change])}>Save</button>
                        <button className="btn btn-secondary btn-sm" disabled={saving || adding} onClick={() => toggleListing(r)}>{r.active ? 'Hide' : 'Show'}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {total > 50 && <div className="vendor-pagination">
        <button className="btn btn-secondary btn-sm" disabled={page === 1 || drafts.length > 0 || saving || creating} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {Math.ceil(total / 50)}</span>
        <button className="btn btn-secondary btn-sm" disabled={page * 50 >= total || drafts.length > 0 || saving || creating} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </div>
  );
}

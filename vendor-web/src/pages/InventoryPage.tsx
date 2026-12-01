import React, { useEffect, useState } from 'react';
import { api, InventoryRow, Store } from '../api';
import { useToast } from '../App';

export default function InventoryPage() {
  const { showToast } = useToast();
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [edits, setEdits] = useState<Record<string, { qty: number; price: number }>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.stores().then(res => {
      setStores(res.items);
      if (res.items[0]) setStoreId(res.items[0]._id);
      else setLoading(false);
    }).catch(e => { showToast(e.message, 'error'); setLoading(false); });
  }, []);

  async function loadInventory(sid: string) {
    if (!sid) return;
    setLoading(true);
    try {
      const res = await api.storeInventory(sid);
      setRows(res.items);
      const map: Record<string, { qty: number; price: number }> = {};
      res.items.forEach(r => { map[r.product._id] = { qty: r.availableQty, price: Math.round((r.pricePaise || r.product.pricePaise) / 100) }; });
      setEdits(map);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (storeId) loadInventory(storeId); }, [storeId]);

  async function saveRow(productId: string) {
    const ed = edits[productId];
    if (!ed) return;
    try {
      await api.updateInventory(storeId, productId, { availableQty: ed.qty, pricePaise: Math.round(ed.price * 100) });
      showToast('Stock & price updated', 'success');
      loadInventory(storeId);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Inventory &amp; Stock</h1>
          <p className="page-subtitle">Update available quantities and selling prices quickly</p>
        </div>
        {stores.length > 1 && (
          <select className="form-select" style={{ width: 220 }} value={storeId} onChange={e => setStoreId(e.target.value)}>
            {stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        )}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : rows.length === 0 ? (
          <div className="empty-state">No inventory items yet. Add products from the catalog.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Unit</th>
                  <th>Price (₹)</th>
                  <th>Available Qty</th>
                  <th>Reserved</th>
                  <th>Status</th>
                  <th>Save</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const ed = edits[r.product._id] || { qty: r.availableQty, price: Math.round(r.pricePaise / 100) };
                  return (
                    <tr key={r._id}>
                      <td>
                        <div className="font-semibold">{r.product.name}</div>
                        <div className="text-sm text-muted">{r.product.nameTe || r.product.sku}</div>
                      </td>
                      <td>{r.product.unit}</td>
                      <td>
                        <input
                          type="number" className="qty-input"
                          value={ed.price}
                          onChange={e => setEdits(m => ({ ...m, [r.product._id]: { ...ed, price: Number(e.target.value) } }))}
                        />
                      </td>
                      <td>
                        <input
                          type="number" className="qty-input"
                          value={ed.qty}
                          onChange={e => setEdits(m => ({ ...m, [r.product._id]: { ...ed, qty: Number(e.target.value) } }))}
                        />
                      </td>
                      <td className="text-muted">{r.reservedQty}</td>
                      <td>
                        <span className={`badge ${r.availableQty === 0 ? 'badge-red' : r.availableQty <= 5 ? 'badge-orange' : 'badge-green'}`}>
                          {r.availableQty === 0 ? 'Out of Stock' : r.availableQty <= 5 ? 'Low Stock' : 'In Stock'}
                        </span>
                      </td>
                      <td>
                        <button className="btn btn-primary btn-sm" onClick={() => saveRow(r.product._id)}>Save</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useRef, useState } from 'react';
import { api, productImageUrl, uploadProductImage } from '../api';
import { ProductImageField } from '../../../ui/ProductImageField';
import { useToast } from '../App';

const emptyProduct = { name: '', price: '', quantity: '', imageUrl: '' };

export function AddProductForm({ storeId, onAdded, onBusyChange }: {
  storeId: string; onAdded: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const { showToast } = useToast();
  const [uploadingImage, setUploadingImage] = useState(false);

  const [savingProduct, setSavingProduct] = useState(false);
  const [productForm, setProductForm] = useState(emptyProduct);
  const submissionId = useRef<string | null>(null);

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    if (uploadingImage || savingProduct) return;
    if (!storeId) return showToast('No store found', 'error');
    if (!productForm.imageUrl.trim()) return showToast('Upload a product image or enter its URL.', 'error');
    setSavingProduct(true);
    onBusyChange(true);
    try {
      submissionId.current ??= crypto.randomUUID();
      await api.createStoreProduct(storeId, {
        submissionId: submissionId.current,
        name: productForm.name.trim(),
        pricePaise: Math.round(Number(productForm.price) * 100),
        availableQty: Number(productForm.quantity),
        imageUrl: productForm.imageUrl.trim(),
      });
      submissionId.current = null;
      showToast(`${productForm.name.trim()} added to your store.`, 'success');
      setProductForm(emptyProduct);
      onAdded();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSavingProduct(false);
      onBusyChange(false);
    }
  }

  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <form onSubmit={handleCreateProduct}>
        <fieldset disabled={savingProduct} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <label className="form-group">
            <span className="form-label">Product Name *</span>
            <input className="form-input" value={productForm.name} maxLength={120} pattern=".*\S.*"
              onChange={e => setProductForm(form => ({ ...form, name: e.target.value }))} required />
          </label>
          <div className="product-create-fields">
            <label className="form-group">
              <span className="form-label">Price (₹) *</span>
              <input className="form-input" type="number" min={0.01} max={1000000} step={0.01} value={productForm.price}
                onChange={e => setProductForm(form => ({ ...form, price: e.target.value }))} required />
            </label>
            <label className="form-group">
              <span className="form-label">Quantity *</span>
              <input className="form-input" type="number" min={0} max={1000000} step={1} value={productForm.quantity}
                onChange={e => setProductForm(form => ({ ...form, quantity: e.target.value }))} required />
            </label>
          </div>
          <div className="form-group"><ProductImageField value={productForm.imageUrl} onChange={imageUrl => setProductForm(form => ({ ...form, imageUrl }))}
            upload={uploadProductImage} uploading={uploadingImage} onUploading={busy => { setUploadingImage(busy); onBusyChange(busy); }} inputClass="form-input" resolveImage={productImageUrl} /></div>
          <button className="btn btn-primary" disabled={!storeId || uploadingImage || savingProduct}>{savingProduct ? 'Adding product…' : 'Add Product'}</button>
        </fieldset>
      </form>
    </div>
  );
}

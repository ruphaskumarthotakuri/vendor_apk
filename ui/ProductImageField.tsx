import { useId, useState } from 'react';

const formats = ['image/jpeg', 'image/png', 'image/webp'];

export async function sendProductImage(base: string, token: string | null, file: File): Promise<string> {
  const response = await fetch(`${base}/product-images`, {
    method: 'POST',
    headers: { 'Content-Type': file.type, ...(token && { Authorization: `Bearer ${token}` }) },
    body: file,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.imageUrl !== 'string') {
    throw new Error(data?.error?.message || 'Image upload failed. Try again or enter an image URL.');
  }
  return data.imageUrl;
}

export function ProductImageField({ value, onChange, upload, uploading, onUploading, inputClass, resolveImage = url => url }: {
  value: string;
  onChange: (url: string) => void;
  upload: (file: File) => Promise<string>;
  uploading: boolean;
  onUploading: (uploading: boolean) => void;
  inputClass: string;
  resolveImage?: (url: string) => string;
}) {
  const id = useId();
  const [error, setError] = useState('');
  const [brokenImage, setBrokenImage] = useState('');
  const preview = resolveImage(value.trim());

  async function uploadFile(file: File) {
    setError('');
    if (!formats.includes(file.type) || file.size === 0 || file.size > 4 * 1024 * 1024) {
      setError('Choose a JPG, PNG, or WebP image up to 4 MB.');
      return;
    }
    onUploading(true);
    try {
      const url = await upload(file);
      setBrokenImage('');
      onChange(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      onUploading(false);
    }
  }

  const inputStyle = { width: '100%', minWidth: 0 };
  return <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, minWidth: 0 }}>
    <label htmlFor={`${id}-file`}>Upload product image</label>
    <input id={`${id}-file`} type="file" accept={formats.join(',')} className={inputClass} style={inputStyle} disabled={uploading}
      aria-describedby={`${id}-status`} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void uploadFile(file);
      }} />
    <small id={`${id}-status`} role="status">{uploading ? 'Uploading image…' : 'JPG, PNG, or WebP · up to 4 MB'}</small>
    {error && <p role="alert">{error}</p>}
    {/^https?:\/\//i.test(preview) && brokenImage !== preview && <img src={preview} alt="Product image preview"
      onError={() => setBrokenImage(preview)} style={{ width: 96, height: 96, borderRadius: 8, objectFit: 'cover' }} />}
    <label htmlFor={`${id}-url`}>Or enter an image URL</label>
    <input id={`${id}-url`} className={inputClass} style={inputStyle} type="text" inputMode="url" value={value} maxLength={500} disabled={uploading}
      onChange={event => { setError(''); onChange(event.target.value); }} />
  </div>;
}

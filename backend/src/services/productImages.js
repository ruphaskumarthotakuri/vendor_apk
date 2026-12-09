import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { ApiError } from '../domain.js';

export const productImageTypes = ['image/jpeg', 'image/png', 'image/webp'];

function matchesImageType(file, mime) {
  if (!Buffer.isBuffer(file) || file.length < 12) return false;
  if (mime === 'image/jpeg') return file.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (mime === 'image/png') return file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return mime === 'image/webp' && file.toString('ascii', 0, 4) === 'RIFF' && file.toString('ascii', 8, 12) === 'WEBP';
}

export async function uploadProductImage(req, res) {
  const mime = req.is(productImageTypes);
  if (!matchesImageType(req.body, mime)) {
    throw new ApiError(415, 'INVALID_PRODUCT_IMAGE', 'Choose a valid JPG, PNG, or WebP image.');
  }

  const { cloudName, apiKey, apiSecret, folder } = config.cloudinary;
  if (!cloudName || !/^[a-z\d_-]+$/i.test(cloudName) || !apiKey || !apiSecret) {
    throw new ApiError(503, 'IMAGE_UPLOAD_UNAVAILABLE', 'Image uploads are not configured. You can enter an image URL.');
  }

  const parameters = { allowed_formats: 'jpg,jpeg,png,webp', asset_folder: folder, overwrite: 'false', timestamp: String(Math.floor(Date.now() / 1000)) };
  const signatureInput = Object.entries(parameters).map(([key, value]) => `${key}=${value}`).join('&');
  const signature = createHash('sha256').update(signatureInput + apiSecret).digest('hex');
  const body = new FormData();
  for (const [key, value] of Object.entries({ ...parameters, api_key: apiKey, signature })) body.set(key, value);
  body.set('file', new Blob([req.body], { type: mime }), `product.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`);

  let result;
  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST', body, signal: AbortSignal.timeout(20_000), redirect: 'error',
    });
    if (!response.ok) {
      if (response.status === 400 || response.status === 415) {
        throw new ApiError(422, 'IMAGE_REJECTED', 'Cloudinary could not process this image. Choose another JPG, PNG, or WebP.');
      }
      console.error('Cloudinary image upload returned HTTP', response.status);
      throw new Error('Cloudinary request failed');
    }
    result = await response.json();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, 'IMAGE_UPLOAD_FAILED', 'Image upload failed. Try again or enter an image URL.');
  }
  if (typeof result?.secure_url !== 'string' || !result.secure_url.startsWith(`https://res.cloudinary.com/${cloudName}/image/upload/`) || result.secure_url.length > 500) {
    throw new ApiError(502, 'IMAGE_UPLOAD_FAILED', 'Cloudinary did not return a usable image URL.');
  }
  res.status(201).json({ imageUrl: result.secure_url });
}

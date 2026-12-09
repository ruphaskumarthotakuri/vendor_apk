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

  const body = new FormData();
  body.set('allowed_formats', 'jpg,jpeg,png,webp');
  body.set('asset_folder', folder);
  body.set('overwrite', 'false');
  body.set('file', new Blob([req.body], { type: mime }), `product.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`);

  let result;
  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST', body, signal: AbortSignal.timeout(20_000), redirect: 'error',
      headers: { Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}` },
    });
    if (!response.ok) {
      console.warn('Cloudinary product image upload rejected', { status: response.status });
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        throw new ApiError(502, 'CLOUDINARY_AUTH_REJECTED', 'Cloudinary rejected the upload credentials or permissions. Check that the cloud name, API key, and API secret belong to the same Cloudinary environment.');
      }
      if (response.status === 404) {
        throw new ApiError(502, 'CLOUDINARY_CLOUD_NOT_FOUND', 'Cloudinary could not find the upload endpoint. Check the cloud name in the backend settings.');
      }
      if (response.status === 429) {
        throw new ApiError(503, 'CLOUDINARY_RATE_LIMIT', 'Cloudinary is limiting uploads. Try again in a minute.');
      }
      if (response.status === 400 || response.status === 415) {
        throw new ApiError(422, 'IMAGE_REJECTED', 'Cloudinary rejected the file or upload settings. Try another JPG, PNG, or WebP, then check the upload folder if it still fails.');
      }
      throw new ApiError(502, 'IMAGE_UPLOAD_FAILED', 'Cloudinary could not complete the upload. Try again or enter an image URL.');
    }
    result = await response.json();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.warn('Cloudinary product image request failed', { name: err.name, code: err.cause?.code });
    if (err.name === 'TimeoutError') throw new ApiError(504, 'CLOUDINARY_TIMEOUT', 'Cloudinary took too long to respond. Try again.');
    throw new ApiError(502, 'IMAGE_UPLOAD_FAILED', 'The backend could not complete the Cloudinary request. Try again or enter an image URL.');
  }
  if (typeof result?.secure_url !== 'string' || !result.secure_url.startsWith(`https://res.cloudinary.com/${cloudName}/image/upload/`) || result.secure_url.length > 500) {
    throw new ApiError(502, 'IMAGE_UPLOAD_FAILED', 'Cloudinary did not return a usable image URL.');
  }
  res.status(201).json({ imageUrl: result.secure_url });
}

import { productImageUrl } from './api';

export function ProductThumbnail({ url }: { url?: string }) {
  return url ? <img className="product-thumbnail" src={productImageUrl(url)} alt="" width={48} height={48} loading="lazy" /> : <>—</>;
}

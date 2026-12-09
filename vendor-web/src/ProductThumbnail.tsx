import { productImageUrl } from './api';

const priceFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
});

export const formatPrice = (paise: number) => priceFormatter.format(paise / 100);

export function ProductThumbnail({ url }: { url?: string }) {
  return url ? <img className="product-thumbnail" src={productImageUrl(url)} alt="" width={48} height={48} loading="lazy" /> : <>—</>;
}

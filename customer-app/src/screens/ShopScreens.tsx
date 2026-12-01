import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { api, formatPaise } from '../api';
import { ProductImage } from '../components/ProductImage';
import { Lang, strings } from '../i18n';
import { colors } from '../theme';

export function ShopScreens({
  tab,
  lang,
  address,
  homeData,
  loadingHome,
  homeError,
  onRetryHome,
  onOpenAddresses,
  onOpenSearch,
  onOpenCategories,
  cart,
  onUpdateQty,
  favorites,
  onToggleFavorite,
  onOrderPlaced,
}: {
  tab: 'home' | 'categories' | 'search';
  lang: Lang;
  address: any;
  homeData: any;
  loadingHome: boolean;
  homeError: string;
  onRetryHome: () => void;
  onOpenAddresses: () => void;
  onOpenSearch: () => void;
  onOpenCategories: () => void;
  cart: Record<string, { product: any; quantity: number }>;
  onUpdateQty: (product: any, delta: number) => void;
  favorites: Set<string>;
  onToggleFavorite: (productId: string) => void;
  onOrderPlaced: (order: any) => void;
}) {
  const t = strings[lang];
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, 960);
  const [gridWidth, setGridWidth] = useState(0);
  const columns = contentWidth >= 760 ? 4 : contentWidth >= 500 ? 3 : 2;
  const cardWidth = Math.floor(((gridWidth || contentWidth - 32) - (columns - 1) * 12) / columns);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [productAttempt, setProductAttempt] = useState(0);
  const [productResult, setProductResult] = useState<{ key: string; products?: any[]; totalPages?: number; error?: string }>();

  const [detailProduct, setDetailProduct] = useState<any>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState('');
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [quoteResult, setQuoteResult] = useState<{ request: string; quote?: any; error?: string }>();
  const [orderError, setOrderError] = useState('');
  const [placing, setPlacing] = useState(false);
  const orderAttempt = useRef<{ request: string; key: string } | null>(null);
  const orderInFlight = useRef(false);

  useEffect(() => {
    const id = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [query]);

  const storeId = homeData?.store?._id;
  const params = new URLSearchParams({
    page: String(page),
    limit: '12',
    ...(tab === 'categories' && selectedCategory !== 'all' ? { category: selectedCategory } : {}),
    ...(tab === 'search' && debouncedQuery ? { q: debouncedQuery } : {}),
  });
  const productPath = storeId && tab !== 'home' ? `/customer/stores/${storeId}/products?${params}` : '';
  const productKey = `${productPath}:${productAttempt}`;
  const currentProducts = productResult?.key === productKey ? productResult : undefined;
  const searching = Boolean(productPath && !currentProducts);
  const totalPages = currentProducts?.totalPages ?? 1;
  useEffect(() => {
    if (!productPath) return;
    let cancelled = false;
    api<{ products: any[]; totalPages: number }>(productPath)
      .then(res => { if (!cancelled) setProductResult({ key: productKey, ...res }); })
      .catch(error => { if (!cancelled) setProductResult({ key: productKey, error: error.message }); });
    return () => { cancelled = true; };
  }, [productPath, productKey]);

  const cartItems = Object.values(cart);
  const cartCount = cartItems.reduce((s, i) => s + i.quantity, 0);
  const orderPayload = homeData?.store?._id && address?._id && cartItems.length
    ? JSON.stringify({
      storeId: homeData.store._id,
      addressId: address._id,
      couponCode: appliedCoupon || null,
      items: cartItems.map(i => ({ productId: i.product.productId, quantity: i.quantity })),
    })
    : '';
  const quoteRequest = `${quoteAttempt}:${orderPayload}`;
  const currentQuote = quoteResult?.request === quoteRequest ? quoteResult : undefined;
  const quote = currentQuote?.quote;

  useEffect(() => {
    if (!checkoutOpen || !orderPayload) return;
    let cancelled = false;
    api<{ quote: any }>('/customer/cart/quote', { method: 'POST', body: orderPayload })
      .then(res => { if (!cancelled) setQuoteResult({ request: quoteRequest, quote: res.quote }); })
      .catch(err => { if (!cancelled) setQuoteResult({ request: quoteRequest, error: err.message }); });
    return () => { cancelled = true; };
  }, [checkoutOpen, orderPayload, quoteRequest]);

  function applyCoupon() {
    setAppliedCoupon(couponCode.trim().toUpperCase());
    setOrderError('');
    setQuoteAttempt(value => value + 1);
  }

  function closeCheckout() {
    if (!orderInFlight.current) setCheckoutOpen(false);
  }

  async function submitOrder() {
    if (!orderPayload || !quote || orderInFlight.current) return;
    orderInFlight.current = true;
    setPlacing(true);
    setOrderError('');
    try {
      if (orderAttempt.current?.request !== orderPayload) {
        orderAttempt.current = { request: orderPayload, key: `app-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
      }
      const res = await api<{ order: any }>('/customer/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': orderAttempt.current.key },
        body: orderPayload,
      });
      orderAttempt.current = null;
      setCheckoutOpen(false);
      onOrderPlaced(res.order);
    } catch (err: any) {
      setOrderError(err.message);
    } finally {
      orderInFlight.current = false;
      setPlacing(false);
    }
  }

  function renderProductCard(item: any) {
    const qty = cart[item.productId]?.quantity || 0;
    const isFav = favorites.has(item.productId);
    const name = lang === 'te' && item.nameTe ? item.nameTe : item.name;
    return (
      <View key={item.productId} style={[styles.productCard, { width: cardWidth }]}>
        <View style={styles.productTop}>
          <Pressable accessibilityRole="button" accessibilityLabel={name} style={styles.productImageButton} onPress={() => setDetailProduct(item)}>
            <ProductImage uri={item.imageUrl} size={Math.min(122, cardWidth - 30)} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t.favorites} accessibilityState={{ selected: isFav }} style={styles.favoriteButton} onPress={() => onToggleFavorite(item.productId)}>
            <Text style={styles.favoriteIcon}>{isFav ? '♥' : '♡'}</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setDetailProduct(item)}><Text style={styles.prodName} numberOfLines={2}>{name}</Text></Pressable>
        <Text style={styles.prodUnit}>{item.unit}</Text>
        <View style={styles.prodBottom}>
          <View style={styles.priceRow}>
            <Text style={styles.prodPrice}>{formatPaise(item.pricePaise)}</Text>
            {item.mrpPaise > item.pricePaise && <Text style={styles.prodMrp}>{formatPaise(item.mrpPaise)}</Text>}
          </View>
          {!item.inStock ? (
            <Text style={styles.outStock}>{t.outOfStock}</Text>
          ) : qty === 0 ? (
            <Pressable accessibilityRole="button" style={styles.addBtn} onPress={() => onUpdateQty(item, 1)}>
              <Text style={styles.addBtnText}>{t.addToCart}</Text>
            </Pressable>
          ) : (
            <View style={styles.qtyBox}>
              <Pressable style={styles.qtyBtn} onPress={() => onUpdateQty(item, -1)}><Text style={styles.qtyBtnText}>−</Text></Pressable>
              <Text style={styles.qtyNum}>{qty}</Text>
              <Pressable style={styles.qtyBtn} onPress={() => onUpdateQty(item, 1)}><Text style={styles.qtyBtnText}>+</Text></Pressable>
            </View>
          )}
        </View>
      </View>
    );
  }

  const displayedProducts = tab === 'home' ? (homeData?.products || []) : currentProducts?.products ?? [];

  return (
    <View style={styles.shopScreen}>
      <Pressable accessibilityRole="button" style={styles.locationBar} onPress={onOpenAddresses}>
        <View style={{ flex: 1 }}>
          <Text style={styles.locLabel}>{t.deliveringTo}</Text>
          <Text style={styles.locValue} numberOfLines={1}>
            {address ? `${address.label} — ${address.line1}` : t.chooseAddress}
          </Text>
        </View>
        {homeData?.serviceable && (
          <View style={styles.etaBadge}>
              <Text style={styles.etaText}>{homeData.estimatedDeliveryMinutes} {t.etaSuffix}</Text>
          </View>
        )}
      </Pressable>

      {tab === 'home' && <View style={styles.searchWrap}>
        <Pressable accessibilityRole="button" onPress={onOpenSearch} style={[styles.searchInput, styles.searchLauncher]}>
          <Text style={styles.searchPrompt}>{t.searchPlaceholder}</Text><Text style={styles.searchArrow} accessibilityElementsHidden>→</Text>
        </Pressable>
      </View>}

      {tab === 'search' && (
        <View style={styles.searchWrap}>
          <TextInput
            style={styles.searchInput}
            accessibilityLabel={t.search}
            placeholder={t.searchPlaceholder}
            value={query}
            onChangeText={setQuery}
          />
        </View>
      )}

      {(tab === 'categories' || (tab === 'home' && !!homeData?.categories?.length)) && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.catStrip} contentContainerStyle={{ paddingHorizontal: 14, gap: 8 }}>
          {[{ slug: 'all', name: 'All', nameTe: 'అన్నీ' }, ...(homeData?.categories || [])].map((cat: any) => (
            <Pressable
              key={cat.slug}
              style={[styles.catPill, tab === 'categories' && selectedCategory === cat.slug && styles.catPillActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: tab === 'categories' && selectedCategory === cat.slug }}
              onPress={() => { setSelectedCategory(cat.slug); setPage(1); if (tab === 'home') onOpenCategories(); }}
            >
              <Text style={[styles.catText, tab === 'categories' && selectedCategory === cat.slug && styles.catTextActive]}>
                {lang === 'te' && cat.nameTe ? cat.nameTe : cat.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      <ScrollView contentContainerStyle={styles.catalogContent}>
        {loadingHome ? (
          <ActivityIndicator size="large" color={colors.green} style={{ marginTop: 40 }} />
        ) : homeError ? (
          <View style={styles.emptyCard}>
            <Text style={styles.errorText}>{homeError}</Text>
            <Pressable style={styles.retryBtn} onPress={onRetryHome}><Text style={styles.retryText}>{t.retry}</Text></Pressable>
          </View>
        ) : !homeData?.serviceable ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{t.outOfCoverageTitle}</Text>
            <Text style={styles.emptySub}>{t.outOfCoverageBody}</Text>
            <Pressable style={styles.retryBtn} onPress={onOpenAddresses}><Text style={styles.retryText}>{t.requestCoverage}</Text></Pressable>
          </View>
        ) : (
          <>
            {tab === 'home' && (homeData.promotions || []).length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
                {homeData.promotions.map((p: any) => (
                  <View key={p._id} style={styles.promoCard}>
                    <Text style={styles.promoTitle}>{lang === 'te' && p.titleTe ? p.titleTe : p.title}</Text>
                    <Text style={styles.promoSub}>{p.subtitle}</Text>
                    {p.couponCode ? <Text style={styles.promoCode}>Use {p.couponCode}</Text> : null}
                  </View>
                ))}
              </ScrollView>
            )}

            {searching ? (
              <ActivityIndicator color={colors.green} style={{ marginTop: 20 }} />
            ) : currentProducts?.error ? (
              <View style={styles.emptyCard}>
                <Text accessibilityRole="alert" style={styles.errorText}>{currentProducts.error}</Text>
                <Pressable style={styles.retryBtn} onPress={() => setProductAttempt(attempt => attempt + 1)}><Text style={styles.retryText}>{t.retry}</Text></Pressable>
              </View>
            ) : displayedProducts.length === 0 ? (
              <View style={styles.emptyCard}><Text style={styles.emptySub}>{t.noProducts}</Text></View>
            ) : (
              <>
                <Text accessibilityRole="header" style={styles.catalogTitle}>{tab === 'home' ? t.shopEssentials : t.products}</Text>
                <View style={styles.grid} onLayout={event => setGridWidth(event.nativeEvent.layout.width)}>{displayedProducts.map(renderProductCard)}</View>
              </>
            )}

            {(tab === 'categories' || tab === 'search') && totalPages > 1 && (
              <View style={styles.pager}>
                <Pressable disabled={page <= 1} onPress={() => setPage(p => p - 1)} style={styles.pageBtn}><Text>Prev</Text></Pressable>
                <Text style={{ color: colors.muted }}>Page {page} / {totalPages}</Text>
                <Pressable disabled={page >= totalPages} onPress={() => setPage(p => p + 1)} style={styles.pageBtn}><Text>Next</Text></Pressable>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {cartCount > 0 && (
        <Pressable
          accessibilityRole="button"
          style={styles.floatingCart}
          onPress={() => {
            if (!address) {
              onOpenAddresses();
              return;
            }
            setOrderError('');
            setQuoteAttempt(value => value + 1);
            setCheckoutOpen(true);
          }}
        >
          <Text style={styles.floatingText}>{t.viewCart}</Text><Text style={styles.cartCount}>{cartCount}</Text>
        </Pressable>
      )}

      <Modal visible={Boolean(detailProduct)} transparent animationType="fade" onRequestClose={() => setDetailProduct(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {detailProduct && (
              <>
                <View style={{ alignItems: 'center', marginBottom: 12 }}>
                  <ProductImage uri={detailProduct.imageUrl} size={130} />
                </View>
                <Text style={styles.modalTitle}>{lang === 'te' && detailProduct.nameTe ? detailProduct.nameTe : detailProduct.name}</Text>
                <Text style={styles.prodUnit}>{detailProduct.unit} • {formatPaise(detailProduct.pricePaise)}</Text>
                {detailProduct.description ? <Text style={{ color: colors.muted, marginTop: 8 }}>{detailProduct.description}</Text> : null}
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                  <Pressable style={[styles.retryBtn, { flex: 1, backgroundColor: colors.surfaceAlt }]} onPress={() => setDetailProduct(null)}>
                    <Text style={{ color: colors.text, fontWeight: '700' }}>Close</Text>
                  </Pressable>
                  {detailProduct.inStock && (
                    <Pressable style={[styles.retryBtn, { flex: 1 }]} onPress={() => { onUpdateQty(detailProduct, 1); setDetailProduct(null); }}>
                      <Text style={styles.retryText}>{t.addToCart}</Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={checkoutOpen} animationType="slide" onRequestClose={closeCheckout}>
        <SafeAreaView style={styles.checkoutScreen}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.checkoutContent}>
          <View style={styles.checkoutHeader}>
            <Text accessibilityRole="header" style={styles.checkoutTitle}>{t.checkout}</Text>
            <Pressable accessibilityRole="button" style={styles.closeButton} onPress={closeCheckout} disabled={placing}>
              <Text style={styles.closeText}>{t.close}</Text>
            </Pressable>
          </View>

          {!cartItems.length ? <Text style={styles.emptySub}>{t.emptyCart}</Text> : null}

          {cartItems.map(({ product, quantity }) => (
            <View key={product.productId} style={styles.cartRow}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700' }}>{product.name}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{product.unit} • {formatPaise(product.pricePaise)}</Text>
              </View>
              <View style={styles.qtyBox}>
                <Pressable accessibilityLabel={`${product.name} −`} disabled={placing} style={styles.checkoutQtyBtn} onPress={() => onUpdateQty(product, -1)}><Text style={styles.qtyBtnText}>−</Text></Pressable>
                <Text style={styles.qtyNum}>{quantity}</Text>
                <Pressable accessibilityLabel={`${product.name} +`} disabled={placing} style={styles.checkoutQtyBtn} onPress={() => onUpdateQty(product, 1)}><Text style={styles.qtyBtnText}>+</Text></Pressable>
              </View>
            </View>
          ))}

          {!!cartItems.length && (
            <View style={styles.couponRow}>
              <TextInput accessibilityLabel={t.couponCode} style={[styles.searchInput, { flex: 1 }]} placeholder={t.couponCode} value={couponCode} onChangeText={setCouponCode} autoCapitalize="characters" maxLength={40} editable={!placing} />
              <Pressable style={styles.retryBtn} onPress={applyCoupon} disabled={placing}><Text style={styles.retryText}>{t.applyCoupon}</Text></Pressable>
            </View>
          )}

          {orderPayload && !currentQuote ? <ActivityIndicator color={colors.green} /> : null}
          {currentQuote?.error ? (
            <View>
              <Text accessibilityRole="alert" style={styles.errorText}>{currentQuote.error}</Text>
              <Pressable onPress={() => setQuoteAttempt(value => value + 1)} style={styles.retryBtn}><Text style={styles.retryText}>{t.retry}</Text></Pressable>
            </View>
          ) : null}

          {quote && (
            <View style={styles.emptyCard}>
              <View style={styles.quoteRow}><Text>{t.subtotal}</Text><Text>{formatPaise(quote.pricing.subtotalPaise)}</Text></View>
              {quote.pricing.discountPaise > 0 && <View style={styles.quoteRow}><Text>{t.discount}</Text><Text>−{formatPaise(quote.pricing.discountPaise)}</Text></View>}
              <View style={styles.quoteRow}><Text>{t.deliveryFee}</Text><Text>{formatPaise(quote.pricing.deliveryPaise)}</Text></View>
              <View style={[styles.quoteRow, { borderTopWidth: 1, borderColor: colors.border, paddingTop: 8, marginTop: 6 }]}>
                <Text style={[styles.totalText, { flexShrink: 1 }]}>{t.total}</Text>
                <Text style={styles.totalText}>{formatPaise(quote.pricing.totalPaise)}</Text>
              </View>
            </View>
          )}

          {!!cartItems.length && <View style={styles.paymentNote}>
            <Text style={styles.paymentTitle}>{t.cod}</Text>
            <Text style={styles.emptySub}>{t.payAtDelivery}</Text>
          </View>}
          {orderError ? <Text accessibilityRole="alert" style={styles.errorText}>{orderError}</Text> : null}
          <Pressable accessibilityRole="button" style={[styles.placeBtn, (!quote || placing) && styles.placeDisabled]} onPress={submitOrder} disabled={!quote || placing}>
            {placing ? <ActivityIndicator color="#fff" /> : <Text style={styles.placeText}>{t.placeOrder}</Text>}
          </Pressable>
        </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  shopScreen: { flex: 1, width: '100%', maxWidth: 960, alignSelf: 'center' },
  locationBar: { backgroundColor: colors.greenDark, paddingHorizontal: 16, paddingVertical: 16, minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 10 },
  locLabel: { fontSize: 12, fontWeight: '700', color: colors.lime },
  locValue: { fontSize: 17, fontWeight: '800', color: colors.surface, marginTop: 3 },
  etaBadge: { backgroundColor: colors.lime, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 10 },
  etaText: { color: colors.greenDark, fontWeight: '800', fontSize: 13 },
  searchWrap: { paddingHorizontal: 16, paddingTop: 12 },
  searchInput: { minHeight: 48, backgroundColor: colors.surface, color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  searchLauncher: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  searchPrompt: { color: colors.muted, flexShrink: 1, fontSize: 14 },
  searchArrow: { color: colors.green, fontSize: 20 },
  catStrip: { flexGrow: 0, marginTop: 10 },
  catPill: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, alignSelf: 'center' },
  catPillActive: { backgroundColor: colors.green, borderColor: colors.green },
  catText: { color: colors.text, fontWeight: '600', fontSize: 13 },
  catTextActive: { color: '#fff' },
  promoCard: { width: 250, backgroundColor: colors.greenSoft, borderRadius: 16, padding: 16, marginRight: 10 },
  promoTitle: { color: colors.greenDark, fontWeight: '800', fontSize: 17 },
  promoSub: { color: colors.muted, fontSize: 13, marginTop: 4 },
  promoCode: { color: colors.green, fontWeight: '700', marginTop: 10, fontSize: 13 },
  catalogContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 108 },
  catalogTitle: { color: colors.text, fontSize: 22, fontWeight: '800', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  productCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 10, borderWidth: 1, borderColor: colors.border },
  productTop: { backgroundColor: colors.surfaceAlt, borderRadius: 11, marginBottom: 10 },
  productImageButton: { alignItems: 'center', justifyContent: 'center', minHeight: 118 },
  favoriteButton: { position: 'absolute', right: 2, top: 2, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  favoriteIcon: { fontSize: 21, color: colors.greenDark },
  prodName: { fontWeight: '700', fontSize: 15, color: colors.text, minHeight: 40 },
  prodUnit: { fontSize: 12, color: colors.muted, marginTop: 2 },
  prodBottom: { gap: 8, marginTop: 10 },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 6 },
  prodPrice: { fontWeight: '800', fontSize: 16, color: colors.text },
  prodMrp: { fontSize: 11, color: colors.muted, textDecorationLine: 'line-through' },
  outStock: { fontSize: 11, color: colors.red, fontWeight: '700' },
  addBtn: { minHeight: 44, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.greenSoft, borderRadius: 10 },
  addBtnText: { color: colors.green, fontWeight: '800', fontSize: 12 },
  qtyBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.green, borderRadius: 10 },
  qtyBtn: { minHeight: 44, minWidth: 40, alignItems: 'center', justifyContent: 'center' },
  checkoutQtyBtn: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  qtyBtnText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  qtyNum: { color: '#fff', fontWeight: '800', paddingHorizontal: 4 },
  floatingCart: { position: 'absolute', bottom: 14, left: 16, right: 16, backgroundColor: colors.greenDark, borderRadius: 14, paddingHorizontal: 16, minHeight: 54, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, elevation: 4 },
  floatingText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  cartCount: { backgroundColor: colors.lime, color: colors.greenDark, fontWeight: '800', borderRadius: 14, minWidth: 28, textAlign: 'center', paddingVertical: 4, paddingHorizontal: 7 },
  emptyCard: { backgroundColor: colors.surface, borderRadius: 14, padding: 18, borderWidth: 1, borderColor: colors.border, alignItems: 'stretch', gap: 8 },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  emptySub: { color: colors.muted },
  errorText: { backgroundColor: colors.redSoft, color: colors.red, padding: 10, borderRadius: 10, marginBottom: 8 },
  retryBtn: { backgroundColor: colors.green, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  retryText: { color: '#fff', fontWeight: '700' },
  pager: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  pageBtn: { backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: colors.surface, borderRadius: 18, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  checkoutScreen: { flex: 1, backgroundColor: colors.bg },
  checkoutContent: { width: '100%', maxWidth: 600, alignSelf: 'center', padding: 16, paddingTop: 24, paddingBottom: 32 },
  checkoutHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 16 },
  checkoutTitle: { color: colors.text, fontSize: 26, fontWeight: '800', flexShrink: 1 },
  closeButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  closeText: { color: colors.greenDark, fontWeight: '700' },
  couponRow: { flexDirection: 'row', gap: 8, marginVertical: 12 },
  cartRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 8 },
  quoteRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  totalText: { color: colors.text, fontWeight: '800', fontSize: 16 },
  paymentNote: { backgroundColor: colors.greenSoft, borderRadius: 12, padding: 14, gap: 4, marginVertical: 14 },
  paymentTitle: { color: colors.greenDark, fontWeight: '800', fontSize: 15 },
  placeBtn: { backgroundColor: colors.green, paddingVertical: 16, borderRadius: 14, alignItems: 'center' },
  placeDisabled: { opacity: 0.55 },
  placeText: { color: '#fff', fontWeight: '800', fontSize: 16 },
});

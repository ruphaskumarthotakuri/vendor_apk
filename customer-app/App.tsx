import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { api, connectCustomerSocket, getToken, loadApiBase, setToken } from './src/api';
import { Lang, strings } from './src/i18n';
import { AddressModal } from './src/screens/AddressModal';
import { LoginScreen } from './src/screens/LoginScreen';
import { AccountScreen, OrdersScreen } from './src/screens/OrdersAndAccountScreens';
import { ShopScreens } from './src/screens/ShopScreens';
import { colors } from './src/theme';

type Tab = 'home' | 'categories' | 'search' | 'orders' | 'account';

export default function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [addresses, setAddresses] = useState<any[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<any>(null);
  const [addressModalOpen, setAddressModalOpen] = useState(false);

  const [homeAttempt, setHomeAttempt] = useState(0);
  const [homeResult, setHomeResult] = useState<{ key: string; data?: any; error?: string }>();
  const [cart, setCart] = useState<Record<string, { product: any; quantity: number }>>({});
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [ordersTick, setOrdersTick] = useState(0);

  const t = strings[lang];

  useEffect(() => {
    (async () => {
      await loadApiBase();
      const token = await getToken();
      if (token) {
        try {
          const res = await api<{ user: any }>('/auth/me');
          if (res.user.role === 'customer') setUser(res.user);
          else await setToken(null);
        } catch {
          await setToken(null);
        }
      }
      setBooting(false);
    })();
  }, []);

  const refreshAddresses = useCallback(() => api<{ addresses: any[] }>('/customer/addresses').then(({ addresses: next }) => {
    setAddresses(next);
    setSelectedAddress((current: any) => current ?? next.find(address => address.isDefault) ?? next[0] ?? null);
  }), []);

  useEffect(() => {
    if (!user) return;
    refreshAddresses().catch(() => { });
    api<{ favorites: any[] }>('/customer/favorites')
      .then(res => setFavorites(new Set(res.favorites.map(f => String(f._id || f)))))
      .catch(() => { });
  }, [user, refreshAddresses]);

  const homePath = selectedAddress?._id ? `/customer/home?addressId=${selectedAddress._id}` : '/customer/home';
  const homeKey = `${homePath}:${homeAttempt}`;
  const currentHome = homeResult?.key === homeKey ? homeResult : undefined;
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api(homePath).then(data => {
      if (!cancelled) setHomeResult({ key: homeKey, data });
    }).catch(error => {
      if (!cancelled) setHomeResult({ key: homeKey, error: error.message });
    });
    return () => { cancelled = true; };
  }, [user, homePath, homeKey]);

  useEffect(() => {
    if (!user) return;
    let socket: any;
    getToken().then((tok) => {
      if (!tok) return;
      socket = connectCustomerSocket(tok);
      socket.on('order:updated', () => setOrdersTick(v => v + 1));
      socket.on('order:created', () => setOrdersTick(v => v + 1));
    });
    return () => { socket?.disconnect(); };
  }, [user]);

  function updateQty(product: any, delta: number) {
    setCart((prev) => {
      const cur = prev[product.productId]?.quantity || 0;
      const next = cur + delta;
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[product.productId];
        return copy;
      }
      return { ...prev, [product.productId]: { product, quantity: next } };
    });
  }

  async function toggleFavorite(productId: string) {
    const isFav = favorites.has(productId);
    setFavorites((prev) => {
      const next = new Set(prev);
      if (isFav) next.delete(productId);
      else next.add(productId);
      return next;
    });
    await api(`/customer/favorites/${productId}`, { method: isFav ? 'DELETE' : 'POST' }).catch(() => { });
  }

  if (booting) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={colors.green} />
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <>
        <StatusBar style="light" />
        <LoginScreen
          lang={lang}
          onToggleLang={() => setLang(l => (l === 'en' ? 'te' : 'en'))}
          onSuccess={(u) => setUser(u)}
        />
      </>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />
      <View style={{ flex: 1 }}>
        {(tab === 'home' || tab === 'categories' || tab === 'search') && (
          <ShopScreens
            tab={tab}
            lang={lang}
            address={selectedAddress}
            homeData={currentHome?.data}
            loadingHome={!currentHome}
            homeError={currentHome?.error || ''}
            onRetryHome={() => setHomeAttempt(attempt => attempt + 1)}
            onOpenAddresses={() => setAddressModalOpen(true)}
            onOpenSearch={() => setTab('search')}
            onOpenCategories={() => setTab('categories')}
            cart={cart}
            onUpdateQty={updateQty}
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
            onOrderPlaced={() => {
              setCart({});
              setOrdersTick(v => v + 1);
              setTab('orders');
            }}
          />
        )}
        {tab === 'orders' && (
          <OrdersScreen
            lang={lang}
            refreshTick={ordersTick}
            onReorder={() => setTab('home')}
          />
        )}
        {tab === 'account' && (
          <AccountScreen
            lang={lang}
            user={user}
            onToggleLang={() => setLang(l => (l === 'en' ? 'te' : 'en'))}
            onOpenAddresses={() => setAddressModalOpen(true)}
            onSignOut={() => {
              setUser(null);
              setTab('home');
              setAddresses([]);
              setSelectedAddress(null);
              setAddressModalOpen(false);
              setHomeResult(undefined);
              setCart({});
              setFavorites(new Set());
            }}
          />
        )}
      </View>

      <View style={styles.tabBar}>
        {(['home', 'categories', 'search', 'orders', 'account'] as Tab[]).map(key => (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} style={[styles.tabItem, tab === key && styles.tabSelected]} onPress={() => setTab(key)}>
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{t[key]}</Text>
          </Pressable>
        ))}
      </View>

      <AddressModal
        visible={addressModalOpen}
        lang={lang}
        addresses={addresses}
        selectedId={selectedAddress?._id || null}
        onSelect={setSelectedAddress}
        onRefresh={refreshAddresses}
        onClose={() => setAddressModalOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  tabBar: { flexDirection: 'row', backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.border, paddingVertical: 8, paddingHorizontal: 6, gap: 3 },
  tabItem: { flex: 1, minHeight: 48, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  tabSelected: { backgroundColor: colors.greenSoft },
  tabText: { fontSize: 12, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  tabTextActive: { color: colors.green, fontWeight: '800' },
});

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, formatPaise, getApiBase, getToken, saveApiBase, setToken } from '../api';
import { Lang, strings } from '../i18n';
import { colors } from '../theme';

export function OrdersScreen({
  lang,
  refreshTick,
  onReorder,
}: {
  lang: Lang;
  refreshTick: number;
  onReorder: () => void;
}) {
  const t = strings[lang];
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [trackingOrder, setTrackingOrder] = useState<string>();
  const [tracking, setTracking] = useState<Record<string, {
    code?: string;
    photo?: { uri: string; headers: { Authorization: string } };
    estimatedMinutes?: number;
    rider?: { name: string; phone?: string };
    location?: { point: { coordinates: [number, number] }; capturedAt: string };
  }>>({});

  async function loadTracking(id: string) {
    const details = await api<{ rider?: { name: string; phone?: string }; location?: { point: { coordinates: [number, number] }; capturedAt: string }; hasPhoto: boolean; estimatedMinutes: number }>(`/customer/orders/${id}/tracking`);
    const code = await api<{ code: string }>(`/customer/orders/${id}/delivery-code`).catch(() => undefined);
    const token = details.hasPhoto ? await getToken() : null;
    const photo = token ? { uri: `${getApiBase()}/customer/orders/${id}/tracking/photo`, headers: { Authorization: `Bearer ${token}` } } : undefined;
    setTracking(value => ({ ...value, [id]: { ...details, code: code?.code, photo } }));
  }

  const load = useCallback(() => api<{ orders: any[] }>('/customer/orders')
    .then(({ orders: next }) => { setOrders(next); setError(''); })
    .catch(err => setError(err.message))
    .finally(() => setLoading(false)), []);

  useEffect(() => { void load(); }, [load, refreshTick]);
  const trackingActive = orders.some(order => order._id === trackingOrder && order.status === 'out_for_delivery');
  useEffect(() => {
    if (!trackingOrder || !trackingActive) return;
    const timer = setInterval(() => void loadTracking(trackingOrder).catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, [trackingActive, trackingOrder]);

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.screen}>
      <Text accessibilityRole="header" style={styles.pageTitle}>{t.orders}</Text>
      {error ? (
        <View style={styles.card}>
          <Text style={styles.error}>{error}</Text>
          <Pressable style={styles.btn} onPress={load}><Text style={styles.btnText}>{t.retry}</Text></Pressable>
        </View>
      ) : loading ? (
        <ActivityIndicator color={colors.green} style={{ marginTop: 30 }} />
      ) : orders.length === 0 ? (
        <View style={styles.card}><Text style={{ color: colors.muted }}>{t.noOrders}</Text></View>
      ) : (
        orders.map(order => (
          <View key={order._id} style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', fontSize: 15 }}>{order.orderNumber}</Text>
              <Text style={[
                styles.statusPill,
                ['cancelled', 'failed_delivery'].includes(order.status) && styles.statusDanger,
                ['placed', 'preparing', 'awaiting_payment'].includes(order.status) && styles.statusWaiting,
              ]}>{order.status.replaceAll('_', ' ')}</Text>
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>
              {order.storeSnapshot?.name} • {order.paymentMethod === 'cod' ? t.cod : order.paymentMethod?.toUpperCase()} ({order.paymentStatus})
            </Text>
            <Text style={{ fontWeight: '700', marginTop: 8 }}>{formatPaise(order.pricing?.totalPaise)}</Text>
            {order.status === 'out_for_delivery' && order.riderAssignment && (
              <View style={{ gap: 8, marginTop: 10 }}>
                <Pressable style={styles.outlineBtn} onPress={() => {
                  setTrackingOrder(order._id);
                  void loadTracking(order._id).catch(err => setError(err.message));
                }}>
                  <Text style={styles.outlineText}>{lang === 'te' ? 'రైడర్ వివరాలు చూడండి' : 'Show rider and delivery code'}</Text>
                </Pressable>
                {tracking[order._id]?.rider && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {tracking[order._id]?.photo && <Image source={tracking[order._id].photo} style={{ width: 36, height: 36, borderRadius: 18 }} />}
                  <Text>{tracking[order._id].rider?.name} · {tracking[order._id].estimatedMinutes} {t.etaSuffix}</Text>
                </View>}
                {tracking[order._id]?.rider?.phone && <Pressable onPress={() => Linking.openURL(`tel:${tracking[order._id].rider?.phone}`).catch(err => setError(err.message))}><Text style={styles.outlineText}>{lang === 'te' ? 'రైడర్‌కు కాల్ చేయండి' : 'Call rider'}</Text></Pressable>}
                {tracking[order._id]?.code && <Text style={styles.sectionTitle}>{lang === 'te' ? 'డెలివరీ కోడ్' : 'Delivery code'} {tracking[order._id].code}</Text>}
                {tracking[order._id]?.location && <Pressable onPress={() => {
                  const [lng, lat] = tracking[order._id].location!.point.coordinates;
                  void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(err => setError(err.message));
                }}><Text style={styles.outlineText}>Last location · {new Date(tracking[order._id].location!.capturedAt).toLocaleTimeString()}</Text></Pressable>}
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <Pressable
                style={styles.outlineBtn}
                onPress={async () => {
                  await api(`/customer/orders/${order._id}/reorder`, { method: 'POST' });
                  onReorder();
                }}
              >
                <Text style={styles.outlineText}>{t.reorder}</Text>
              </Pressable>

              {['awaiting_payment', 'placed', 'confirmed', 'preparing', 'ready_for_pickup', 'rider_assigned'].includes(order.status) && (
                <Pressable
                  style={styles.dangerBtn}
                  onPress={async () => {
                    await api(`/customer/orders/${order._id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'Customer cancelled' }) });
                    await load();
                  }}
                >
                  <Text style={styles.dangerText}>{t.cancelOrder}</Text>
                </Pressable>
              )}

              {order.status === 'delivered' && !order.rating?.score && (
                <Pressable
                  style={styles.outlineBtn}
                  onPress={async () => {
                    await api(`/customer/orders/${order._id}/rate`, { method: 'POST', body: JSON.stringify({ score: 5, comment: 'Fast village delivery!' }) });
                    await load();
                  }}
                >
                  <Text style={styles.outlineText}>{t.rateOrder} (5★)</Text>
                </Pressable>
              )}
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

export function AccountScreen({
  lang,
  user,
  onToggleLang,
  onOpenAddresses,
  onSignOut,
}: {
  lang: Lang;
  user: any;
  onToggleLang: () => void;
  onOpenAddresses: () => void;
  onSignOut: () => void;
}) {
  const t = strings[lang];
  const [notifications, setNotifications] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [apiUrl, setApiUrl] = useState(getApiBase());
  const [notice, setNotice] = useState('');

  useEffect(() => {
    Promise.all([
      api<{ notifications: any[] }>('/customer/notifications'),
      api<{ tickets: any[] }>('/customer/support'),
    ]).then(([n, s]) => {
      setNotifications(n.notifications);
      setTickets(s.tickets);
    }).catch(() => {});
  }, []);

  async function submitTicket() {
    if (!subject.trim() || !message.trim()) return;
    await api('/customer/support', { method: 'POST', body: JSON.stringify({ subject, message }) });
    setSubject(''); setMessage('');
    const s = await api<{ tickets: any[] }>('/customer/support');
    setTickets(s.tickets);
    setNotice('Support ticket created.');
  }

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.screen}>
      <Text accessibilityRole="header" style={styles.pageTitle}>{t.account}</Text>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      <View style={styles.card}>
        <Text style={{ fontWeight: '800', fontSize: 17 }}>{user.email || user.phone}</Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
          <Pressable style={[styles.outlineBtn, { flex: 1 }]} onPress={onToggleLang}>
            <Text style={styles.outlineText}>{t.language}: {lang === 'en' ? 'English' : 'తెలుగు'}</Text>
          </Pressable>
          <Pressable style={[styles.outlineBtn, { flex: 1 }]} onPress={onOpenAddresses}>
            <Text style={styles.outlineText}>{t.savedAddresses}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t.support}</Text>
        <TextInput style={styles.input} placeholder="Subject" value={subject} onChangeText={setSubject} />
        <TextInput style={styles.input} placeholder="Describe your issue…" value={message} onChangeText={setMessage} multiline />
        <Pressable style={styles.btn} onPress={submitTicket}><Text style={styles.btnText}>Submit Ticket</Text></Pressable>
        {tickets.slice(0, 3).map(tk => (
          <Text key={tk._id} style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>• {tk.subject} ({tk.status})</Text>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t.notifications} ({notifications.length})</Text>
        {notifications.slice(0, 4).map(n => (
          <Text key={n._id} style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>• {n.title}: {n.body}</Text>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Backend API URL</Text>
        <TextInput style={styles.input} value={apiUrl} onChangeText={setApiUrl} autoCapitalize="none" />
        <Pressable style={styles.outlineBtn} onPress={async () => { await saveApiBase(apiUrl); setNotice('Backend URL saved.'); }}>
          <Text style={styles.outlineText}>Save API URL</Text>
        </Pressable>
      </View>

      <Pressable
        style={styles.dangerBtn}
        onPress={async () => {
          await setToken(null);
          onSignOut();
        }}
      >
        <Text style={styles.dangerText}>{t.signOut}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { width: '100%', maxWidth: 780, alignSelf: 'center', padding: 16, gap: 14, paddingBottom: 36 },
  pageTitle: { color: colors.text, fontSize: 29, fontWeight: '800', marginVertical: 4 },
  card: { backgroundColor: colors.surface, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: colors.border },
  sectionTitle: { fontWeight: '800', fontSize: 15, marginBottom: 8 },
  statusPill: { backgroundColor: colors.greenSoft, color: colors.green, fontWeight: '700', fontSize: 11, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, textTransform: 'capitalize' },
  statusDanger: { backgroundColor: colors.redSoft, color: colors.red },
  statusWaiting: { backgroundColor: colors.amberSoft, color: colors.amber },
  btn: { minHeight: 46, backgroundColor: colors.green, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '700' },
  outlineBtn: { minHeight: 44, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  outlineText: { color: colors.green, fontWeight: '700', fontSize: 12 },
  dangerBtn: { minHeight: 44, backgroundColor: colors.redSoft, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  dangerText: { color: colors.red, fontWeight: '700', fontSize: 12 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 8, backgroundColor: colors.bg },
  error: { color: colors.red, marginBottom: 8 },
  notice: { backgroundColor: colors.greenSoft, color: colors.green, padding: 10, borderRadius: 10 },
});

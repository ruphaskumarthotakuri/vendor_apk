import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as DocumentPicker from 'expo-document-picker';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { File } from 'expo-file-system';
import { io } from 'socket.io-client';
import { colors } from '../../ui/colors';
import { cacheKey, loadSession, origin, request, RequestError, saveSession } from './api';
import { currentLocation, requestBackgroundLocation, requireBackgroundLocation, startTracking, stopTracking } from './location';

type Point = { coordinates: [number, number] };
type Place = { name?: string; line1?: string; landmark?: string; phone?: string; instructions?: string; packages?: number; location?: Point };
type Assignment = {
  id: string; state: string; orderNumber: string; storeName: string; estimatedMinutes: number;
  pickupMetres: number; deliveryMetres: number; earningsPaise: number; cashDuePaise: number; expiresAt: string;
  cashCollectedAt?: string; orderStatus?: string; pickup?: Place; dropoff?: Place;
};
type Dashboard = { profile: { name: string; approval: string; online: boolean; vehicle: string; idleLocationSeconds: number; activeLocationSeconds: number }; assignment: Assignment | null; documents: string[] };
type Finance = { todayPaise: number; weekPaise: number; monthPaise: number; completedToday: number; outstandingCashPaise: number; pendingPayoutPaise: number; paidOutPaise: number; incentivePaise: number; deductionPaise: number; collectedPaise: number; records: { _id: string; kind: string; amountPaise: number; createdAt: string }[] };
type History = { deliveries: { _id: string; orderNumber: string; state: string; storeName: string; earningsPaise: number; createdAt: string }[]; hasMore: boolean };
type PlaceOptions = { villages: { _id: string; name: string }[]; vehicles: string[] };
type RiderNotification = { _id: string; title: string; body: string; readAt?: string };
const tabs = ['Home', 'Orders', 'Earnings', 'Account'] as const;
const states: Record<string, string> = { offered: 'Delivery offer', accepted: 'Go to pickup', pickup_arrived: 'At the store', out_for_delivery: 'Go to customer', delivery_arrived: 'At the customer', completed: 'Delivered', pending: 'Pending verification', approved: 'Approved', rejected: 'Rejected', suspended: 'Suspended' };
const deliveryIssues = ['Customer unavailable', 'Incorrect address', 'Customer unreachable', 'Customer refused delivery', 'Payment refused', 'Road inaccessible', 'Vehicle breakdown', 'Damaged order'];
const pickupIssues = ['Preparation delay', 'Missing package', 'Damaged package', 'Vehicle breakdown'];
const te: Record<string, string> = {
  Home: 'హోమ్', Orders: 'ఆర్డర్లు', Earnings: 'సంపాదన', Account: 'ఖాతా',
  'GramBasket Rider': 'గ్రామ్‌బాస్కెట్ రైడర్', 'Sign in': 'లాగిన్', 'Create rider account': 'రైడర్ ఖాతా సృష్టించండి',
  Email: 'ఈమెయిల్', Password: 'పాస్‌వర్డ్', 'Full name': 'పూర్తి పేరు', 'Phone number': 'ఫోన్ నంబర్',
  'Residential address': 'నివాస చిరునామా', 'Emergency phone': 'అత్యవసర ఫోన్', Village: 'గ్రామం', Vehicle: 'వాహనం',
  motorcycle: 'మోటార్ సైకిల్', scooter: 'స్కూటర్', bicycle: 'సైకిల్', 'Vehicle registration number': 'వాహన నమోదు సంఖ్య',
  'Go online': 'ఆన్‌లైన్‌కు వెళ్లండి', 'Go offline': 'ఆఫ్‌లైన్‌కు వెళ్లండి', Online: 'ఆన్‌లైన్', Offline: 'ఆఫ్‌లైన్',
  'Cash to deposit': 'జమ చేయాల్సిన నగదు', 'Today’s earnings': 'నేటి సంపాదన', 'Completed today': 'నేడు పూర్తైనవి',
  'Delivery offer': 'డెలివరీ ఆఫర్', 'Go to pickup': 'స్టోర్‌కు వెళ్లండి', 'At the store': 'స్టోర్ వద్ద',
  'Go to customer': 'కస్టమర్ వద్దకు వెళ్లండి', 'At the customer': 'కస్టమర్ వద్ద', Delivered: 'డెలివరీ పూర్తైంది',
  Accept: 'అంగీకరించండి', Decline: 'తిరస్కరించండి', Navigate: 'దారి చూడండి', Call: 'కాల్ చేయండి',
  'I’ve arrived': 'నేను చేరుకున్నాను', 'Pickup code': 'పికప్ కోడ్', 'Delivery code': 'డెలివరీ కోడ్',
  'Verify pickup': 'పికప్ నిర్ధారించండి', 'Complete delivery': 'డెలివరీ పూర్తి చేయండి', 'Cash collected': 'నగదు తీసుకున్నాను',
  'No cash due': 'నగదు చెల్లింపు లేదు', 'No active delivery': 'యాక్టివ్ డెలివరీ లేదు',
  'Pending verification': 'ధృవీకరణ పెండింగ్‌లో ఉంది', Approved: 'ఆమోదించబడింది', Rejected: 'తిరస్కరించబడింది', Suspended: 'నిలిపివేయబడింది',
  'Verification documents': 'ధృవీకరణ పత్రాలు', 'Enable background location': 'బ్యాక్‌గ్రౌండ్ లొకేషన్‌ను ప్రారంభించండి',
  'Sign out': 'లాగ్ అవుట్', Notifications: 'నోటిఫికేషన్లు', Retry: 'మళ్లీ ప్రయత్నించండి',
  'Report an issue': 'సమస్యను నివేదించండి', 'Send report': 'నివేదిక పంపండి',
  'Customer unavailable': 'కస్టమర్ అందుబాటులో లేరు', 'Incorrect address': 'చిరునామా తప్పు',
  'Customer unreachable': 'కస్టమర్‌ను సంప్రదించలేకపోయాం', 'Customer refused delivery': 'కస్టమర్ డెలివరీని తిరస్కరించారు',
  'Payment refused': 'చెల్లింపును తిరస్కరించారు', 'Road inaccessible': 'రహదారి అందుబాటులో లేదు',
  'Vehicle breakdown': 'వాహనం చెడిపోయింది', 'Damaged order': 'ఆర్డర్ దెబ్బతింది',
  'Preparation delay': 'ఆర్డర్ సిద్ధం కావడంలో ఆలస్యం', 'Missing package': 'ప్యాకేజీ లేదు', 'Damaged package': 'ప్యాకేజీ దెబ్బతింది',
  'Waiting for the store to mark the order ready.': 'స్టోర్ ఆర్డర్ సిద్ధమైందని నిర్ధారించే వరకు వేచి ఉండండి.',
  'Connection lost. Saved delivery details may be out of date.': 'ఇంటర్నెట్ కనెక్షన్ లేదు. సేవ్ చేసిన డెలివరీ వివరాలు పాతవి కావచ్చు.',
  Pickup: 'ఆర్డర్ తీసుకునే చోటు', Delivery: 'డెలివరీ', 'This week': 'ఈ వారం', 'This month': 'ఈ నెల',
  'Pending payouts': 'చెల్లించాల్సిన సంపాదన', 'Paid out': 'చెల్లించిన సంపాదన', Incentives: 'ప్రోత్సాహకాలు', Deductions: 'తగ్గింపులు',
  'No delivery history yet.': 'ఇంకా డెలివరీ చరిత్ర లేదు.', 'No notifications yet.': 'ఇంకా నోటిఫికేషన్లు లేవు.',
  'Update emergency contact': 'అత్యవసర ఫోన్ మార్చండి', 'Enable delivery notifications': 'డెలివరీ నోటిఫికేషన్లు ప్రారంభించండి',
  'From date (YYYY-MM-DD)': 'ప్రారంభ తేదీ (YYYY-MM-DD)', 'To date (YYYY-MM-DD)': 'చివరి తేదీ (YYYY-MM-DD)',
  'Filter dates': 'తేదీలను ఎంచుకోండి', Previous: 'మునుపటి పేజీ', Next: 'తర్వాతి పేజీ',
};
const money = (value = 0) => `₹${(value / 100).toFixed(2)}`;
const message = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';

function Button({ children, onPress, secondary = false, disabled = false }: { children: ReactNode; onPress: () => void; secondary?: boolean; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} style={({ pressed }) => [styles.button, secondary && styles.secondary, (pressed || disabled) && styles.dim]} onPress={onPress} disabled={disabled}>
    <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{children}</Text>
  </Pressable>;
}

function Field({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} style={styles.input} placeholderTextColor="#627164" {...props} /></View>;
}

export default function App() {
  const [lang, setLang] = useState<'en' | 'te'>('en');
  const t = (label: string) => lang === 'te' ? te[label] || label : label;
  const [tab, setTab] = useState<(typeof tabs)[number]>('Home');
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [registering, setRegistering] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', name: '', phone: '', residence: '', emergencyPhone: '', villageId: '', vehicle: '', vehicleNumber: '' });
  const [options, setOptions] = useState<PlaceOptions>();
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [finance, setFinance] = useState<Finance>();
  const [history, setHistory] = useState<History>();
  const [page, setPage] = useState(1);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [notifications, setNotifications] = useState<RiderNotification[]>([]);
  const [code, setCode] = useState('');
  const [report, setReport] = useState('');
  const [showReport, setShowReport] = useState(false);
  const [emergencyContact, setEmergencyContact] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const lock = useRef(false);
  const refreshInFlight = useRef(false);
  const pendingOperation = useRef<{ signature: string; key: string } | null>(null);
  const refreshDashboard = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const next = await request<Dashboard>('/me');
      setDashboard(next);
      setOffline(false);
      if (next.assignment && next.assignment.state !== 'offered') {
        await SecureStore.setItemAsync(cacheKey, JSON.stringify({ data: next, cachedAt: Date.now() })).catch(() => {});
      }
      else await SecureStore.deleteItemAsync(cacheKey).catch(() => {});
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        await SecureStore.deleteItemAsync(cacheKey).catch(() => {});
        setDashboard(undefined);
        setAuthenticated(false);
      } else {
        setOffline(true);
        const cached = await SecureStore.getItemAsync(cacheKey).catch(() => null);
        if (cached) {
          try {
            const value: { data?: Dashboard; cachedAt: number } = JSON.parse(cached);
            if (value.data && Date.now() - value.cachedAt <= 8 * 60 * 60 * 1000) setDashboard(current => current || value.data);
            else await SecureStore.deleteItemAsync(cacheKey);
          } catch { await SecureStore.deleteItemAsync(cacheKey).catch(() => {}); }
        }
      }
    } finally { refreshInFlight.current = false; }
  }, []);

  useEffect(() => { loadSession().then(value => setAuthenticated(Boolean(value))).catch(() => setAuthenticated(false)); }, []);
  useEffect(() => {
    if (!authenticated) return;
    const socket = io(origin, { auth: callback => { void loadSession().then(session => callback({ token: session?.token })); } });
    socket.on('connect', refreshDashboard);
    socket.on('delivery:updated', refreshDashboard);
    const resume = AppState.addEventListener('change', state => { if (state === 'active') void refreshDashboard(); });
    const notification = Notifications.addNotificationReceivedListener(() => { void refreshDashboard(); });
    const initialRefresh = setTimeout(refreshDashboard, 0);
    void request<Finance>('/finance').then(setFinance).catch(() => {});
    const timer = setInterval(() => { if (AppState.currentState === 'active') void refreshDashboard(); }, 15000);
    return () => { socket.disconnect(); resume.remove(); notification.remove(); clearTimeout(initialRefresh); clearInterval(timer); };
  }, [authenticated, refreshDashboard]);

  const active = !!dashboard?.assignment && dashboard.assignment.state !== 'offered';
  const trackingReady = Boolean(dashboard && !offline);
  const trackingEnabled = active || Boolean(dashboard?.profile.online);
  const locationInterval = active ? dashboard?.profile.activeLocationSeconds : dashboard?.profile.idleLocationSeconds;
  useEffect(() => {
    if (!trackingReady) return;
    const update = trackingEnabled ? startTracking(active, locationInterval) : stopTracking();
    update.catch(err => setNotice(message(err)));
  }, [trackingReady, trackingEnabled, active, locationInterval]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try { await action(); }
    catch (err) {
      if (err instanceof TypeError || (err instanceof Error && err.name === 'AbortError')) setOffline(authenticated === true);
      setNotice(message(err));
    } finally { lock.current = false; setBusy(false); }
  }

  function update(name: keyof typeof form, value: string) { setForm(current => ({ ...current, [name]: value })); }
  async function loadHistory(requestedPage: number) {
    const params = new URLSearchParams({ page: String(requestedPage) });
    for (const [field, value] of Object.entries(dates)) {
      if (!value) continue;
      const stamp = new Date(`${value}T00:00:00+05:30`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(stamp.getTime())) throw new Error('Enter the dates as YYYY-MM-DD.');
      const boundary = field === 'to' ? new Date(stamp.getTime() + 86400_000) : stamp;
      params.set(field, boundary.toISOString());
    }
    setHistory(await request<History>(`/history?${params}`));
    setPage(requestedPage);
  }

  function changeTab(next: typeof tab, requestedPage = 1) {
    setTab(next);
    if (next === 'Earnings' || next === 'Home') void run(async () => setFinance(await request<Finance>('/finance')));
    if (next === 'Orders') void run(() => loadHistory(requestedPage));
    if (next === 'Account') void run(async () => setNotifications((await request<{ notifications: RiderNotification[] }>('/notifications')).notifications));
  }

  async function action(name: string, payload: { code?: string; detail?: string } = {}) {
    const assignment = dashboard?.assignment;
    if (!assignment) return;
    await run(async () => {
      const signature = JSON.stringify([assignment.id, name, payload]);
      if (pendingOperation.current?.signature !== signature) {
        pendingOperation.current = {
          signature,
          key: name === 'report' || payload.code ? `rider-${Date.now()}-${Math.random().toString(36).slice(2)}` : `${assignment.id}:${name}`,
        };
      }
      try {
        await request(`/assignments/${assignment.id}/${name}`, 'POST', { ...payload, requestKey: pendingOperation.current.key });
      } catch (err) {
        if (err instanceof RequestError && err.status < 500) pendingOperation.current = null;
        throw err;
      }
      pendingOperation.current = null;
      setCode('');
      setReport('');
      setShowReport(false);
      await refreshDashboard();
      if (name === 'complete' || name === 'collect-cash') setFinance(await request<Finance>('/finance'));
      if (name === 'report') setNotice('Issue sent to delivery operations.');
    });
  }

  function showPlace(place: Place, title: string) {
    return <View style={styles.inset}>
      <Text style={styles.label}>{title}</Text>
      {place.name && <Text style={styles.body}>{place.name}</Text>}
      {place.line1 && <Text style={styles.body}>{place.line1}</Text>}
      {place.landmark && <Text style={styles.muted}>{place.landmark}</Text>}
      {place.instructions && <Text style={styles.muted}>{place.instructions}</Text>}
      {place.packages !== undefined && <Text style={styles.muted}>{place.packages} order lines</Text>}
      <View style={styles.row}>
        {place.location?.coordinates && <Button secondary onPress={() => void run(async () => {
          const [lng, lat] = place.location!.coordinates;
          await Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`);
        })}>{t('Navigate')}</Button>}
        {place.phone && <Button secondary onPress={() => void run(async () => Linking.openURL(`tel:${place.phone}`))}>{t('Call')}</Button>}
      </View>
    </View>;
  }

  if (authenticated === null) return <View style={styles.center}><ActivityIndicator color={colors.green} /></View>;
  if (!authenticated) return <ScrollView style={styles.loginBackground} contentContainerStyle={styles.login} keyboardShouldPersistTaps="handled">
    <StatusBar barStyle="light-content" />
    <View style={styles.loginPanel}>
    <View style={styles.heading}><Text style={styles.eyebrow}>{t('GramBasket Rider')}</Text><Button secondary onPress={() => setLang(lang === 'en' ? 'te' : 'en')}>{lang === 'en' ? 'తెలుగు' : 'English'}</Button></View>
    <Text style={styles.title}>{t(registering ? 'Create rider account' : 'Sign in')}</Text>
    {notice ? <Text accessibilityRole="alert" style={styles.alert}>{notice}</Text> : null}
    <Field label={t('Email')} value={form.email} onChangeText={value => update('email', value)} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
    <Field label={t('Password')} value={form.password} onChangeText={value => update('password', value)} secureTextEntry autoCapitalize="none" autoComplete={registering ? 'new-password' : 'current-password'} />
    {registering && <>
      <Field label={t('Full name')} value={form.name} onChangeText={value => update('name', value)} />
      <Field label={t('Phone number')} value={form.phone} keyboardType="phone-pad" onChangeText={value => update('phone', value)} />
      <Field label={t('Residential address')} value={form.residence} onChangeText={value => update('residence', value)} />
      <Field label={t('Emergency phone')} value={form.emergencyPhone} keyboardType="phone-pad" onChangeText={value => update('emergencyPhone', value)} />
      <Text style={styles.label}>{t('Village')}</Text>
      <View style={styles.row}>{options?.villages.map(village => <Button key={village._id} secondary={village._id !== form.villageId} onPress={() => update('villageId', village._id)}>{village.name}</Button>)}</View>
      <Text style={styles.label}>{t('Vehicle')}</Text>
      <View style={styles.row}>{options?.vehicles.map(vehicle => <Button key={vehicle} secondary={vehicle !== form.vehicle} onPress={() => update('vehicle', vehicle)}>{t(vehicle)}</Button>)}</View>
      {form.vehicle && form.vehicle !== 'bicycle' && <Field label={t('Vehicle registration number')} value={form.vehicleNumber} onChangeText={value => update('vehicleNumber', value)} />}
      {!options && <Button secondary disabled={busy} onPress={() => void run(async () => setOptions(await request('/auth/villages', 'GET', undefined, false)))}>{t('Retry')}</Button>}
    </>}
    <Button disabled={busy} onPress={() => void run(async () => {
      const { email, password } = form;
      const tokens = await request<Parameters<typeof saveSession>[0]>(registering ? '/auth/register' : '/auth/login', 'POST', registering ? form : { email, password }, false);
      await saveSession(tokens);
      setAuthenticated(true);
      setTab(registering ? 'Account' : 'Home');
      update('password', '');
      void request<Finance>('/finance').then(setFinance).catch(() => {});
    })}>{t(registering ? 'Create rider account' : 'Sign in')}</Button>
    <Button secondary disabled={busy} onPress={() => {
      setRegistering(!registering);
      setNotice('');
      if (!registering && !options) void run(async () => setOptions(await request('/auth/villages', 'GET', undefined, false)));
    }}>{t(registering ? 'Sign in' : 'Create rider account')}</Button>
    </View>
  </ScrollView>;

  const assignment = dashboard?.assignment;
  const appOnline = dashboard?.profile.online;
  const approved = dashboard?.profile.approval === 'approved';
  return <View style={styles.root}>
    <StatusBar barStyle="dark-content" />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.heading}><View><Text style={styles.eyebrow}>{t('GramBasket Rider')}</Text><Text accessibilityRole="header" style={styles.title}>{t(tab)}</Text></View><Button secondary onPress={() => setLang(lang === 'en' ? 'te' : 'en')}>{lang === 'en' ? 'తెలుగు' : 'English'}</Button></View>
      {offline && <View style={styles.inset}><Text style={styles.body}>{t('Connection lost. Saved delivery details may be out of date.')}</Text><Button secondary onPress={() => void refreshDashboard()}>{t('Retry')}</Button></View>}
      {notice ? <Text accessibilityRole="alert" style={styles.alert}>{notice}</Text> : null}
      {busy && <ActivityIndicator color={colors.green} />}
      {!dashboard && !offline && <ActivityIndicator color={colors.green} />}
      {tab === 'Home' && dashboard && <>
        <View style={styles.availabilityCard}>
          <View style={styles.availabilityHeader}>
            <Text style={styles.availabilityName}>{dashboard.profile.name}</Text>
            <Text style={[styles.availabilityPill, appOnline && styles.availabilityPillOnline]}>{t(appOnline ? 'Online' : 'Offline')}</Text>
          </View>
          <Text style={styles.availabilityMeta}>{t(states[dashboard.profile.approval] || dashboard.profile.approval)}</Text>
          {approved && <Button secondary disabled={busy || offline} onPress={() => void run(async () => {
            if (!appOnline) await requireBackgroundLocation();
            await request('/availability', 'PUT', appOnline ? { online: false } : { online: true, location: await currentLocation() });
            if (appOnline && !active) await stopTracking();
            await refreshDashboard();
          })}>{t(appOnline ? 'Go offline' : 'Go online')}</Button>}
        </View>
        <View style={styles.summary}>
          <View style={styles.stat}><Text style={styles.muted}>{t('Today’s earnings')}</Text><Text style={styles.cardTitle}>{finance ? money(finance.todayPaise) : '—'}</Text></View>
          <View style={styles.stat}><Text style={styles.muted}>{t('Completed today')}</Text><Text style={styles.cardTitle}>{finance?.completedToday ?? '—'}</Text></View>
          <View style={styles.stat}><Text style={styles.muted}>{t('Cash to deposit')}</Text><Text style={styles.cardTitle}>{finance ? money(finance.outstandingCashPaise) : '—'}</Text></View>
        </View>
        {assignment ? <View style={[styles.card, styles.assignmentCard]}>
          <Text style={styles.eyebrow}>{assignment.orderNumber} · {assignment.storeName}</Text>
          <Text style={styles.cardTitle}>{t(states[assignment.state] || assignment.state)}</Text>
          <Text style={styles.muted}>{(assignment.pickupMetres / 1000).toFixed(1)} km pickup · {(assignment.deliveryMetres / 1000).toFixed(1)} km delivery · {assignment.estimatedMinutes} min</Text>
          <Text style={styles.body}>{t('Earnings')} {money(assignment.earningsPaise)} · {assignment.cashDuePaise ? `COD ${money(assignment.cashDuePaise)}` : t('No cash due')}</Text>
          {assignment.state === 'offered' ? <>
            <Text style={styles.muted}>Accept by {new Date(assignment.expiresAt).toLocaleTimeString(lang === 'te' ? 'te-IN' : 'en-IN')}</Text>
            <View style={styles.row}><Button disabled={busy || offline} onPress={() => void action('accept')}>{t('Accept')}</Button><Button secondary disabled={busy || offline} onPress={() => void action('reject')}>{t('Decline')}</Button></View>
          </> : <>
            {assignment.dropoff ? showPlace(assignment.dropoff, t('Delivery')) : assignment.pickup && showPlace(assignment.pickup, t('Pickup'))}
            {['accepted', 'out_for_delivery'].includes(assignment.state) && <Button disabled={busy || offline} onPress={() => void action(assignment.state === 'accepted' ? 'pickup-arrival' : 'delivery-arrival')}>{t('I’ve arrived')}</Button>}
            {assignment.state === 'pickup_arrived' && !['ready_for_pickup', 'rider_assigned'].includes(assignment.orderStatus || '') && <Text style={styles.muted}>{t('Waiting for the store to mark the order ready.')}</Text>}
            {assignment.state === 'delivery_arrived' && assignment.cashDuePaise > 0 && !assignment.cashCollectedAt &&
              <Button disabled={busy || offline} onPress={() => void action('collect-cash')}>{t('Cash collected')} · {money(assignment.cashDuePaise)}</Button>}
            {((assignment.state === 'pickup_arrived' && ['ready_for_pickup', 'rider_assigned'].includes(assignment.orderStatus || '')) ||
              (assignment.state === 'delivery_arrived' && (!assignment.cashDuePaise || assignment.cashCollectedAt))) && <>
              <Field label={t(assignment.state === 'pickup_arrived' ? 'Pickup code' : 'Delivery code')} value={code} keyboardType="number-pad" maxLength={6} onChangeText={setCode} />
              <Button disabled={busy || offline || !/^\d{6}$/.test(code)} onPress={() => void action(assignment.state === 'pickup_arrived' ? 'pickup' : 'complete', { code })}>{t(assignment.state === 'pickup_arrived' ? 'Verify pickup' : 'Complete delivery')}</Button>
            </>}
            <Button secondary disabled={busy || offline} onPress={() => setShowReport(value => !value)}>{t('Report an issue')}</Button>
            {showReport && <>
              <View style={styles.row}>{(assignment.dropoff ? deliveryIssues : pickupIssues).map(issue =>
                <Button key={issue} secondary={report !== issue} onPress={() => setReport(issue)}>{t(issue)}</Button>)}</View>
              <Button disabled={busy || offline || !report} onPress={() => void action('report', { detail: report })}>{t('Send report')}</Button>
            </>}
          </>}
        </View> : <View style={styles.card}><Text style={styles.muted}>{t('No active delivery')}</Text></View>}
      </>}
      {tab === 'Orders' && <>
        <View style={styles.card}>
          <Field label={t('From date (YYYY-MM-DD)')} value={dates.from} onChangeText={from => setDates(value => ({ ...value, from }))} maxLength={10} />
          <Field label={t('To date (YYYY-MM-DD)')} value={dates.to} onChangeText={to => setDates(value => ({ ...value, to }))} maxLength={10} />
          <Button secondary disabled={busy || offline} onPress={() => void run(() => loadHistory(1))}>{t('Filter dates')}</Button>
        </View>
        {history?.deliveries.map(row => <View key={row._id} style={styles.card}><Text style={styles.cardTitle}>{row.orderNumber}</Text><Text style={styles.body}>{row.storeName} · {t(states[row.state] || row.state)}</Text><Text style={styles.muted}>{new Date(row.createdAt).toLocaleDateString()}{row.state === 'completed' ? ` · ${money(row.earningsPaise)}` : ''}</Text></View>)}
        {history?.deliveries.length === 0 && <Text style={styles.muted}>{t('No delivery history yet.')}</Text>}
        <View style={styles.row}>{page > 1 && <Button secondary onPress={() => changeTab('Orders', page - 1)}>{t('Previous')}</Button>}{history?.hasMore && <Button secondary onPress={() => changeTab('Orders', page + 1)}>{t('Next')}</Button>}</View>
      </>}
      {tab === 'Earnings' && finance && <View style={styles.card}>
        {Object.entries({
          'Today’s earnings': finance.todayPaise, 'This week': finance.weekPaise, 'This month': finance.monthPaise,
          'Pending payouts': finance.pendingPayoutPaise, 'Paid out': finance.paidOutPaise, 'Cash to deposit': finance.outstandingCashPaise,
          'Cash collected': finance.collectedPaise, Incentives: finance.incentivePaise, Deductions: finance.deductionPaise,
        }).map(([label, value]) => <View key={label} style={styles.between}><Text style={styles.body}>{t(label)}</Text><Text style={styles.label}>{money(value)}</Text></View>)}
        {finance.records.map(record => <View key={record._id} style={styles.between}><Text style={styles.muted}>{record.kind} · {new Date(record.createdAt).toLocaleDateString()}</Text><Text style={styles.body}>{money(record.amountPaise)}</Text></View>)}
      </View>}
      {tab === 'Account' && <>
        {dashboard && <View style={styles.card}>
          <Text style={styles.cardTitle}>{dashboard.profile.name}</Text><Text style={styles.muted}>{t(states[dashboard.profile.approval] || dashboard.profile.approval)}</Text>
          {['pending', 'rejected'].includes(dashboard.profile.approval) && <>
            <Text style={styles.label}>{t('Verification documents')}</Text>
            {['photo', 'identity', 'bank', ...(dashboard.profile.vehicle === 'bicycle' ? [] : ['licence'])].map(kind =>
              <Button key={kind} secondary disabled={busy || offline} onPress={() => void run(async () => {
                const result = await DocumentPicker.getDocumentAsync({ type: kind === 'photo' ? ['image/jpeg', 'image/png'] : ['image/jpeg', 'image/png', 'application/pdf'], copyToCacheDirectory: true });
                if (result.canceled) return;
                const picked = result.assets[0];
                const file = new File(picked.uri);
                try {
                  if (file.size > 670000) throw new Error('Choose a file smaller than 670 KB.');
                  await request(`/documents/${kind}`, 'PUT', { mime: picked.mimeType || file.type, base64: await file.base64() });
                } finally { try { file.delete(); } catch { /* cache file may already be gone */ } }
                await refreshDashboard();
              })}>{dashboard.documents.includes(kind) ? `Replace ${kind}` : `Upload ${kind}`}</Button>)}
          </>}
          <Button secondary disabled={busy} onPress={() => void run(async () => {
            await currentLocation();
            if (!(await requestBackgroundLocation()).granted) throw new Error('Background location permission is required for dispatch.');
            setNotice('Location permission enabled.');
          })}>{t('Enable background location')}</Button>
          <Field label={t('Emergency phone')} value={emergencyContact} keyboardType="phone-pad" onChangeText={setEmergencyContact} />
          <Button secondary disabled={busy || offline || !/^\+?[0-9]{10,15}$/.test(emergencyContact)} onPress={() => void run(async () => {
            await request('/me', 'PATCH', { emergencyPhone: emergencyContact });
            setEmergencyContact('');
            setNotice('Emergency contact updated.');
          })}>{t('Update emergency contact')}</Button>
          {process.env.EXPO_PUBLIC_EAS_PROJECT_ID && <Button secondary disabled={busy} onPress={() => void run(async () => {
            await Notifications.setNotificationChannelAsync('deliveries', { name: 'Deliveries', importance: AndroidImportance.HIGH });
            if (!(await Notifications.requestPermissionsAsync()).granted) throw new Error('Notification permission was denied.');
            const { data } = await Notifications.getExpoPushTokenAsync({ projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID });
            await request('/devices', 'POST', { token: data, platform: 'expo' });
            setNotice('Delivery notifications enabled.');
          })}>{t('Enable delivery notifications')}</Button>}
        </View>}
        <View style={styles.card}><Text style={styles.cardTitle}>{t('Notifications')}</Text>
          {notifications.length === 0 && <Text style={styles.muted}>{t('No notifications yet.')}</Text>}
          {notifications.map(note => <Pressable key={note._id} disabled={Boolean(note.readAt)} onPress={() => void run(async () => {
            await request(`/notifications/${note._id}`, 'PATCH');
            setNotifications(current => current.map(row => row._id === note._id ? { ...row, readAt: new Date().toISOString() } : row));
          })}><Text style={note.readAt ? styles.muted : styles.label}>{note.title} · {note.body}</Text></Pressable>)}
        </View>
        <Button secondary disabled={busy} onPress={() => void run(async () => {
          await request('/auth/logout', 'POST').catch(err => {
            if (!(err instanceof RequestError && err.status === 401)) throw err;
          });
          await stopTracking().catch(() => {});
          await SecureStore.deleteItemAsync(cacheKey);
          await saveSession(null);
          setDashboard(undefined); setFinance(undefined); setHistory(undefined); setNotifications([]); setAuthenticated(false);
        })}>{t('Sign out')}</Button>
      </>}
    </ScrollView>
    <View style={styles.tabs}>{tabs.map(item => <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: tab === item }} style={[styles.tab, item === tab && styles.selectedTab]} onPress={() => changeTab(item)}><Text style={[styles.tabLabel, item === tab && styles.label]}>{t(item)}</Text></Pressable>)}</View>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: 16, paddingTop: 54, gap: 14, paddingBottom: 28 },
  loginBackground: { flex: 1, backgroundColor: colors.greenDark },
  login: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 54 },
  loginPanel: { width: '100%', maxWidth: 460, backgroundColor: colors.surface, padding: 22, borderRadius: 22, gap: 13 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  eyebrow: { color: colors.green, fontWeight: '800', fontSize: 14, flexShrink: 1 },
  title: { color: colors.text, fontWeight: '800', fontSize: 30 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  assignmentCard: { borderColor: '#bfd3bc' },
  inset: { backgroundColor: colors.greenSoft, padding: 12, borderRadius: 12, gap: 6 },
  cardTitle: { color: colors.text, fontWeight: '800', fontSize: 22, fontVariant: ['tabular-nums'] },
  availabilityCard: { backgroundColor: colors.greenDark, borderRadius: 17, padding: 16, gap: 11 },
  availabilityHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  availabilityName: { color: colors.surface, fontWeight: '800', fontSize: 22, flexShrink: 1 },
  availabilityMeta: { color: colors.lime, fontSize: 14 },
  availabilityPill: { backgroundColor: colors.surfaceAlt, color: colors.muted, borderRadius: 20, paddingHorizontal: 11, paddingVertical: 5, fontWeight: '700' },
  availabilityPillOnline: { backgroundColor: colors.lime, color: colors.greenDark },
  summary: { flexDirection: 'row', flexWrap: 'wrap', borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: 14, gap: 12 },
  stat: { minWidth: 82, flex: 1, gap: 4 },
  field: { gap: 6 },
  label: { color: colors.greenDark, fontSize: 14, fontWeight: '800' },
  body: { color: colors.text, fontSize: 16 },
  muted: { color: colors.muted, fontSize: 14 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 10, paddingHorizontal: 12, color: colors.text, fontSize: 16 },
  alert: { backgroundColor: '#ffefe1', color: '#913d14', padding: 12, borderRadius: 10 },
  button: { minHeight: 48, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.green, justifyContent: 'center', alignItems: 'center' },
  secondary: { backgroundColor: colors.greenSoft },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 15, textAlign: 'center' },
  secondaryText: { color: colors.greenDark },
  dim: { opacity: 0.55 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  tabs: { flexDirection: 'row', backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.border, padding: 6, paddingBottom: 15, gap: 4 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, borderRadius: 10 },
  selectedTab: { backgroundColor: colors.greenSoft },
  tabLabel: { color: colors.muted, fontWeight: '600', fontSize: 13, textAlign: 'center' },
});

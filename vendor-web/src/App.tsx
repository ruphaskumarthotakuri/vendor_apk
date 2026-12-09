import React, { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react';
import { api, User, clearToken, connectVendorSocket, setToken } from './api';

// ─── Auth Context ───────────────────────────────────────────────────────────
interface AuthCtx { user: User | null; loading: boolean; login: (token: string, user: User) => void; logout: () => void; }
const AuthContext = createContext<AuthCtx>({ user: null, loading: true, login: () => {}, logout: () => {} });
export const useAuth = () => useContext(AuthContext);

function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.me().then(d => setUser(d.user)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const login = useCallback((token: string, u: User) => { setToken(token); setUser(u); }, []);
  const logout = useCallback(() => { clearToken(); setUser(null); }, []);

  return <AuthContext.Provider value={{ user, loading, login, logout }}>{children}</AuthContext.Provider>;
}

// ─── Toast ───────────────────────────────────────────────────────────────────
interface Toast { id: number; msg: string; type: 'success' | 'error' | 'info'; }
interface ToastCtx { showToast: (msg: string, type?: 'success' | 'error' | 'info') => void; }
const ToastContext = createContext<ToastCtx>({ showToast: () => {} });
export const useToast = () => useContext(ToastContext);

function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now();
    setToasts(t => [...t, { id, msg, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3500);
  }, []);
  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="toast-wrap">
        {toasts.map(t => <div key={t.id} className={`toast ${t.type}`}>{t.msg}</div>)}
      </div>
    </ToastContext.Provider>
  );
}

// ─── Lazy page imports ────────────────────────────────────────────────────────
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';
import OrdersPage from './pages/OrdersPage';
import InventoryPage from './pages/InventoryPage';
import ProductsPage from './pages/ProductsPage';
import AddProductPage from './pages/AddProductPage';
import EarningsPage from './pages/EarningsPage';
import StoreSettingsPage from './pages/StoreSettingsPage';
import NotificationsPage from './pages/NotificationsPage';
import ProfilePage from './pages/ProfilePage';
import ResetPasswordPage from './pages/ResetPasswordPage';

// ─── Sidebar ─────────────────────────────────────────────────────────────────
import {
  LayoutDashboard, ShoppingBag, Package, Plus, Archive,
  TrendingUp, Store, Bell, User as UserIcon, LogOut,
  Menu, X
} from 'lucide-react';

type Page = 'dashboard' | 'orders' | 'inventory' | 'products' | 'add-product' | 'earnings' | 'store' | 'notifications' | 'profile';

interface NavItem { id: Page; label: string; labelTe: string; icon: ReactNode; }
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Operations', items: [
    { id: 'dashboard', label: 'Dashboard', labelTe: 'డాష్‌బోర్డ్', icon: <LayoutDashboard size={16} /> },
    { id: 'orders', label: 'Orders', labelTe: 'ఆర్డర్లు', icon: <ShoppingBag size={16} /> },
  ]},
  { group: 'Catalog', items: [
    { id: 'products', label: 'Products', labelTe: 'ఉత్పత్తులు', icon: <Package size={16} /> },
    { id: 'add-product', label: 'Add Product', labelTe: 'ఉత్పత్తి జోడించు', icon: <Plus size={16} /> },
    { id: 'inventory', label: 'Inventory', labelTe: 'స్టాక్', icon: <Archive size={16} /> },
  ]},
  { group: 'Business', items: [
    { id: 'earnings', label: 'Earnings', labelTe: 'సంపాదన', icon: <TrendingUp size={16} /> },
    { id: 'store', label: 'Store Settings', labelTe: 'స్టోర్ సెట్టింగ్లు', icon: <Store size={16} /> },
  ]},
  { group: 'Account', items: [
    { id: 'notifications', label: 'Notifications', labelTe: 'నోటిఫికేషన్లు', icon: <Bell size={16} /> },
    { id: 'profile', label: 'My Profile', labelTe: 'ప్రొఫైల్', icon: <UserIcon size={16} /> },
  ]},
];

function Sidebar({ page, setPage, sidebarOpen, setSidebarOpen }: { page: Page; setPage: (p: Page) => void; sidebarOpen: boolean; setSidebarOpen: (v: boolean) => void; }) {
  const { logout, user } = useAuth();
  return (
    <aside id="vendor-navigation" aria-label="Vendor navigation" className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
      <div className="brand">
        <div className="brand-badge" aria-hidden="true"><Store size={22} /></div>
        <div><div className="brand-name">GramBasket</div><div className="brand-sub">Vendor Portal</div></div>
      </div>
      {NAV.map(g => (
        <div key={g.group} className="nav-group">
          <div className="nav-group-label">{g.group}</div>
          {g.items.map(item => (
            <button key={item.id} aria-current={page === item.id ? 'page' : undefined} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setSidebarOpen(false); }}>
              {item.icon} <span>{item.label}</span>
            </button>
          ))}
        </div>
      ))}
      <div className="sidebar-account">
        <div className="text-sm">{user?.name || user?.email || user?.phone}</div>
        <button className="btn btn-secondary btn-sm w-full" onClick={logout}><LogOut size={14} /> Logout</button>
      </div>
    </aside>
  );
}

// ─── Shell ────────────────────────────────────────────────────────────────────
function Shell() {
  const [page, setPage] = useState<Page>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const [revision, setRevision] = useState(0);
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const soundEnabled = useRef(false);
  const latestPending = useRef<string>();
  const announced = useRef(new Set<string>());
  const { showToast } = useToast();
  const announce = useCallback((orderId: string) => {
    if (announced.current.has(orderId)) return;
    if (announced.current.size >= 100) {
      const oldest = announced.current.values().next().value;
      if (oldest) announced.current.delete(oldest);
    }
    announced.current.add(orderId);
    showToast('New order received', 'info');
    const context = audio.current;
    if (!soundEnabled.current || context?.state !== 'running') return;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = 680;
    volume.gain.value = 0.07;
    tone.connect(volume).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.25);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); };
  }, [showToast]);
  const refreshOrders = useCallback(() => {
    setRevision(value => value + 1);
    void api.orders('placed', 1, { limit: 1 }).then(result => {
      setPending(result.total);
      const order = result.items[0];
      const cursor = order ? `${order.createdAt}/${order._id}` : '';
      if (latestPending.current !== undefined && cursor > latestPending.current && order) announce(order._id);
      if (latestPending.current === undefined || cursor > latestPending.current) latestPending.current = cursor;
    }).catch(() => {});
  }, [announce]);
  useEffect(() => {
    const socket = connectVendorSocket();
    socket.on('connect', refreshOrders);
    socket.on('order:updated', refreshOrders);
    socket.on('order:created', ({ orderId }: { orderId: string }) => { announce(orderId); refreshOrders(); });
    refreshOrders();
    const timer = window.setInterval(refreshOrders, 30000);
    return () => { window.clearInterval(timer); socket.disconnect(); };
  }, [refreshOrders, announce]);
  useEffect(() => () => { void audio.current?.close(); audio.current = null; }, []);

  async function toggleSound() {
    if (soundEnabled.current) { soundEnabled.current = false; setSound(false); return; }
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      soundEnabled.current = true;
      setSound(true);
    } catch { showToast('Sound alerts are unavailable in this browser.', 'error'); }
  }
  useEffect(() => {
    if (!sidebarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [sidebarOpen]);

  const pageLabels: Record<Page, string> = { dashboard: 'Dashboard', orders: 'Orders', inventory: 'Inventory', products: 'Products', 'add-product': 'Add Product', earnings: 'Earnings', store: 'Store Settings', notifications: 'Notifications', profile: 'My Profile' };

  const PageComponent: Record<Exclude<Page, 'orders'>, React.ComponentType<Record<string, never>>> = {
    dashboard: DashboardPage, inventory: InventoryPage,
    products: ProductsPage, 'add-product': AddProductPage,
    earnings: EarningsPage, store: StoreSettingsPage,
    notifications: NotificationsPage, profile: ProfilePage,
  };
  const Comp = page === 'orders' ? null : PageComponent[page];

  return (
    <div className="shell">
      {sidebarOpen && <button type="button" className="nav-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <Sidebar page={page} setPage={setPage} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />
      <div className="main">
        <header className="topbar">
          <div className="topbar-section">
            <button className="mobile-menu-btn" aria-label="Toggle navigation" aria-controls="vendor-navigation" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(o => !o)}>{sidebarOpen ? <X size={18} /> : <Menu size={18} />}</button>
            <strong>{pageLabels[page]}</strong>
          </div>
          <div className="topbar-section">
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={sound} onClick={toggleSound}><Bell size={14} /> Sound {sound ? 'on' : 'off'}</button>
            {pending > 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage('orders')}>{pending} new orders</button>}
          </div>
        </header>
        <main className="page">{Comp ? <Comp /> : <OrdersPage revision={revision} refreshOrders={refreshOrders} />}</main>
      </div>
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────
function AppInner() {
  const { user, loading } = useAuth();
  const [showRegister, setShowRegister] = useState(false);
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('reset'));
  if (resetToken) return <ResetPasswordPage token={resetToken} onDone={() => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setResetToken(null);
  }} />;

  if (loading) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div className="spinner" /></div>;
  if (!user) {
    if (showRegister) return <RegisterPage onBack={() => setShowRegister(false)} />;
    return <LoginPage onRegister={() => setShowRegister(true)} />;
  }
  return <Shell />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <AppInner />
      </ToastProvider>
    </AuthProvider>
  );
}

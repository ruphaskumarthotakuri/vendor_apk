import { useEffect, useState } from 'react';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Compass,
  FileSpreadsheet,
  FolderTree,
  Headphones,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  Menu,
  Package,
  Settings,
  ShoppingBasket,
  Shield,
  Store as StoreIcon,
  Tag,
  Truck,
  Users,
} from 'lucide-react';
import { api, connectAdminSocket, getToken, setToken } from './api';
import { GrowthOpsPages } from './pages/GrowthOpsPages';
import { LoginPage } from './pages/LoginPage';
import { CatalogAndStockPage, VillagesVendorsStoresPage } from './pages/NetworkCatalogPages';
import { OrdersWorkspace } from './pages/OrdersWorkspace';
import { VendorManagementPage } from './pages/VendorManagementPage';
import { DeliveryOperations } from './pages/DeliveryOperations';
import { AdminAuditPage } from './pages/AdminReports';

type NavKey =
  | 'dashboard'
  | 'orders'
  | 'villages'
  | 'vendors'
  | 'stores'
  | 'service-areas'
  | 'vendor-approvals'
  | 'product-approvals'
  | 'settlements'
  | 'categories'
  | 'products'
  | 'csv-import'
  | 'stock'
  | 'riders'
  | 'delivery'
  | 'coupons'
  | 'promotions'
  | 'customers'
  | 'support'
  | 'reports'
  | 'audit'
  | 'settings';

const NAV_GROUPS: { label: string; items: { key: NavKey; title: string; icon: any }[] }[] = [
  {
    label: 'Fulfillment',
    items: [
      { key: 'dashboard', title: 'Dashboard & Queue', icon: LayoutDashboard },
      { key: 'orders', title: 'Orders', icon: ClipboardList },
      { key: 'riders', title: 'Riders', icon: Truck },
      { key: 'delivery', title: 'Delivery Operations', icon: Compass },
    ],
  },
  {
    label: 'Network',
    items: [
      { key: 'villages', title: 'Villages', icon: MapPin },
      { key: 'vendors', title: 'Vendors', icon: Users },
      { key: 'stores', title: 'Stores', icon: StoreIcon },
      { key: 'service-areas', title: 'Service Areas', icon: Compass },
      { key: 'vendor-approvals', title: 'Vendor Approvals', icon: Shield },
      { key: 'product-approvals', title: 'Product Approvals', icon: Package },
      { key: 'settlements', title: 'Settlements', icon: BarChart3 },
    ],
  },
  {
    label: 'Catalog & Stock',
    items: [
      { key: 'categories', title: 'Categories', icon: FolderTree },
      { key: 'products', title: 'Products', icon: Package },
      { key: 'csv-import', title: 'CSV Import', icon: FileSpreadsheet },
      { key: 'stock', title: 'Stock', icon: Boxes },
    ],
  },
  {
    label: 'Growth & Ops',
    items: [
      { key: 'coupons', title: 'Coupons', icon: Tag },
      { key: 'promotions', title: 'Promotions', icon: Megaphone },
      { key: 'customers', title: 'Customers', icon: Users },
      { key: 'support', title: 'Support', icon: Headphones },
      { key: 'reports', title: 'Reports', icon: BarChart3 },
      { key: 'audit', title: 'Audit History', icon: ClipboardList },
      { key: 'settings', title: 'Settings', icon: Settings },
    ],
  },
];

export function App() {
  const [user, setUser] = useState<any>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!sidebarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [sidebarOpen]);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api<{ user: any }>('/auth/me')
      .then(res => setUser(res.user))
      .catch(() => setToken(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!user || !token) return;
    const socket = connectAdminSocket(token);
    const bump = () => setRefreshTick(t => t + 1);
    socket.on('order:created', bump);
    socket.on('order:updated', bump);
    socket.on('order:payment_updated', bump);
    return () => { socket.disconnect(); };
  }, [user]);

  if (checkingAuth) {
    return <div className="login-shell"><div className="card">Restoring session…</div></div>;
  }

  if (!user) {
    return <LoginPage onSuccess={(u) => setUser(u)} />;
  }

  const currentTitle = NAV_GROUPS.flatMap(g => g.items).find(i => i.key === activeNav)?.title || 'Dashboard';

  return (
    <div className="app-shell">
      {sidebarOpen && <button type="button" className="nav-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <aside id="admin-navigation" aria-label="Admin navigation" className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-badge" aria-hidden="true"><ShoppingBasket size={22} /></div>
          <div>
            <div className="brand-name">GramBasket</div>
            <div className="brand-sub">Operations</div>
          </div>
        </div>

        {NAV_GROUPS.map(group => (
          <div key={group.label}>
            <div className="nav-group-label">{group.label}</div>
            {group.items.filter(item => item.key !== 'delivery' || user.role === 'admin').map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  aria-current={activeNav === item.key ? 'page' : undefined}
                  className={`nav-item ${activeNav === item.key ? 'active' : ''}`}
                  onClick={() => {
                    setActiveNav(item.key);
                    setSidebarOpen(false);
                  }}
                >
                  <Icon size={16} />
                  <span>{item.title}</span>
                </button>
              );
            })}
          </div>
        ))}
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-section">
            <button className="mobile-menu-btn" onClick={() => setSidebarOpen(v => !v)} aria-label="Toggle navigation" aria-controls="admin-navigation" aria-expanded={sidebarOpen}>
              <Menu size={18} />
            </button>
            <strong>{currentTitle}</strong>
          </div>
          <div className="topbar-account">
            <span className="badge badge-green">{user.role}</span>
            <span className="topbar-email">{user.email}</span>
            <button
              className="btn btn-secondary"
              onClick={() => {
                setToken(null);
                setUser(null);
              }}
            >
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </header>

        <main className="page-content">
          {activeNav === 'delivery' && user.role === 'admin' && <DeliveryOperations refreshTick={refreshTick} />}
          {(activeNav === 'dashboard' || activeNav === 'orders') && (
            <OrdersWorkspace mode={activeNav} refreshTick={refreshTick} />
          )}
          {(activeNav === 'villages' || activeNav === 'vendors' || activeNav === 'stores' || activeNav === 'service-areas') && (
            <VillagesVendorsStoresPage section={activeNav} />
          )}
          {(activeNav === 'vendor-approvals' || activeNav === 'product-approvals' || activeNav === 'settlements') && (
            <VendorManagementPage section={activeNav} />
          )}
          {(activeNav === 'categories' || activeNav === 'products' || activeNav === 'csv-import' || activeNav === 'stock') && (
            <CatalogAndStockPage section={activeNav} />
          )}
          {(activeNav === 'riders' || activeNav === 'coupons' || activeNav === 'promotions' || activeNav === 'customers' || activeNav === 'support' || activeNav === 'reports' || activeNav === 'settings') && (
            <GrowthOpsPages section={activeNav} />
          )}
          {activeNav === 'audit' && <AdminAuditPage />}
        </main>
      </div>
    </div>
  );
}

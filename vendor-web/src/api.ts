import { io } from 'socket.io-client';
import { HOSTED_API_BASE } from '../../config/api';

/** API client for vendor-web */

const BASE = (import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? '/api/v1' : HOSTED_API_BASE)).replace(/\/+$/, '');
const SOCKET_ORIGIN = import.meta.env.VITE_SOCKET_ORIGIN || new URL(BASE, window.location.origin).origin;

function getToken(): string | null {
  return localStorage.getItem('vendor_token');
}

export function setToken(t: string) { localStorage.setItem('vendor_token', t); }
export function clearToken() { localStorage.removeItem('vendor_token'); }
export function connectVendorSocket() { return io(SOCKET_ORIGIN, { auth: { token: getToken() } }); }

async function req<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: { message: res.statusText } }));
    throw new Error(err?.error?.message || res.statusText);
  }
  return res.json();
}

export const api = {
  // Auth
  login: (email: string, password: string) => req<{ token: string; user: User }>('POST', '/auth/vendor/login', { email, password }),
  me: () => req<{ user: User; vendor: VendorDoc }>('GET', '/vendor/profile'),

  // Registration
  register: (data: Record<string, unknown>) => req('POST', '/vendor/register', data),
  registrationStatus: (phone: string) => req<{ status: string; shopName: string }>('GET', `/vendor/registration-status/${phone}`),

  // Dashboard
  dashboard: () => req<DashboardData>('GET', '/vendor/dashboard'),

  // Catalogue
  catalogue: (q: string, page = 1) => req<{ items: Product[]; total: number }>('GET', `/vendor/catalogue?q=${encodeURIComponent(q)}&page=${page}&limit=20`),

  // Inventory
  storeInventory: (storeId: string, page = 1) => req<{ items: InventoryRow[]; total: number }>('GET', `/vendor/store/${storeId}/inventory?page=${page}&limit=50`),
  addToInventory: (storeId: string, data: Record<string, unknown>) => req('POST', `/vendor/store/${storeId}/inventory`, data),
  updateInventory: (storeId: string, productId: string, data: Record<string, unknown>) => req('PUT', `/vendor/store/${storeId}/inventory/${productId}`, data),
  bulkInventory: (storeId: string, updates: unknown[]) => req('PUT', `/vendor/store/${storeId}/inventory`, { updates }),

  // Product requests
  submitProductRequest: (data: Record<string, unknown>) => req('POST', '/vendor/products/request', data),
  myProductRequests: () => req<{ items: ProductRequest[] }>('GET', '/vendor/products/requests'),

  // Orders
  orders: (status?: string, page = 1) => req<{ items: Order[]; total: number }>('GET', `/vendor/orders?${status ? `status=${status}&` : ''}page=${page}&limit=20`),
  orderDetail: (id: string) => req<Order>('GET', `/vendor/orders/${id}`),
  acceptOrder: (id: string) => req('POST', `/vendor/orders/${id}/accept`),
  rejectOrder: (id: string, reason: string) => req('POST', `/vendor/orders/${id}/reject`, { reason }),
  preparingOrder: (id: string) => req('POST', `/vendor/orders/${id}/preparing`),
  readyOrder: (id: string) => req('POST', `/vendor/orders/${id}/ready`),
  pickupCode: (id: string) => req<{ code: string }>('GET', `/vendor/orders/${id}/pickup-code`),

  // Store
  stores: () => req<{ items: Store[] }>('GET', '/vendor/stores'),
  storeDetail: (id: string) => req<Store>('GET', `/vendor/store/${id}`),
  updateStore: (id: string, data: Record<string, unknown>) => req('PATCH', `/vendor/store/${id}`, data),

  // Earnings
  earnings: (from?: string, to?: string) => req<EarningsData>('GET', `/vendor/earnings?${from ? `from=${from}&` : ''}${to ? `to=${to}` : ''}`),
  settlements: () => req<{ items: Settlement[] }>('GET', '/vendor/settlements'),

  // Notifications
  notifications: () => req<{ items: Notification[] }>('GET', '/vendor/notifications'),
};

// Types
export interface User { id: string; name: string; email: string; phone: string; role: string; storeIds: string[]; }
export interface VendorDoc { _id: string; name: string; phone: string; email: string; registrationStatus: string; commissionPercent: number; }
export interface DashboardData { todayOrders: number; pending: number; preparing: number; completed: number; cancelled: number; todaySalesPaise: number; activeProducts: number; outOfStock: number; lowStock: number; pendingSettlements: number; pendingSettlementPaise: number; }
export interface Product { _id: string; name: string; nameTe: string; sku: string; imageUrl: string; unit: string; category: string; mrpPaise: number; pricePaise: number; }
export interface InventoryRow { _id: string; product: Product; availableQty: number; reservedQty: number; pricePaise: number; mrpPaise: number; active: boolean; updatedAt: string; }
export interface ProductRequest { _id: string; product: { name: string; mrpPaise: number; pricePaise: number }; status: string; createdAt: string; adminNote: string; }
export interface Order {
  _id: string;
  orderNumber: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  items: { name: string; sku: string; quantity: number; pricePaise: number; lineTotalPaise: number }[];
  pricing: { subtotalPaise: number; deliveryPaise: number; totalPaise: number; discountPaise: number };
  addressSnapshot: { label: string; line1: string; distanceMetres: number };
  createdAt: string;
  store: { _id: string; name: string } | string;
  rider?: { name: string };
  riderAssignment?: { state: string };
}
export interface Store { _id: string; name: string; active: boolean; radiusMetres: number; hours: { weekday: number; start: number; end: number }[]; village: { name: string } | string; }
export interface EarningsData { grossSalesPaise: number; deliveryPaise: number; discountPaise: number; platformCommissionPaise: number; netEarningsPaise: number; orderCount: number; }
export interface Settlement { _id: string; periodStart: string; periodEnd: string; netEarningsPaise: number; status: string; paidAt: string | null; }
export interface Notification { _id: string; title: string; body: string; createdAt: string; }

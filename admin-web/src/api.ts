import { io, Socket } from 'socket.io-client';
import { HOSTED_API_BASE } from '../../config/api';
import { sendProductImage } from '../../ui/ProductImageField';

export const API_BASE = (import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? '/api/v1' : HOSTED_API_BASE)).replace(/\/+$/, '');
const API_ORIGIN = new URL(API_BASE, window.location.origin).origin;

export function productImageUrl(url: string): string {
  return url.startsWith('/assets/') ? `${API_ORIGIN}${url}` : url;
}

export function getToken(): string | null {
  return localStorage.getItem('gb_admin_token');
}

export function uploadProductImage(file: File): Promise<string> {
  return sendProductImage(API_BASE, getToken(), file);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem('gb_admin_token', token);
  else localStorage.removeItem('gb_admin_token');
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export function connectAdminSocket(token: string): Socket {
  const origin = import.meta.env.VITE_SOCKET_ORIGIN || API_ORIGIN;
  return io(origin, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });
}

export function formatPaise(paise?: number | null): string {
  const val = (paise || 0) / 100;
  return `₹${val.toFixed(2)}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function statusBadgeClass(status: string): string {
  if (['delivered', 'paid', 'captured', 'resolved', 'processed'].includes(status)) return 'badge badge-green';
  if (['cancelled', 'failed_delivery', 'failed', 'open'].includes(status)) return 'badge badge-red';
  if (['placed', 'awaiting_payment', 'pending', 'in_progress'].includes(status)) return 'badge badge-amber';
  return 'badge badge-blue';
}

import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { io, Socket } from 'socket.io-client';

const DEFAULT_API_BASE = process.env.EXPO_PUBLIC_API_URL
  || (Platform.OS === 'web' ? 'http://localhost:4000/api/v1' : 'http://10.0.2.2:4000/api/v1');
const TOKEN_KEY = 'gb_customer_token';
const BASE_URL_KEY = 'gb_api_base';

let cachedBaseUrl = DEFAULT_API_BASE;

export async function loadApiBase(): Promise<string> {
  try {
    const saved = Platform.OS === 'web'
      ? localStorage.getItem(BASE_URL_KEY)
      : await SecureStore.getItemAsync(BASE_URL_KEY);
    if (saved) cachedBaseUrl = saved;
  } catch {
    // ignore
  }
  return cachedBaseUrl;
}

export async function saveApiBase(url: string): Promise<void> {
  cachedBaseUrl = url.replace(/\/+$/, '');
  try {
    if (Platform.OS === 'web') localStorage.setItem(BASE_URL_KEY, cachedBaseUrl);
    else await SecureStore.setItemAsync(BASE_URL_KEY, cachedBaseUrl);
  } catch {
    // ignore
  }
}

export function getApiBase(): string {
  return cachedBaseUrl;
}

export function getBackendOrigin(): string {
  return cachedBaseUrl.replace(/\/api\/v1\/?$/, '');
}

export function resolveImageUrl(path?: string): string {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${getBackendOrigin()}${path.startsWith('/') ? '' : '/'}${path}`;
}

export async function getToken(): Promise<string | null> {
  try {
    return Platform.OS === 'web'
      ? localStorage.getItem(TOKEN_KEY)
      : await SecureStore.getItemAsync(TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function setToken(token: string | null): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
      return;
    }
    if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const res = await fetch(`${cachedBaseUrl}${path}`, {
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

export function connectCustomerSocket(token: string): Socket {
  return io(getBackendOrigin(), {
    auth: { token },
    transports: ['websocket', 'polling'],
  });
}

export function formatPaise(paise?: number | null): string {
  return `₹${((paise || 0) / 100).toFixed(2)}`;
}

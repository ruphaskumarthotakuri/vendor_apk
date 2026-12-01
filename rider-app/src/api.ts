import * as SecureStore from 'expo-secure-store';
import { HOSTED_API_BASE } from '../../config/api';

export const base = (process.env.EXPO_PUBLIC_RIDER_API_URL || HOSTED_API_BASE).replace(/\/+$/, '');
export const origin = base.replace(/\/api\/v1$/, '');
const sessionKey = 'gb_rider_session';
export const cacheKey = 'gb_rider_active_delivery';
type Tokens = { token: string; refreshToken: string };
let session: Tokens | null = null;
let refresh: Promise<Tokens | null> | null = null;

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function saveSession(tokens: Tokens | null) {
  session = tokens;
  if (tokens) await SecureStore.setItemAsync(sessionKey, JSON.stringify(tokens));
  else await SecureStore.deleteItemAsync(sessionKey);
}

export async function loadSession() {
  if (session) return session;
  const saved = await SecureStore.getItemAsync(sessionKey);
  session = saved ? JSON.parse(saved) : null;
  return session;
}

export async function request<T>(path: string, method = 'GET', body?: unknown, authenticated = true): Promise<T> {
  const tokens = authenticated ? await loadSession() : null;
  if (authenticated && !tokens) throw new RequestError(401, 'Sign in again.');
  const send = async (token?: string) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      return await fetch(`${base}/rider${path}`, {
        method,
        headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } finally { clearTimeout(timeout); }
  };
  let response = await send(tokens?.token);
  if (response.status === 401 && tokens) {
    if (!refresh) refresh = (async () => {
      if (session?.refreshToken && session.refreshToken !== tokens.refreshToken) return session;
      try {
        const rotated = await request<Tokens>('/auth/refresh', 'POST', { refreshToken: tokens.refreshToken }, false);
        if (session?.refreshToken !== tokens.refreshToken) return session;
        await saveSession(rotated);
        return rotated;
      } catch (err) {
        if (err instanceof RequestError && err.status === 401) await saveSession(null);
        throw err;
      }
    })().finally(() => { refresh = null; });
    const rotated = await refresh;
    if (rotated) response = await send(rotated.token);
  }
  const data = response.status === 204 ? undefined : await response.json();
  if (!response.ok) throw new RequestError(response.status, data?.error?.message || 'Request failed.');
  return data as T;
}

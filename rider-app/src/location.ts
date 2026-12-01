import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { request, RequestError } from './api';

const task = 'grambasket-rider-location';
type Reading = { coordinates: [number, number]; accuracy: number; capturedAt: string };
let pending: Reading | undefined;

function reading(value: Location.LocationObject): Reading {
  const { latitude, longitude, accuracy } = value.coords;
  return { coordinates: [longitude, latitude], accuracy: accuracy ?? 201, capturedAt: new Date(value.timestamp).toISOString() };
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(task, async ({ data, error }) => {
  if (error) return;
  const latest = data?.locations.at(-1);
  if (latest) {
    const point = reading(latest);
    if (point.accuracy <= 200 && (!pending || point.capturedAt > pending.capturedAt)) pending = point;
  }
  const point = pending;
  if (!point || Date.now() - Date.parse(point.capturedAt) > 120_000) return;
  try {
    await request('/location', 'PUT', point);
    if (pending === point) pending = undefined;
  } catch (err) {
    if (err instanceof RequestError && [401, 403].includes(err.status)) await stopTracking();
  }
});

export async function currentLocation() {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error('Location permission is required for dispatch.');
  return reading(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
}

export async function requireBackgroundLocation() {
  const permission = await Location.getBackgroundPermissionsAsync();
  if (!permission.granted) throw new Error('Enable background location from Account before going online.');
}

export async function startTracking(active: boolean, seconds = active ? 8 : 45) {
  await requireBackgroundLocation();
  await Location.startLocationUpdatesAsync(task, {
    accuracy: active ? Location.Accuracy.High : Location.Accuracy.Balanced,
    timeInterval: seconds * 1000,
    distanceInterval: active ? 8 : 0,
    foregroundService: { notificationTitle: 'GramBasket Rider', notificationBody: active ? 'Sharing location for your active delivery' : 'Sharing location while available for delivery offers' },
  });
}

export const requestBackgroundLocation = Location.requestBackgroundPermissionsAsync;

export async function stopTracking() {
  pending = undefined;
  if (await Location.hasStartedLocationUpdatesAsync(task)) await Location.stopLocationUpdatesAsync(task);
}

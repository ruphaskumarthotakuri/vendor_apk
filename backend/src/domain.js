import { createHmac, timingSafeEqual } from 'node:crypto';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    Object.assign(this, { status, code, details });
  }
}

export const MAX_RADIUS = 3000;

export function canonicalRiderPhone(phone) {
  const digits = phone.replace(/^\+/, '');
  return digits.length === 10 && !phone.startsWith('+') ? `+91${digits}` : `+${digits}`;
}

export function riderPhoneAliases(phone) {
  return [phone, phone.slice(1), ...(phone.startsWith('+91') && phone.length === 13 ? [phone.slice(3)] : [])];
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const indiaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function isOpen(hours, now = new Date()) {
  const parts = Object.fromEntries(indiaClock.formatToParts(now).map(p => [p.type, p.value]));
  const day = WEEKDAYS.indexOf(parts.weekday);
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return hours.some(({ weekday, start, end }) => {
    if (start < end) return weekday === day && start <= minute && minute < end;
    return (weekday === day && start <= minute) || ((weekday + 1) % 7 === day && minute < end);
  });
}

export function distanceMetres([lng1, lat1], [lng2, lat2]) {
  const radians = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * radians / 2) ** 2
    + Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin((lng2 - lng1) * radians / 2) ** 2;
  return 12_742_017.6 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function eligibleCoupon(coupon, store, subtotal, now, firstOrder) {
  return coupon && coupon.active && coupon.startsAt <= now && now < coupon.endsAt
    && subtotal >= coupon.minimumPaise
    && (!coupon.firstOrder || firstOrder)
    && (!coupon.villageIds.length || coupon.villageIds.some(id => String(id) === String(store.village)));
}

export function priceCart(items, policy, coupon, { enforceMinimum = false } = {}) {
  const subtotalPaise = items.reduce((total, item) => total + item.pricePaise * item.quantity, 0);
  const mrpPaise = items.reduce((total, item) => total + item.mrpPaise * item.quantity, 0);
  if (enforceMinimum && subtotalPaise < policy.minimumPaise) {
    throw new ApiError(422, 'MINIMUM_ORDER', 'The cart is below the minimum order amount.', {
      minimumPaise: policy.minimumPaise,
    });
  }
  let discountPaise = 0;
  if (coupon?.type === 'fixed') discountPaise = coupon.value;
  if (coupon?.type === 'percent') discountPaise = Math.floor(subtotalPaise * coupon.value / 100);
  discountPaise = Math.min(subtotalPaise, coupon?.maximumPaise ?? subtotalPaise, discountPaise);
  const free = coupon?.type === 'delivery' || (policy.freeAbovePaise != null && subtotalPaise >= policy.freeAbovePaise);
  const deliveryPaise = free ? 0 : policy.deliveryPaise;
  return { subtotalPaise, mrpPaise, discountPaise, deliveryPaise, totalPaise: subtotalPaise - discountPaise + deliveryPaise };
}

const allowedTransitions = {
  placed: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'],
  preparing: ['ready_for_pickup', 'cancelled'], ready_for_pickup: ['rider_assigned', 'cancelled'],
  rider_assigned: ['picked_up', 'cancelled'], picked_up: ['out_for_delivery', 'failed_delivery'],
  out_for_delivery: ['delivered', 'failed_delivery'],
};
export const terminalStatuses = ['delivered', 'cancelled', 'failed_delivery'];
export const orderStatuses = ['awaiting_payment', ...Object.keys(allowedTransitions), ...terminalStatuses];

export function assertTransition(from, to) {
  if (!allowedTransitions[from]?.includes(to)) {
    throw new ApiError(409, 'INVALID_TRANSITION', 'The order cannot move to that status.');
  }
}

export function verifySignature(body, signature, secret) {
  if (!secret || !/^[a-f\d]{64}$/i.test(signature ?? '')) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

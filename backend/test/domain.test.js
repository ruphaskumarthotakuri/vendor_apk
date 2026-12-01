import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import {
  ApiError,
  MAX_RADIUS,
  assertTransition,
  distanceMetres,
  eligibleCoupon,
  isOpen,
  priceCart,
  verifySignature,
} from '../src/domain.js';
import { assertStoreScope, hashPassword, signJwt, verifyJwt, verifyPassword } from '../src/lib/auth.js';

test('MAX_RADIUS is 3000 metres and distanceMetres computes haversine accurately', () => {
  assert.equal(MAX_RADIUS, 3000);
  const same = distanceMetres([78.4867, 17.385], [78.4867, 17.385]);
  assert.equal(same, 0);
  // ~1.1 km north
  const nearby = distanceMetres([78.4867, 17.385], [78.4867, 17.395]);
  assert.ok(nearby > 1000 && nearby < 1200);
});

test('isOpen evaluates Asia/Kolkata weekday and minute windows including overnight', () => {
  // 2026-11-26T10:00:00+05:30 is Thursday (weekday 4), 600 minutes
  const thuMorning = new Date('2026-11-26T10:00:00+05:30');
  assert.equal(isOpen([{ weekday: 4, start: 480, end: 1200 }], thuMorning), true);
  assert.equal(isOpen([{ weekday: 4, start: 660, end: 1200 }], thuMorning), false);

  // Overnight: Wednesday 22:00 (1320) to Thursday 02:00 (120)
  const thuNight = new Date('2026-11-26T01:30:00+05:30');
  assert.equal(isOpen([{ weekday: 3, start: 1320, end: 120 }], thuNight), true);
});

test('eligibleCoupon enforces active window, minimum, firstOrder, and village scope', () => {
  const now = new Date('2026-11-26T10:00:00Z');
  const coupon = {
    active: true,
    startsAt: new Date('2026-11-01T00:00:00Z'),
    endsAt: new Date('2026-12-01T00:00:00Z'),
    minimumPaise: 10000,
    firstOrder: true,
    villageIds: ['v1'],
  };
  assert.equal(eligibleCoupon(coupon, { village: 'v1' }, 15000, now, true), true);
  assert.equal(eligibleCoupon(coupon, { village: 'v2' }, 15000, now, true), false);
  assert.equal(eligibleCoupon(coupon, { village: 'v1' }, 15000, now, false), false);
  assert.equal(eligibleCoupon(coupon, { village: 'v1' }, 9000, now, true), false);
});

test('priceCart computes integer paise totals, caps discounts, and enforces minimum', () => {
  const items = [
    { pricePaise: 4500, mrpPaise: 5000, quantity: 2 },
    { pricePaise: 3000, mrpPaise: 3500, quantity: 1 },
  ];
  const policy = { minimumPaise: 10000, deliveryPaise: 2000, freeAbovePaise: 20000 };
  const coupon = { type: 'percent', value: 20, maximumPaise: 2000 };

  const quote = priceCart(items, policy, coupon, { enforceMinimum: true });
  assert.deepEqual(quote, {
    subtotalPaise: 12000,
    mrpPaise: 13500,
    discountPaise: 2000,
    deliveryPaise: 2000,
    totalPaise: 12000,
  });

  assert.throws(
    () => priceCart([{ pricePaise: 5000, mrpPaise: 5000, quantity: 1 }], policy, null, { enforceMinimum: true }),
    err => err instanceof ApiError && err.code === 'MINIMUM_ORDER' && err.status === 422,
  );
});

test('assertTransition enforces valid order state machine transitions', () => {
  assert.doesNotThrow(() => assertTransition('placed', 'confirmed'));
  assert.doesNotThrow(() => assertTransition('ready_for_pickup', 'rider_assigned'));
  assert.throws(() => assertTransition('placed', 'delivered'), err => err.code === 'INVALID_TRANSITION');
  assert.throws(() => assertTransition('delivered', 'cancelled'), err => err.code === 'INVALID_TRANSITION');
});

test('verifySignature validates raw buffer HMAC-SHA256 signatures safely', () => {
  const secret = 'whsec_test_123';
  const rawBody = Buffer.from('{"event":"payment.captured"}', 'utf8');
  const sig = createHmac('sha256', secret).update(rawBody).digest('hex');

  assert.equal(verifySignature(rawBody, sig, secret), true);
  assert.equal(verifySignature(Buffer.from('{"event":"tampered"}', 'utf8'), sig, secret), false);
  assert.equal(verifySignature(rawBody, 'not-hex', secret), false);
  assert.equal(verifySignature(rawBody, sig, ''), false);
});

test('JWT, password hashing, and store scope authorization work as expected', () => {
  const hash = hashPassword('StrongPass!23');
  assert.equal(verifyPassword('StrongPass!23', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);

  const token = signJwt({ sub: 'user-1', role: 'customer' }, 60);
  const claims = verifyJwt(token);
  assert.equal(claims.sub, 'user-1');
  assert.equal(claims.role, 'customer');
  assert.equal(verifyJwt(`${token}tamper`), null);

  assert.doesNotThrow(() => assertStoreScope({ role: 'admin', storeIds: [] }, 'store-a'));
  assert.doesNotThrow(() => assertStoreScope({ role: 'store_manager', storeIds: ['store-a'] }, 'store-a'));
  assert.throws(
    () => assertStoreScope({ role: 'store_manager', storeIds: ['store-a'] }, 'store-b'),
    err => err instanceof ApiError && err.code === 'STORE_SCOPE_DENIED' && err.status === 403,
  );
});

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { connectDb, disconnectDb } from '../src/db.js';
import { hashPassword } from '../src/lib/auth.js';
import { createRealtimeServer } from '../src/lib/realtime.js';
import { dispatchNotification } from '../src/lib/push.js';
import { DeliveryAssignment } from '../src/models/delivery.js';
import { runDispatch } from '../src/services/delivery.js';
import {
  Address,
  Cart,
  Coupon,
  Inventory,
  Notification,
  Order,
  Payment,
  Product,
  Refund,
  Rider,
  Store,
  User,
  Vendor,
  Village,
  WebhookEvent,
} from '../src/models/index.js';

let server;
let baseUrl;
let io;
let replset;

async function api(path, { method = 'GET', token, headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  let uri = process.env.MONGODB_URI;
  if (!uri) {
    replset = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger', name: 'rs0' },
    });
    uri = replset.getUri();
  }
  await connectDb(uri);
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName) {
    throw new Error('MongoDB is connected, but it is NOT a replica set. Transactions require a replica set.');
  }

  await Promise.all([
    User.deleteMany({}),
    Village.deleteMany({}),
    Vendor.deleteMany({}),
    Store.deleteMany({}),
    Product.deleteMany({}),
    Inventory.deleteMany({}),
    Coupon.deleteMany({}),
    Rider.deleteMany({}),
    Address.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    WebhookEvent.deleteMany({}),
    Notification.deleteMany({}),
  ]);

  const app = createApp({ getIo: () => io });
  server = createServer(app);
  io = createRealtimeServer(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api/v1`;
});

test.after(async () => {
  io?.close();
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
  await disconnectDb();
  if (replset) {
    await replset.stop();
  }
});

test('End-to-end Stage 2 flows: auth, store scope, serviceability, concurrent checkout, idempotency, COD lifecycle, webhooks, refunds', async () => {
  // 1. Seed admin and login
  await User.create({
    role: 'admin',
    name: 'Admin',
    email: 'admin@village.test',
    passwordHash: hashPassword('AdminPass123!'),
  });

  const adminLogin = await api('/auth/admin/login', {
    method: 'POST',
    body: { email: 'admin@village.test', password: 'AdminPass123!' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // 2. Admin creates village, vendor, stores, product, inventory, coupon, rider
  const villageRes = await api('/admin/villages', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Kothapalli', district: 'Karimnagar', state: 'Telangana', coordinates: [79.1288, 18.4386] },
  });
  assert.equal(villageRes.status, 201);
  const villageId = villageRes.data.village._id;

  const vendorRes = await api('/admin/vendors', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Sri Lakshmi Kirana', phone: '+919876543210' },
  });
  assert.equal(vendorRes.status, 201);
  const vendorId = vendorRes.data.vendor._id;

  const fullWeekHours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: 0, end: 1440 }));
  const storeRes = await api('/admin/stores', {
    method: 'POST',
    token: adminToken,
    body: {
      villageId,
      vendorId,
      name: 'Kothapalli Dark Store',
      coordinates: [79.1288, 18.4386],
      radiusMetres: 2500,
      hours: fullWeekHours,
      deliveryPolicy: { minimumPaise: 5000, deliveryPaise: 1500, freeAbovePaise: 30000 },
      maxActiveOrders: 10,
    },
  });
  assert.equal(storeRes.status, 201);
  const storeId = storeRes.data.store._id;

  const otherStoreRes = await api('/admin/stores', {
    method: 'POST',
    token: adminToken,
    body: {
      villageId,
      vendorId,
      name: 'Secondary Store',
      coordinates: [79.1288, 18.4386],
      radiusMetres: 2500,
      hours: fullWeekHours,
    },
  });
  assert.equal(otherStoreRes.status, 201);
  const otherStoreId = otherStoreRes.data.store._id;

  // Store-scoped manager cannot access otherStoreId
  const manager = await User.create({
    role: 'store_manager',
    name: 'Manager 1',
    email: 'mgr1@village.test',
    passwordHash: hashPassword('MgrPass123!'),
    storeIds: [storeId],
  });
  assert.ok(manager._id);
  const mgrLogin = await api('/auth/admin/login', {
    method: 'POST',
    body: { email: 'mgr1@village.test', password: 'MgrPass123!' },
  });
  const mgrToken = mgrLogin.data.token;

  const prodRes = await api('/admin/products', {
    method: 'POST',
    token: adminToken,
    body: { sku: 'RICE-1KG', name: 'Sona Masoori Rice', unit: '1 kg', mrpPaise: 7000, pricePaise: 6000 },
  });
  assert.equal(prodRes.status, 201);
  const productId = prodRes.data.product._id;

  const deniedInv = await api(`/admin/stores/${otherStoreId}/inventory/${productId}`, {
    method: 'PUT',
    token: mgrToken,
    body: { availableQty: 10 },
  });
  assert.equal(deniedInv.status, 403);

  const invRes = await api(`/admin/stores/${storeId}/inventory/${productId}`, {
    method: 'PUT',
    token: mgrToken,
    body: { availableQty: 3 },
  });
  assert.equal(invRes.status, 200);

  const couponRes = await api('/admin/coupons', {
    method: 'POST',
    token: adminToken,
    body: {
      code: 'FIRST10',
      type: 'fixed',
      value: 1000,
      minimumPaise: 5000,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      firstOrder: true,
      villageIds: [villageId],
    },
  });
  assert.equal(couponRes.status, 201);

  const riderRes = await api('/admin/riders', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Raju', phone: '+919876543211', villageId, storeId },
  });
  assert.equal(riderRes.status, 201);
  const riderId = riderRes.data.rider._id;

  // 3. Customer registration and email/password sign-in
  const credentials = { email: 'customer1@example.com', password: 'CustomerPass123!' };
  const registration = await api('/auth/customer/register', {
    method: 'POST',
    body: { ...credentials, email: ' CUSTOMER1@example.com ', role: 'admin' },
  });
  assert.equal(registration.status, 201);
  assert.equal(registration.data.user.role, 'customer');
  assert.equal(registration.data.user.email, credentials.email);
  assert.equal((await api('/auth/customer/register', { method: 'POST', body: credentials })).status, 409);
  for (const action of ['request', 'verify']) {
    assert.equal((await api(`/auth/otp/${action}`, { method: 'POST', body: {} })).status, 404);
  }
  assert.equal((await api('/auth/customer/login', {
    method: 'POST', body: { ...credentials, password: 'wrong' },
  })).status, 401);
  assert.equal((await api('/auth/admin/login', { method: 'POST', body: credentials })).status, 401);
  const customerLogin = await api('/auth/customer/login', { method: 'POST', body: credentials });
  assert.equal(customerLogin.status, 200);
  const cust1Token = customerLogin.data.token;

  const otherCustomer = await api('/auth/customer/register', {
    method: 'POST',
    body: { ...credentials, email: 'customer2@example.com' },
  });
  assert.equal(otherCustomer.status, 201);
  const cust2Token = otherCustomer.data.token;

  // Customer 1 creates near address (~500m) and far address (>3km)
  const nearAddrRes = await api('/customer/addresses', {
    method: 'POST',
    token: cust1Token,
    body: { label: 'Home', line1: 'Main Road', coordinates: [79.131, 18.440], isDefault: true },
  });
  assert.equal(nearAddrRes.status, 201);
  const nearAddrId = nearAddrRes.data.address._id;

  const farAddrRes = await api('/customer/addresses', {
    method: 'POST',
    token: cust1Token,
    body: { label: 'Farm', line1: 'Outer Road', coordinates: [79.18, 18.48] },
  });
  const farAddrId = farAddrRes.data.address._id;

  // Ownership check: Customer 2 cannot update Customer 1's address
  const hijackAddr = await api(`/customer/addresses/${nearAddrId}`, {
    method: 'PATCH',
    token: cust2Token,
    body: { label: 'Stolen' },
  });
  assert.equal(hijackAddr.status, 404);

  // Serviceability check
  const nearStores = await api(`/customer/stores?addressId=${nearAddrId}`, { token: cust1Token });
  assert.equal(nearStores.status, 200);
  assert.equal(nearStores.data.stores.length, 2);

  const farQuote = await api('/customer/cart/quote', {
    method: 'POST',
    token: cust1Token,
    body: { storeId, addressId: farAddrId, items: [{ productId, quantity: 1 }] },
  });
  assert.equal(farQuote.status, 422);
  assert.equal(farQuote.data.error.code, 'OUT_OF_SERVICE_AREA');

  // 4. Cart & server-priced quote
  const cartPut = await api('/customer/cart', {
    method: 'PUT',
    token: cust1Token,
    body: { storeId, addressId: nearAddrId, couponCode: 'FIRST10', items: [{ productId, quantity: 2 }] },
  });
  assert.equal(cartPut.status, 200);

  const quoteRes = await api('/customer/cart/quote', { method: 'POST', token: cust1Token, body: {} });
  assert.equal(quoteRes.status, 200);
  assert.deepEqual(quoteRes.data.quote.pricing, {
    subtotalPaise: 12000,
    mrpPaise: 14000,
    discountPaise: 1000,
    deliveryPaise: 1500,
    totalPaise: 12500,
  });

  // 5. Idempotency & COD checkout
  const order1Res = await api('/customer/orders', {
    method: 'POST',
    token: cust1Token,
    headers: { 'Idempotency-Key': 'order-key-1' },
    body: { paymentMethod: 'cod' },
  });
  assert.equal(order1Res.status, 201);
  const order1Id = order1Res.data.order._id;
  assert.equal(order1Res.data.order.status, 'placed');

  // Duplicate submission returns 200 with same order
  const dupOrderRes = await api('/customer/orders', {
    method: 'POST',
    token: cust1Token,
    headers: { 'Idempotency-Key': 'order-key-1' },
    body: { storeId, addressId: nearAddrId, couponCode: 'FIRST10', paymentMethod: 'cod', items: [{ productId, quantity: 2 }] },
  });
  assert.equal(dupOrderRes.status, 200);
  assert.equal(dupOrderRes.data.deduplicated, true);
  assert.equal(dupOrderRes.data.order._id, order1Id);

  // Different payload with same Idempotency-Key returns 409
  const conflictOrderRes = await api('/customer/orders', {
    method: 'POST',
    token: cust1Token,
    headers: { 'Idempotency-Key': 'order-key-1' },
    body: { storeId, addressId: nearAddrId, paymentMethod: 'cod', items: [{ productId, quantity: 1 }] },
  });
  assert.equal(conflictOrderRes.status, 409);

  // 6. Concurrent checkout for the last remaining unit (availableQty is now 1)
  const cust2Addr = await api('/customer/addresses', {
    method: 'POST',
    token: cust2Token,
    body: { label: 'Home', line1: 'Lane 2', coordinates: [79.130, 18.439] },
  });
  const [c1, c2] = await Promise.all([
    api('/customer/orders', {
      method: 'POST',
      token: cust1Token,
      headers: { 'Idempotency-Key': 'race-1' },
      body: { storeId, addressId: nearAddrId, paymentMethod: 'cod', items: [{ productId, quantity: 1 }] },
    }),
    api('/customer/orders', {
      method: 'POST',
      token: cust2Token,
      headers: { 'Idempotency-Key': 'race-2' },
      body: { storeId, addressId: cust2Addr.data.address._id, paymentMethod: 'cod', items: [{ productId, quantity: 1 }] },
    }),
  ]);
  const statuses = [c1.status, c2.status].sort();
  assert.deepEqual(statuses, [201, 409]);

  // 7. Admin progresses order1 through delivery and collects COD payment
  for (const status of ['confirmed', 'preparing', 'ready_for_pickup']) {
    const tr = await api(`/admin/orders/${order1Id}/transition`, {
      method: 'POST',
      token: mgrToken,
      body: { status },
    });
    assert.equal(tr.status, 200);
  }
  const assignRes = await api(`/admin/orders/${order1Id}/assign-rider`, {
    method: 'POST',
    token: mgrToken,
    body: { riderId },
  });
  assert.equal(assignRes.status, 200);
  assert.equal(assignRes.data.order.status, 'rider_assigned');

  for (const status of ['picked_up', 'out_for_delivery', 'delivered']) {
    const tr = await api(`/admin/orders/${order1Id}/transition`, {
      method: 'POST',
      token: mgrToken,
      body: { status },
    });
    assert.equal(tr.status, 200);
  }

  const collectRes = await api(`/admin/orders/${order1Id}/collect-payment`, {
    method: 'POST',
    token: mgrToken,
    body: { receiptRef: 'CASH-001' },
  });
  assert.equal(collectRes.status, 200);
  assert.equal(collectRes.data.order.paymentStatus, 'paid');

  // 8. Cancel the race-winning order before pickup -> releases 1 unit back to inventory
  const raceWinnerId = c1.status === 201 ? c1.data.order._id : c2.data.order._id;
  const raceWinnerToken = c1.status === 201 ? cust1Token : cust2Token;
  const cancelRes = await api(`/customer/orders/${raceWinnerId}/cancel`, {
    method: 'POST',
    token: raceWinnerToken,
    body: { reason: 'Changed mind' },
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.order.status, 'cancelled');

  // 9. New orders reject online payment and default to cash on delivery.
  const onlineOrder = await api('/customer/orders', {
    method: 'POST',
    token: cust2Token,
    headers: { 'Idempotency-Key': 'upi-order-1' },
    body: { storeId, addressId: cust2Addr.data.address._id, paymentMethod: 'upi', items: [{ productId, quantity: 1 }] },
  });
  assert.equal(onlineOrder.status, 400);
  assert.equal(await Order.countDocuments({ idempotencyKey: 'upi-order-1' }), 0);
  const defaultOrder = await api('/customer/orders', {
    method: 'POST',
    token: cust2Token,
    headers: { 'Idempotency-Key': 'default-cod' },
    body: { storeId, addressId: cust2Addr.data.address._id, items: [{ productId, quantity: 1 }] },
  });
  assert.equal(defaultOrder.status, 201);
  assert.equal(defaultOrder.data.order.status, 'placed');
  assert.equal(defaultOrder.data.order.paymentMethod, 'cod');
  assert.equal(defaultOrder.data.payment.provider, 'cod');

  // 10. Historic UPI transactions remain reconcilable and refundable.
  config.razorpay.webhookSecret = 'test_webhook_secret_123';
  const gwOrderId = 'legacy-gateway-order';
  const upiOrderId = defaultOrder.data.order._id;
  await Order.updateOne({ _id: upiOrderId }, { $set: { paymentMethod: 'upi', status: 'awaiting_payment' } });
  await Payment.updateOne({ order: upiOrderId }, {
    $set: { method: 'upi', provider: 'razorpay', gatewayOrderId: gwOrderId },
  });

  const badWebhook = await api('/webhooks/razorpay', {
    method: 'POST',
    headers: { 'x-razorpay-signature': '0'.repeat(64) },
    body: { event: 'payment.captured' },
  });
  assert.equal(badWebhook.status, 401);

  const capturedPayload = JSON.stringify({
    id: 'evt_cap_1',
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_test_1', order_id: gwOrderId } } },
  });
  const capSig = createHmac('sha256', config.razorpay.webhookSecret).update(Buffer.from(capturedPayload)).digest('hex');

  const capRes = await api('/webhooks/razorpay', {
    method: 'POST',
    headers: { 'x-razorpay-signature': capSig, 'x-razorpay-event-id': 'evt_cap_1' },
    body: capturedPayload,
  });
  assert.equal(capRes.status, 200);
  assert.equal(capRes.data.status, 'processed');

  // Duplicate event
  const dupWebhook = await api('/webhooks/razorpay', {
    method: 'POST',
    headers: { 'x-razorpay-signature': capSig, 'x-razorpay-event-id': 'evt_cap_1' },
    body: capturedPayload,
  });
  assert.equal(dupWebhook.status, 200);
  assert.equal(dupWebhook.data.status, 'duplicate');

  // Out-of-order payment.failed after payment.captured is ignored
  const failedPayload = JSON.stringify({
    id: 'evt_fail_1',
    event: 'payment.failed',
    payload: { payment: { entity: { id: 'pay_test_1', order_id: gwOrderId, error_description: 'late failure' } } },
  });
  const failSig = createHmac('sha256', config.razorpay.webhookSecret).update(Buffer.from(failedPayload)).digest('hex');
  const failRes = await api('/webhooks/razorpay', {
    method: 'POST',
    headers: { 'x-razorpay-signature': failSig, 'x-razorpay-event-id': 'evt_fail_1' },
    body: failedPayload,
  });
  assert.equal(failRes.status, 200);
  assert.equal(failRes.data.status, 'ignored');

  // Refund
  const refundRes = await api(`/admin/orders/${upiOrderId}/refund`, {
    method: 'POST',
    token: mgrToken,
    headers: { 'Idempotency-Key': 'refund-1' },
    body: { reason: 'Customer requested refund' },
  });
  assert.equal(refundRes.status, 201);
  assert.equal(refundRes.data.refund.status, 'processed');

  // 11. Rider onboarding, dispatch, handover verification, COD, and reconciliation.
  config.riderDocumentKey = '1'.repeat(64);
  const registerRider = (phone, email) => api('/rider/auth/register', {
    method: 'POST',
    body: { name: email, email, password: 'RiderPass!123', phone, villageId, vehicle: 'bicycle', residence: 'Test residence', emergencyPhone: '9888776600' },
  });
  const application = await registerRider('9888776601', 'cycle-rider@example.com');
  const otherRider = await registerRider('9888776602', 'other-rider@example.com');
  assert.equal(application.status, 201, JSON.stringify(application.data));
  const duplicatePhone = await registerRider('+919888776601', 'duplicate-rider@example.com');
  assert.equal(duplicatePhone.status, 409);
  await Rider.create({ name: 'Legacy rider', phone: '9888776603', village: villageId });
  assert.equal((await registerRider('+919888776603', 'legacy-duplicate@example.com')).status, 409);
  const duplicateAdminRider = await api('/admin/riders', {
    token: adminToken, method: 'POST', body: { name: 'Duplicate rider', phone: '+91 9888776601', villageId },
  });
  assert.equal(duplicateAdminRider.status, 409);
  let riderToken = application.data.token;
  const location = () => ({ coordinates: [79.129, 18.439], capturedAt: new Date().toISOString(), accuracy: 10 });
  assert.equal((await api('/rider/availability', { method: 'PUT', token: riderToken, body: { online: true, location: location() } })).status, 403);

  const riderList = await api('/admin/delivery/riders', { token: adminToken });
  const appRiderId = riderList.data.riders.find(row => row.phone === '+919888776601')._id;
  const approve = () => api(`/admin/delivery/riders/${appRiderId}/approval`, { token: adminToken, method: 'PUT', body: { approval: 'approved', detail: 'Reviewed test documents' } });
  assert.equal((await approve()).status, 409);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(10)]).toString('base64');
  for (const kind of ['photo', 'identity', 'bank']) {
    assert.equal((await api(`/rider/documents/${kind}`, { token: riderToken, method: 'PUT', body: { mime: 'image/png', base64: png } })).status, 204);
  }
  assert.equal((await api(`/admin/delivery/riders/${appRiderId}/documents/photo`, { token: cust1Token })).status, 403);
  assert.equal((await approve()).status, 204);
  assert.equal((await api('/rider/availability', { method: 'PUT', token: riderToken, body: { online: true, location: location() } })).status, 200);

  const refresh = await api('/rider/auth/refresh', { method: 'POST', body: { refreshToken: application.data.refreshToken } });
  assert.equal(refresh.status, 200);
  assert.equal((await api('/rider/auth/refresh', { method: 'POST', body: { refreshToken: application.data.refreshToken } })).status, 401);
  riderToken = refresh.data.token;
  assert.equal((await api('/admin/delivery/settings', { token: adminToken, method: 'PUT', body: {
    automatic: false, offerSeconds: 60, searchMetres: 3000, basePaise: 2800, perKmPaise: 0, vehicleTypes: ['bicycle'],
  } })).status, 204);
  await Inventory.updateOne({ store: storeId, product: productId }, { $set: { availableQty: 3 } });
  const appOrder = await api('/customer/orders', { token: cust2Token, method: 'POST', headers: { 'Idempotency-Key': 'rider-app-cod' },
    body: { storeId, addressId: cust2Addr.data.address._id, items: [{ productId, quantity: 1 }] } });
  assert.equal(appOrder.status, 201, JSON.stringify(appOrder.data));
  const appOrderId = appOrder.data.order._id;
  for (const status of ['confirmed', 'preparing', 'ready_for_pickup']) {
    assert.equal((await api(`/admin/orders/${appOrderId}/transition`, { token: adminToken, method: 'POST', body: { status } })).status, 200);
  }
  const sendOffer = () => api('/admin/delivery/offers', { token: adminToken, method: 'POST', body: { orderId: appOrderId, riderId: appRiderId } });
  const [left, right] = await Promise.all([sendOffer(), sendOffer()]);
  assert.deepEqual([left.status, right.status].sort(), [201, 409], JSON.stringify([left.data, right.data]));
  const offer = (left.status === 201 ? left : right).data.assignment;
  const offered = await api('/rider/me', { token: riderToken });
  assert.equal(offered.data.assignment.state, 'offered');
  assert.equal(offered.data.assignment.dropoff, undefined);
  const doStep = (action, body = {}, token = riderToken) => api(`/rider/assignments/${offer.id}/${action}`, {
    method: 'POST', token, body: { requestKey: `test-${action}-1234`, ...body },
  });
  assert.equal((await doStep('accept', {}, otherRider.data.token)).status, 403);
  assert.equal((await doStep('accept')).status, 200);
  assert.equal((await doStep('pickup', { code: '000000' })).status, 409);
  assert.equal((await doStep('pickup-arrival')).status, 200);
  const pickup = await api(`/vendor/orders/${appOrderId}/pickup-code`, { token: adminToken });
  assert.equal(pickup.status, 200, JSON.stringify(pickup.data));
  assert.equal((await api(`/vendor/orders/${appOrderId}/pickup-code`, { token: riderToken })).status, 403);
  assert.equal((await doStep('pickup', { code: pickup.data.code === '000000' ? '000001' : '000000' })).status, 422);
  assert.equal((await doStep('pickup', { code: pickup.data.code })).status, 200);
  assert.equal((await api(`/customer/orders/${appOrderId}/tracking`, { token: cust1Token })).status, 404);
  assert.equal((await api(`/customer/orders/${appOrderId}/tracking`, { token: cust2Token })).status, 200);
  assert.equal((await doStep('delivery-arrival')).status, 200);
  const dropoff = await api(`/customer/orders/${appOrderId}/delivery-code`, { token: cust2Token });
  assert.equal(dropoff.status, 200);
  assert.equal((await doStep('complete', { code: dropoff.data.code })).status, 409);
  assert.equal((await doStep('collect-cash')).status, 200);
  assert.equal((await doStep('collect-cash')).status, 200);
  assert.equal((await doStep('complete', { code: dropoff.data.code })).status, 200);
  assert.equal((await doStep('complete', { code: dropoff.data.code })).status, 200);
  assert.equal((await api(`/customer/orders/${appOrderId}/tracking`, { token: cust2Token })).status, 404);
  assert.equal((await api('/rider/history', { token: riderToken })).data.deliveries[0].state, 'completed');
  const finance = await api('/rider/finance', { token: riderToken });
  assert.equal(finance.data.todayPaise, 2800);
  assert.equal(finance.data.outstandingCashPaise, appOrder.data.order.pricing.totalPaise);
  const deposit = amountPaise => api(`/admin/delivery/riders/${appRiderId}/finance`, { token: adminToken, method: 'POST',
    body: { kind: 'deposit', amountPaise, reference: 'cash-receipt-001' } });
  assert.equal((await deposit(finance.data.outstandingCashPaise + 1)).status, 409);
  assert.equal((await deposit(finance.data.outstandingCashPaise)).status, 204);
  assert.equal((await deposit(finance.data.outstandingCashPaise)).status, 204);
  assert.equal((await api('/rider/finance', { token: riderToken })).data.outstandingCashPaise, 0);
  assert.equal(await DeliveryAssignment.countDocuments({ rider: appRiderId, active: true }), 0);

  const automaticOrder = await api('/customer/orders', { token: cust2Token, method: 'POST', headers: { 'Idempotency-Key': 'rider-app-auto' },
    body: { storeId, addressId: cust2Addr.data.address._id, items: [{ productId, quantity: 1 }] } });
  assert.equal(automaticOrder.status, 201, JSON.stringify(automaticOrder.data));
  const automaticOrderId = automaticOrder.data.order._id;
  assert.equal((await api(`/admin/orders/${automaticOrderId}/transition`, { token: adminToken, method: 'POST', body: { status: 'confirmed' } })).status, 200);
  assert.equal((await api('/admin/delivery/settings', { token: adminToken, method: 'PUT', body: {
    automatic: true, offerSeconds: 60, searchMetres: 3000, basePaise: 2800, perKmPaise: 0, vehicleTypes: ['bicycle'],
  } })).status, 204);
  await runDispatch(io);
  const automatic = await DeliveryAssignment.findOne({ order: automaticOrderId, active: true });
  assert.equal(automatic?.state, 'offered');
  await DeliveryAssignment.updateOne({ _id: automatic._id }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await api(`/rider/assignments/${automatic.id}/accept`, { token: riderToken, method: 'POST', body: { requestKey: 'expired-accept' } })).data.error.code, 'OFFER_EXPIRED');
  await runDispatch(io);
  assert.equal((await DeliveryAssignment.findById(automatic.id)).state, 'expired');
  assert.equal((await Order.findById(automaticOrderId)).dispatchIssue, 'NO_RIDER');
  const history = await api('/rider/history', { token: riderToken });
  assert.equal(history.data.deliveries.find(row => row._id === automatic.id).earningsPaise, 0);
  assert.equal(history.data.deliveries.find(row => row.state === 'completed').earningsPaise, 2800);
  const secondId = riderList.data.riders.find(row => row.phone === '+919888776602')._id;
  for (const kind of ['photo', 'identity', 'bank']) {
    assert.equal((await api(`/rider/documents/${kind}`, { token: otherRider.data.token, method: 'PUT', body: { mime: 'image/png', base64: png } })).status, 204);
  }
  assert.equal((await api(`/admin/delivery/riders/${secondId}/approval`, { token: adminToken, method: 'PUT', body: { approval: 'approved', detail: 'Reviewed replacement rider' } })).status, 204);
  assert.equal((await api('/rider/availability', { method: 'PUT', token: otherRider.data.token, body: { online: true, location: location() } })).status, 200);
  const retryOffer = await api('/admin/delivery/offers', { token: adminToken, method: 'POST', body: { orderId: automaticOrderId, riderId: appRiderId } });
  assert.equal(retryOffer.status, 201);
  const changeAssignment = (id, action, token, body = {}) => api(`/rider/assignments/${id}/${action}`, {
    token, method: 'POST', body: { requestKey: `handover-${action}`, ...body },
  });
  const retryId = retryOffer.data.assignment.id;
  assert.equal((await changeAssignment(retryId, 'accept', otherRider.data.token)).status, 404);
  assert.equal((await changeAssignment(retryId, 'accept', riderToken)).status, 200);
  for (const status of ['preparing', 'ready_for_pickup']) {
    assert.equal((await api(`/admin/orders/${automaticOrderId}/transition`, { token: adminToken, method: 'POST', body: { status } })).status, 200);
  }
  assert.equal((await changeAssignment(retryId, 'pickup-arrival', riderToken)).status, 200);
  const retryPickup = await api(`/vendor/orders/${automaticOrderId}/pickup-code`, { token: adminToken });
  assert.equal((await changeAssignment(retryId, 'pickup', riderToken, { code: retryPickup.data.code })).status, 200);
  const handover = await api(`/admin/delivery/assignments/${retryId}/handover`, { token: adminToken, method: 'POST',
    body: { recipient: secondId, reason: 'Package passed to approved replacement after breakdown.' } });
  assert.equal(handover.status, 200, JSON.stringify(handover.data));
  assert.equal((await DeliveryAssignment.findById(retryId)).state, 'handed_over');
  assert.equal((await changeAssignment(retryId, 'delivery-arrival', riderToken)).status, 409);
  const replacement = handover.data.assignment.id;
  assert.equal((await changeAssignment(replacement, 'delivery-arrival', otherRider.data.token)).status, 200);
  const codePath = `/customer/orders/${automaticOrderId}/delivery-code`;
  const deliveryCode = (await api(codePath, { token: cust2Token })).data.code;
  const wrongCode = deliveryCode === '000000' ? '000001' : '000000';
  for (let retry = 0; retry < 5; retry += 1) {
    assert.equal((await changeAssignment(replacement, 'complete', otherRider.data.token, {
      requestKey: 'offline-retry-same-key', code: wrongCode,
    })).status, 422);
  }
  assert.equal((await DeliveryAssignment.findById(replacement)).deliveryCode.attempts, 1);
  assert.equal((await api(codePath, { token: cust2Token })).status, 200);
  assert.equal((await changeAssignment(replacement, 'complete', otherRider.data.token, {
    requestKey: 'new-code-attempt', code: wrongCode,
  })).status, 422);
  assert.equal((await DeliveryAssignment.findById(replacement)).deliveryCode.attempts, 2);

  assert.equal((await changeAssignment(replacement, 'collect-cash', otherRider.data.token)).status, 200);
  assert.equal((await api('/rider/auth/logout', { method: 'POST', token: otherRider.data.token })).status, 200);
  assert.equal((await DeliveryAssignment.findById(replacement)).active, true);
  const recordReturn = (refundReference) => api(`/admin/delivery/assignments/${replacement}/resolve`, {
    token: adminToken, method: 'POST', body: {
      operation: 'record-return', reason: 'Customer declined delivery after paying.', refundReference,
    },
  });
  assert.equal((await recordReturn()).data.error.code, 'CASH_CUSTODY_REVIEW');
  const returned = await recordReturn('CASH-REFUND-01');
  assert.equal(returned.status, 200, JSON.stringify(returned.data));
  assert.equal(returned.data.assignment.state, 'returned');
  assert.equal((await Order.findById(automaticOrderId)).paymentStatus, 'refunded');
  assert.equal((await Payment.findOne({ order: automaticOrderId })).status, 'refunded');
  assert.equal(await Refund.countDocuments({ order: automaticOrderId, manualReceiptRef: 'CASH-REFUND-01' }), 1);
  assert.equal((await recordReturn('CASH-REFUND-01')).status, 409);
  assert.equal(await Refund.countDocuments({ order: automaticOrderId }), 1);

  const riderAccount = await User.findOne({ riderId: appRiderId });
  const notification = await Notification.create({ user: riderAccount._id, title: 'Push test', body: 'Provider availability' });
  assert.equal((await dispatchNotification(notification)).skipped, true);
  assert.equal((await Notification.findById(notification._id)).status, 'skipped');
  assert.equal((await api('/rider/devices', { token: riderToken, method: 'POST', body: {
    token: 'ExpoPushToken[test-device-01]', platform: 'expo',
  } })).status, 204);
  const pushSettings = config.push;
  config.push = { ...pushSettings, expoAccessToken: '', fcmServerKey: '' };
  try {
    const missingProvider = await Notification.create({ user: riderAccount._id, title: 'Push test', body: 'Missing provider' });
    const result = await dispatchNotification(missingProvider);
    assert.equal(result.delivered, 0);
    const saved = await Notification.findById(missingProvider._id);
    assert.equal(saved.status, 'pending');
    assert.equal(saved.sentAt, undefined);
    assert.match(saved.lastError, /Expo push is not configured/);
  } finally {
    config.push = pushSettings;
  }

  const lastOrder = await api('/customer/orders', { token: cust2Token, method: 'POST', headers: { 'Idempotency-Key': 'logout-offer-test' },
    body: { storeId, addressId: cust2Addr.data.address._id, items: [{ productId, quantity: 1 }] } });
  assert.equal(lastOrder.status, 201, JSON.stringify(lastOrder.data));
  const lastOrderId = lastOrder.data.order._id;
  assert.equal((await api(`/admin/orders/${lastOrderId}/transition`, { token: adminToken, method: 'POST', body: { status: 'confirmed' } })).status, 200);
  const offerLastOrder = () => api('/admin/delivery/offers', { token: adminToken, method: 'POST', body: { orderId: lastOrderId, riderId: appRiderId } });
  const pendingOffer = await offerLastOrder();
  assert.equal(pendingOffer.status, 201);
  assert.equal((await api('/rider/auth/logout', { method: 'POST', token: riderToken })).status, 200);
  assert.equal((await api('/rider/me', { token: riderToken })).status, 401);
  assert.equal((await Rider.findById(appRiderId)).online, false);
  assert.equal((await DeliveryAssignment.findById(pendingOffer.data.assignment.id)).state, 'withdrawn');
  assert.equal((await Order.findById(lastOrderId)).riderAssignment, null);
  assert.equal((await offerLastOrder()).data.error.code, 'NO_RIDER');
});

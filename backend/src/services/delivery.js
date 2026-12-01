import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { runInTransaction } from '../db.js';
import { ApiError, MAX_RADIUS, terminalStatuses } from '../domain.js';
import { emitOrderEvent } from '../lib/realtime.js';
import { BusinessSettings, Notification, Order, Payment, Refund, Rider, Store, User } from '../models/index.js';
import { DeliveryAssignment, DeliveryEvent, RiderLedger, RiderLocation } from '../models/delivery.js';
import { consumeOrderReservation, releaseOrderReservation } from './orderService.js';

const dispatchable = ['confirmed', 'preparing', 'ready_for_pickup'];
const recentLocationMs = 120_000;

export function fail(status, code, message) {
  throw new ApiError(status, code, message);
}

export function scopedPickup(user, store) {
  return user.role === 'admin' || (['vendor', 'store_manager'].includes(user.role) && user.storeIds.includes(String(store)));
}

export async function dispatchSettings() {
  const settings = await BusinessSettings.findOne({ key: 'default' });
  return (settings || new BusinessSettings()).riderDispatch;
}

async function challenge() {
  const { codeMinutes, codeAttempts } = await dispatchSettings();
  return { nonce: randomBytes(16).toString('hex'), expiresAt: new Date(Date.now() + codeMinutes * 60000), attempts: 0, limit: codeAttempts };
}

function handoverCode(assignment, field) {
  const item = assignment[field];
  if (!item?.nonce || item.expiresAt <= new Date() || item.attempts >= item.limit) return null;
  const digest = createHmac('sha256', config.riderHandoverSecret).update([assignment.id, field, item.nonce].join(':')).digest();
  return String(digest.readUInt32BE() % 1_000_000).padStart(6, '0');
}

function publicAssignment(row) {
  const { _id, state, orderNumber, storeName, estimatedMinutes, pickupMetres, deliveryMetres, earningsPaise, earningsBreakdown, cashDuePaise, expiresAt, cashCollectedAt, createdAt, completedAt } = row;
  return { id: String(_id), state, orderNumber, storeName, estimatedMinutes, pickupMetres, deliveryMetres, earningsPaise, earningsBreakdown, cashDuePaise, expiresAt, cashCollectedAt, createdAt, completedAt };
}

function calculateEarnings(policy, metres, now = new Date()) {
  const local = new Date(now.getTime() + 330 * 60000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const { basePaise, peakStartMinute: start, peakEndMinute: end } = policy;
  const peak = start < end ? minute >= start && minute < end : start > end && (minute >= start || minute < end);
  return { basePaise, distancePaise: Math.round(metres * policy.perKmPaise / 1000), bonusPaise: peak ? policy.peakBonusPaise : 0 };
}

async function cashOutstanding(riderIds, session) {
  const balances = await RiderLedger.aggregate([
    { $match: { rider: { $in: riderIds }, kind: { $in: ['collection', 'deposit'] } } },
    { $group: { _id: '$rider', balance: { $sum: { $cond: [{ $eq: ['$kind', 'collection'] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] } } } },
  ]).session(session);
  return new Map(balances.map(row => [String(row._id), row.balance]));
}

async function event(session, row, action, actor, detail) {
  await DeliveryEvent.create([{ assignment: row._id, rider: row.rider, action, actor, detail }], { session });
}

async function notifyRider(session, row, title) {
  const account = await User.findOne({ role: 'rider', riderId: row.rider, active: true }).select('_id').session(session);
  if (account) await Notification.create([{
    user: account._id, order: row.order, title, body: row.orderNumber, data: { assignmentId: String(row._id) },
  }], { session });
}

export async function offerDelivery({ orderId, riderId, actor, io }) {
  const policy = await dispatchSettings();
  if (!Number.isSafeInteger(policy.basePaise)) fail(409, 'EARNINGS_UNCONFIGURED', 'Configure rider earnings before dispatching.');
  try {
    const result = await runInTransaction(async session => {
      const order = await Order.findById(orderId).session(session);
      if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (actor && !scopedPickup(actor, order.store)) fail(403, 'FORBIDDEN', 'Store access required.');
      if (order.riderAssignment || order.rider || !dispatchable.includes(order.status)) {
        fail(409, 'ORDER_UNAVAILABLE', 'This order is unavailable for dispatch.');
      }
      const store = await Store.findById(order.store).session(session);
      const deliveryMetres = order.addressSnapshot.distanceMetres;
      if (!store?.active || !Number.isFinite(deliveryMetres) || deliveryMetres > MAX_RADIUS) {
        fail(409, 'ORDER_UNSERVICEABLE', 'Order is outside the supported delivery area.');
      }
      const previous = riderId ? [] : await DeliveryAssignment.distinct('rider', { order: order._id }).session(session);
      const riders = await Rider.find({
        village: order.village, approval: 'approved', active: true, available: true, online: true,
        vehicle: { $in: policy.vehicleTypes },
        $or: [{ store: null }, { store: order.store }],
        _id: riderId || { $nin: previous },
      }).select('_id').session(session);
      const occupied = await DeliveryAssignment.distinct('rider', { active: true }).session(session);
      const occupiedIds = new Set(occupied.map(String));
      const cashDuePaise = order.paymentMethod === 'cod' && order.paymentStatus !== 'paid' ? order.pricing.totalPaise : 0;
      const balances = policy.cashLimitPaise == null ? new Map() : await cashOutstanding(riders.map(rider => rider._id), session);
      const candidates = riders.filter(rider => !occupiedIds.has(String(rider._id))
        && (policy.cashLimitPaise == null || !cashDuePaise || (balances.get(rider.id) ?? 0) + cashDuePaise <= policy.cashLimitPaise)).map(rider => rider._id);
      if (!candidates.length) fail(409, 'NO_RIDER', 'No eligible rider is available.');
      const [nearest] = await RiderLocation.aggregate([
        { $geoNear: {
          near: { type: 'Point', coordinates: store.location.coordinates },
          key: 'point', spherical: true, distanceField: 'distance', maxDistance: policy.searchMetres,
          query: { rider: { $in: candidates }, capturedAt: { $gte: new Date(Date.now() - recentLocationMs) } },
        } },
        { $limit: 1 },
      ]).session(session);
      if (!nearest) fail(409, 'NO_RIDER', 'No eligible rider has a recent location near the store.');
      const claimed = await Rider.updateOne({ _id: nearest.rider, online: true, approval: 'approved', active: true, available: true }, {
        $currentDate: { updatedAt: true },
      }, { session });
      if (!claimed.matchedCount) fail(409, 'NO_RIDER', 'The rider is no longer available.');
      const earningsBreakdown = calculateEarnings(policy, deliveryMetres);
      const [row] = await DeliveryAssignment.create([{
        order: order._id, rider: nearest.rider, store: store._id, state: 'offered',
        orderNumber: order.orderNumber, storeName: store.name, estimatedMinutes: Math.max(5, Math.ceil((nearest.distance + deliveryMetres) / 250) + (order.status === 'ready_for_pickup' ? 0 : 5)),
        pickupMetres: Math.round(nearest.distance), deliveryMetres: Math.round(deliveryMetres),
        earningsBreakdown, earningsPaise: Object.values(earningsBreakdown).reduce((sum, value) => sum + value, 0),
        cashDuePaise,
        expiresAt: new Date(Date.now() + policy.offerSeconds * 1000),
      }], { session });
      order.riderAssignment = row._id;
      order.dispatchIssue = undefined;
      order.dispatchRetryAt = null;
      await order.save({ session });
      await event(session, row, 'offered', actor?.id);
      await notifyRider(session, row, 'New delivery offer');
      return { row, order };
    });
    io?.to(`rider:${result.row.rider}`).emit('delivery:updated');
    emitOrderEvent(io, result.order);
    return publicAssignment(result.row);
  } catch (err) {
    if (err?.code === 11000) fail(409, 'ASSIGNMENT_CONFLICT', 'The rider or order already has an open assignment.');
    throw err;
  }
}

export async function closeOffer(id, state, { riderId, actor, io } = {}) {
  const result = await runInTransaction(async session => {
    const row = await DeliveryAssignment.findOne({
      _id: id, ...(riderId && { rider: riderId }),
    }).session(session);
    if (!row) fail(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found.');
    if (actor && !scopedPickup(actor, row.store)) fail(403, 'FORBIDDEN', 'Store access required.');
    if (row.state === state) return { row };
    const allowed = row.state === 'offered' || (state === 'reassigned' && ['accepted', 'pickup_arrived'].includes(row.state));
    if (!row.active || !allowed || (state === 'expired' && row.expiresAt > new Date())) {
      fail(409, 'ASSIGNMENT_STATE', 'This assignment cannot be closed.');
    }
    if (state === 'rejected' && row.expiresAt <= new Date()) fail(409, 'OFFER_EXPIRED', 'The delivery offer expired.');
    const order = await closeAssignment(row, state, actor?.id, session);
    await clearOfflineLocation(row.rider, session);
    return { row, order };
  });
  io?.to(`rider:${result.row.rider}`).emit('delivery:updated');
  if (result.order) emitOrderEvent(io, result.order);
  return publicAssignment(result.row);
}

async function closeAssignment(row, state, actor, session) {
  row.active = false;
  row.state = state;
  row.pickupCode = undefined;
  row.deliveryCode = undefined;
  const order = await Order.findById(row.order).session(session);
  if (order && String(order.riderAssignment) === row.id) {
    order.riderAssignment = null;
    order.rider = null;
    if (order.status === 'rider_assigned') order.status = 'ready_for_pickup';
    await order.save({ session });
  }
  await row.save({ session });
  await event(session, row, state, actor);
  await notifyRider(session, row, `Delivery offer ${state}`);
  return order;
}

export async function takeRiderOffline(rider, actor, session) {
  await Rider.updateOne({ _id: rider }, { $set: { online: false } }, { session });
  const assignment = await DeliveryAssignment.findOne({ rider, active: true }).session(session);
  if (assignment && assignment.state !== 'offered') return null;
  await RiderLocation.deleteOne({ rider }).session(session);
  if (!assignment) return null;
  const state = assignment.expiresAt <= new Date() ? 'expired' : 'withdrawn';
  return closeAssignment(assignment, state, actor, session);
}

export async function runDispatch(io) {
  const stale = await DeliveryAssignment.find({ state: 'offered', active: true, expiresAt: { $lte: new Date() } }).select('_id').limit(50);
  for (const row of stale) {
    await closeOffer(row._id, 'expired', { io }).catch(err => { if (!(err instanceof ApiError)) throw err; });
  }
  if (!(await dispatchSettings()).automatic) return;
  const now = new Date();
  const orders = await Order.find({
    status: { $in: dispatchable }, rider: null, riderAssignment: null,
    $or: [{ dispatchRetryAt: null }, { dispatchRetryAt: { $lte: now } }],
  }).sort({ createdAt: 1 }).select('_id orderNumber').limit(50);
  for (const order of orders) {
    try {
      await offerDelivery({ orderId: order._id, io });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (!['NO_RIDER', 'EARNINGS_UNCONFIGURED', 'ORDER_UNSERVICEABLE'].includes(err.code)) continue;
      const changed = await runInTransaction(async session => {
        const state = await Order.findOneAndUpdate({ _id: order._id, riderAssignment: null, status: { $in: dispatchable } }, {
          $set: { dispatchIssue: err.code, dispatchRetryAt: new Date(Date.now() + 60000) },
        }, { session, returnDocument: 'before' });
        if (!state || state.dispatchIssue === err.code) return;
        const admins = await User.find({ role: 'admin', active: true }).select('_id').session(session);
        if (admins.length) await Notification.insertMany(admins.map(admin => ({
          user: admin._id, order: order._id, title: 'Order needs dispatch attention', body: order.orderNumber,
        })), { session });
        return state;
      });
      if (changed) emitOrderEvent(io, changed);
    }
  }
}

export async function riderDashboard(rider) {
  const row = await DeliveryAssignment.findOne({ rider: rider._id, active: true });
  const { idleLocationSeconds, activeLocationSeconds } = await dispatchSettings();
  const profile = { name: rider.name, approval: rider.approval, online: rider.online, vehicle: rider.vehicle, phone: rider.phone, idleLocationSeconds, activeLocationSeconds };
  if (!row || (row.state === 'offered' && row.expiresAt <= new Date())) return { profile, assignment: null };
  const assignment = publicAssignment(row);
  if (row.state === 'offered') return { profile, assignment };
  const order = await Order.findById(row.order).lean();
  if (!order || terminalStatuses.includes(order.status)) return { profile, assignment: null };
  const store = await Store.findById(row.store).select('vendor').populate('vendor', 'phone').lean();
  assignment.pickup = { ...order.storeSnapshot, phone: store?.vendor?.phone, packages: order.items.length };
  assignment.orderStatus = order.status;
  if (['out_for_delivery', 'delivery_arrived'].includes(row.state)) {
    const customer = await User.findById(order.customer).select('name phone').lean();
    assignment.dropoff = { ...order.addressSnapshot, name: customer?.name, phone: order.addressSnapshot.phone || customer?.phone };
  }
  return { profile, assignment };
}

export async function viewHandoverCode(orderId, user, field) {
  const order = await Order.findById(orderId).select('customer store riderAssignment status').lean();
  const allowed = order && (field === 'pickupCode' ? scopedPickup(user, order.store) : String(order.customer) === user.id);
  if (!allowed || !order.riderAssignment) fail(404, 'CODE_UNAVAILABLE', 'Handover code is unavailable.');
  if (field === 'pickupCode') await preparePickupChallenge(orderId);
  const row = await DeliveryAssignment.findOne({ _id: order.riderAssignment, active: true });
  const code = row && handoverCode(row, field);
  if (!code) fail(404, 'CODE_UNAVAILABLE', 'Handover code is unavailable.');
  return { code, expiresAt: row[field].expiresAt };
}

export async function resolveDelivery({ id, operation, reason, refundReference, actor, io }) {
  const result = await runInTransaction(async session => {
    const row = await DeliveryAssignment.findById(id).session(session);
    if (!row?.active || row.state === 'offered') fail(409, 'ASSIGNMENT_STATE', 'There is no active delivery to resolve.');
    const order = await Order.findOne({ _id: row.order, riderAssignment: row._id }).session(session);
    if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
    await Rider.updateOne({ _id: row.rider }, { $currentDate: { updatedAt: true } }, { session });
    if (operation === 'reissue-code') {
      if (row.state === 'pickup_arrived' && ['ready_for_pickup', 'rider_assigned'].includes(order.status)) row.pickupCode = await challenge();
      else if (row.state === 'delivery_arrived') row.deliveryCode = await challenge();
      else fail(409, 'CODE_UNAVAILABLE', 'The rider must arrive before a code can be issued.');
    } else {
      if (!['out_for_delivery', 'delivery_arrived'].includes(row.state)) fail(409, 'PICKUP_REQUIRED', 'Use normal cancellation before pickup.');
      if (operation === 'complete-exception') {
        if (row.state !== 'delivery_arrived' || (row.cashDuePaise && !row.cashCollectedAt)) fail(409, 'DELIVERY_REQUIREMENTS', 'Arrival and required cash collection must be recorded first.');
        row.state = 'completed';
        row.completedAt = new Date();
        order.status = 'delivered';
        order.deliveredAt = row.completedAt;
        await closeZeroValueCod(order, session);
        await RiderLedger.create([{ rider: row.rider, order: order._id, kind: 'earning', key: `earning:${order.id}`, amountPaise: row.earningsPaise, actor }], { session });
      } else {
        if (order.codCollection?.collectedAt) await reconcileReturnedCod(order, { refundReference, reason, actor, session });
        row.state = 'returned';
        order.status = 'failed_delivery';
      }
      row.active = false;
      row.pickupCode = undefined;
      row.deliveryCode = undefined;
      await releaseOrderReservation(order, session);
      await clearOfflineLocation(row.rider, session);
      order.timeline.push({ status: order.status, actorId: actor, note: 'Delivery exception resolved by operations' });
      await order.save({ session });
    }
    await row.save({ session });
    await event(session, row, operation, actor, reason);
    return { row, order };
  });
  io?.to(`rider:${result.row.rider}`).emit('delivery:updated');
  emitOrderEvent(io, result.order);
  return publicAssignment(result.row);
}

async function reconcileReturnedCod(order, { refundReference, reason, actor, session }) {
  const amountPaise = order.codCollection.amountPaise;
  const payment = await Payment.findOne({ order: order._id, method: 'cod', amountPaise }).session(session);
  if (order.paymentStatus === 'refunded' && payment?.status === 'refunded') return;
  if (!refundReference || !Number.isSafeInteger(amountPaise) || amountPaise <= 0
    || order.paymentStatus !== 'paid' || payment?.status !== 'captured') {
    fail(409, 'CASH_CUSTODY_REVIEW', 'Confirm the full customer refund before recording the return.');
  }
  await Refund.create([{
    order: order._id, payment: payment._id, amountPaise, reason, status: 'processed',
    idempotencyKey: 'cod-return', manualReceiptRef: refundReference, initiatedBy: actor,
  }], { session });
  payment.status = 'refunded';
  order.paymentStatus = 'refunded';
  await payment.save({ session });
}

export async function handoverDelivery({ id, recipient, reason, actor, io }) {
  const policy = await dispatchSettings();
  const result = await runInTransaction(async session => {
    const previous = await DeliveryAssignment.findOne({ _id: id, active: true, state: { $in: ['out_for_delivery', 'delivery_arrived'] } }).session(session);
    if (!previous || String(previous.rider) === recipient) fail(409, 'HANDOVER_UNAVAILABLE', 'Choose a different rider for an order already picked up.');
    const order = await Order.findOne({ _id: previous.order, riderAssignment: previous._id, status: 'out_for_delivery' }).session(session);
    if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
    const target = await Rider.findOneAndUpdate({
      _id: recipient, approval: 'approved', online: true, active: true, available: true,
      village: order.village, vehicle: { $in: policy.vehicleTypes }, $or: [{ store: null }, { store: order.store }],
    }, { $currentDate: { updatedAt: true } }, { session, returnDocument: 'after' });
    if (!target || !await RiderLocation.exists({ rider: recipient, capturedAt: { $gte: new Date(Date.now() - recentLocationMs) } }).session(session)
      || await DeliveryAssignment.exists({ rider: recipient, active: true }).session(session)) {
      fail(409, 'NO_RIDER', 'Choose an available rider with a recent location in this operating area.');
    }
    const cashDuePaise = previous.cashCollectedAt ? 0 : previous.cashDuePaise;
    if (policy.cashLimitPaise != null && cashDuePaise > 0) {
      const balances = await cashOutstanding([target._id], session);
      if ((balances.get(target.id) ?? 0) + cashDuePaise > policy.cashLimitPaise) fail(409, 'CASH_LIMIT', 'The replacement rider would exceed the cash limit.');
    }
    previous.active = false;
    previous.state = 'handed_over';
    previous.deliveryCode = undefined;
    await previous.save({ session });
    await clearOfflineLocation(previous.rider, session);
    const [next] = await DeliveryAssignment.create([{
      order: order._id, rider: target._id, store: order.store, state: 'out_for_delivery',
      orderNumber: previous.orderNumber, storeName: previous.storeName, estimatedMinutes: previous.estimatedMinutes,
      pickupMetres: 0, deliveryMetres: previous.deliveryMetres, earningsPaise: previous.earningsPaise,
      earningsBreakdown: previous.earningsBreakdown, cashDuePaise, expiresAt: new Date(),
    }], { session });
    order.rider = target._id;
    order.riderAssignment = next._id;
    order.timeline.push({ status: order.status, actorId: actor, note: 'Package handover to replacement rider' });
    await order.save({ session });
    await event(session, previous, 'handed-over', actor, reason);
    await event(session, next, 'handover-received', actor, reason);
    await notifyRider(session, previous, 'Delivery handed over');
    await notifyRider(session, next, 'Delivery assigned after handover');
    return { previous, next, order };
  });
  io?.to([`rider:${result.previous.rider}`, `rider:${result.next.rider}`]).emit('delivery:updated');
  emitOrderEvent(io, result.order);
  return publicAssignment(result.next);
}

const stages = {
  accept: ['offered', 'accepted'],
  'pickup-arrival': ['accepted', 'pickup_arrived'],
  pickup: ['pickup_arrived', 'out_for_delivery'],
  'delivery-arrival': ['out_for_delivery', 'delivery_arrived'],
  complete: ['delivery_arrived', 'completed'],
};

export async function riderAction({ id, action, riderId, actor, body, io }) {
  if (action === 'reject') return closeOffer(id, 'rejected', { riderId, io });
  const result = await runInTransaction(async session => {
    const row = await DeliveryAssignment.findOne({ _id: id, rider: riderId }).session(session);
    if (!row) fail(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found.');
    const order = await Order.findById(row.order).session(session);
    const [from, to] = stages[action] || [];
    const requestScope = { assignment: row._id, actor, requestKey: body.requestKey };
    const replay = await DeliveryEvent.exists({ ...requestScope, action }).session(session);
    if (replay) return { row };
    if (!order || !row.active || String(order.riderAssignment) !== row.id) fail(409, 'ASSIGNMENT_STATE', 'This assignment is no longer active.');
    const locked = await Rider.updateOne({ _id: riderId, approval: 'approved', active: true }, {
      $currentDate: { updatedAt: true },
    }, { session });
    if (!locked.matchedCount) fail(403, 'RIDER_APPROVAL_REQUIRED', 'Rider approval is required.');
    if (from && row.state !== from) fail(409, 'ASSIGNMENT_STATE', 'Complete the preceding delivery step first.');
    if (action === 'accept') {
      if (row.expiresAt <= new Date()) fail(409, 'OFFER_EXPIRED', 'The delivery offer expired.');
      if (!await Rider.exists({ _id: riderId, online: true, available: true }).session(session)) fail(409, 'RIDER_OFFLINE', 'Go online before accepting an offer.');
      if (!dispatchable.includes(order.status)) fail(409, 'ORDER_UNAVAILABLE', 'This order is no longer available.');
      order.rider = row.rider;
      if (order.status === 'ready_for_pickup') order.status = 'rider_assigned';
    }
    if (action === 'pickup-arrival' && ['ready_for_pickup', 'rider_assigned'].includes(order.status)) row.pickupCode = await challenge();
    if (action === 'pickup' || action === 'complete') {
      const field = action === 'pickup' ? 'pickupCode' : 'deliveryCode';
      if (!body.code) fail(400, 'CODE_REQUIRED', 'Enter the handover code.');
      const fingerprint = createHmac('sha256', config.riderHandoverSecret)
        .update(JSON.stringify([row.id, row[field]?.nonce, body.code])).digest('hex');
      const rejected = { ...requestScope, action: `${action}:invalid-code`, fingerprint };
      if (await DeliveryEvent.exists(rejected).session(session)) return { invalid: true };
      const expected = handoverCode(row, field);
      if (!expected) fail(409, 'CODE_UNAVAILABLE', 'Ask operations to reissue the handover code.');
      if (!timingSafeEqual(Buffer.from(expected), Buffer.from(body.code))) {
        row[field].attempts += 1;
        await row.save({ session });
        await DeliveryEvent.create([{ ...rejected, rider: row.rider }], { session });
        return { invalid: true };
      }
      row[field] = undefined;
    }
    if (action === 'pickup') {
      if (!['ready_for_pickup', 'rider_assigned'].includes(order.status)) fail(409, 'ORDER_NOT_READY', 'Wait for the store to mark the order ready.');
      await consumeOrderReservation(order, session);
      order.timeline.push({ status: 'picked_up', actorId: actor, note: 'Pickup code verified' });
      order.status = 'out_for_delivery';
    }
    if (action === 'delivery-arrival') row.deliveryCode = await challenge();
    if (action === 'collect-cash') {
      if (row.state !== 'delivery_arrived' || row.cashDuePaise <= 0) fail(409, 'CASH_NOT_DUE', 'No cash can be recorded for this step.');
      if (!row.cashCollectedAt) {
        row.cashCollectedAt = new Date();
        order.paymentStatus = 'paid';
        order.codCollection = { collectedAt: row.cashCollectedAt, collectedBy: actor, amountPaise: row.cashDuePaise, receiptRef: `COD-${order.orderNumber}` };
        const payment = await Payment.updateOne({ order: order._id, method: 'cod', amountPaise: row.cashDuePaise }, { $set: { status: 'captured' } }, { session });
        if (!payment.matchedCount) fail(409, 'PAYMENT_MISMATCH', 'Operations must verify the order payment before recording cash.');
        await RiderLedger.create([{ rider: row.rider, order: order._id, kind: 'collection', key: `collection:${order.id}`, amountPaise: row.cashDuePaise, actor }], { session });
      }
    }
    if (action === 'complete') {
      if (row.cashDuePaise > 0 && !row.cashCollectedAt) fail(409, 'CASH_REQUIRED', 'Record the cash collection first.');
      row.active = false;
      row.completedAt = new Date();
      order.deliveredAt = row.completedAt;
      order.status = 'delivered';
      await closeZeroValueCod(order, session);
      await releaseOrderReservation(order, session);
      await clearOfflineLocation(row.rider, session);
      await RiderLedger.create([{ rider: row.rider, order: order._id, kind: 'earning', key: `earning:${order.id}`, amountPaise: row.earningsPaise, actor }], { session });
    }
    if (to) row.state = to;
    if (action !== 'report') order.timeline.push({ status: order.status, actorId: actor, note: action });
    await row.save({ session });
    await order.save({ session });
    await DeliveryEvent.create([{ assignment: row._id, rider: row.rider, action, actor, detail: body.detail, requestKey: body.requestKey }], { session });
    if (['pickup', 'complete'].includes(action)) await Notification.create([{
      user: order.customer, order: order._id, title: action === 'pickup' ? 'Your order is out for delivery' : 'Your order was delivered', body: order.orderNumber,
    }], { session });
    return { row, order };
  });
  if (result.invalid) fail(422, 'INVALID_HANDOVER_CODE', 'The handover code is incorrect.');
  io?.to(`rider:${result.row.rider}`).emit('delivery:updated');
  if (result.order) emitOrderEvent(io, result.order);
  return publicAssignment(result.row);
}

async function clearOfflineLocation(rider, session) {
  if (await Rider.exists({ _id: rider, online: false }).session(session)) {
    await RiderLocation.deleteOne({ rider }).session(session);
  }
}

async function closeZeroValueCod(order, session) {
  if (order.paymentMethod !== 'cod' || order.pricing.totalPaise !== 0 || order.paymentStatus === 'paid') return;
  const recorded = await Payment.updateOne({ order: order._id, method: 'cod', amountPaise: 0 }, { $set: { status: 'captured' } }, { session });
  if (!recorded.matchedCount) fail(409, 'PAYMENT_MISMATCH', 'Operations must verify the zero-value order payment.');
  order.paymentStatus = 'paid';
}

export async function preparePickupChallenge(orderId) {
  const order = await Order.findById(orderId).select('riderAssignment status').lean();
  if (!['ready_for_pickup', 'rider_assigned'].includes(order?.status) || !order.riderAssignment) return;
  await DeliveryAssignment.updateOne({
    _id: order.riderAssignment, active: true, state: 'pickup_arrived', pickupCode: { $exists: false },
  }, { $set: { pickupCode: await challenge() } });
}

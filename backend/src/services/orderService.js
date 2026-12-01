import { createHash, randomBytes } from 'node:crypto';
import { runInTransaction } from '../db.js';
import {
  ApiError,
  MAX_RADIUS,
  assertTransition,
  distanceMetres,
  eligibleCoupon,
  isOpen,
  priceCart,
  terminalStatuses,
} from '../domain.js';
import { assertStoreScope, assertVendorScope } from '../lib/auth.js';
import { enqueueNotification } from '../lib/push.js';
import {
  createGatewayRefund,
  fetchGatewayOrderPayments,
  verifyRazorpayWebhook,
} from '../lib/razorpay.js';
import { emitOrderEvent } from '../lib/realtime.js';
import { DeliveryAssignment } from '../models/delivery.js';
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
  WebhookEvent,
} from '../models/index.js';

function hashPayload(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function generateOrderNumber() {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = randomBytes(2).toString('hex').toUpperCase();
  return `VLG-${stamp}-${rand}`;
}

async function resolveCartInputs({ customerId, storeId, addressId, couponCode, items, session = null, now = new Date() }) {
  const store = await Store.findById(storeId).session(session);
  if (!store || !store.active) {
    throw new ApiError(404, 'STORE_NOT_FOUND', 'Store is unavailable or inactive.');
  }

  const address = await Address.findById(addressId).session(session);
  if (!address || String(address.customer) !== String(customerId)) {
    throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'Delivery address not found.');
  }

  const effectiveRadius = Math.min(store.radiusMetres, MAX_RADIUS);
  const dist = Math.round(distanceMetres(store.location.coordinates, address.location.coordinates));
  if (dist > effectiveRadius) {
    throw new ApiError(422, 'OUT_OF_SERVICE_AREA', 'Delivery address is outside the store delivery radius.', {
      distanceMetres: dist,
      maxRadiusMetres: effectiveRadius,
    });
  }

  if (!isOpen(store.hours, now)) {
    throw new ApiError(422, 'STORE_CLOSED', 'The selected store is currently closed.');
  }

  if (!items || !items.length) {
    throw new ApiError(400, 'EMPTY_CART', 'Cart has no items.');
  }

  const productIds = items.map(i => i.productId);
  const [products, inventories] = await Promise.all([
    Product.find({ _id: { $in: productIds }, active: true }).session(session),
    Inventory.find({ store: store._id, product: { $in: productIds }, active: true }).session(session),
  ]);

  const productMap = new Map(products.map(p => [String(p._id), p]));
  const invMap = new Map(inventories.map(i => [String(i.product), i]));

  const resolvedItems = items.map((item) => {
    const product = productMap.get(String(item.productId));
    const inv = invMap.get(String(item.productId));
    if (!product || !inv) {
      throw new ApiError(422, 'PRODUCT_UNAVAILABLE', 'One or more products are unavailable at this store.', {
        productId: String(item.productId),
      });
    }
    if (inv.availableQty < item.quantity) {
      throw new ApiError(409, 'INSUFFICIENT_STOCK', `Insufficient stock for ${product.name}.`, {
        productId: String(product._id),
        availableQty: inv.availableQty,
        requestedQty: item.quantity,
      });
    }
    const pricePaise = inv.pricePaise ?? product.pricePaise;
    const mrpPaise = inv.mrpPaise ?? product.mrpPaise;
    return {
      product: product._id,
      sku: product.sku,
      name: product.name,
      unit: product.unit,
      mrpPaise,
      pricePaise,
      quantity: item.quantity,
      lineTotalPaise: pricePaise * item.quantity,
    };
  });

  const rawSubtotal = resolvedItems.reduce((sum, i) => sum + i.lineTotalPaise, 0);
  let appliedCoupon = null;
  if (couponCode) {
    const coupon = await Coupon.findOne({ code: couponCode.toUpperCase() }).session(session);
    const priorOrders = await Order.countDocuments({
      customer: customerId,
      status: { $nin: ['awaiting_payment', 'cancelled'] },
    }).session(session);
    const firstOrder = priorOrders === 0;
    if (!eligibleCoupon(coupon, store, rawSubtotal, now, firstOrder)) {
      throw new ApiError(422, 'INVALID_COUPON', 'Coupon is not eligible for this order.');
    }
    appliedCoupon = coupon;
  }

  return {
    store,
    address,
    distanceMetres: dist,
    resolvedItems,
    appliedCoupon,
  };
}

export async function quoteCart({ customerId, storeId, addressId, couponCode, items, now = new Date() }) {
  const { store, address, distanceMetres: dist, resolvedItems, appliedCoupon } = await resolveCartInputs({
    customerId,
    storeId,
    addressId,
    couponCode,
    items,
    now,
  });

  const pricing = priceCart(resolvedItems, store.deliveryPolicy, appliedCoupon, { enforceMinimum: false });
  return {
    serviceable: true,
    storeId: String(store._id),
    addressId: String(address._id),
    distanceMetres: dist,
    minimumOrderMet: pricing.subtotalPaise >= store.deliveryPolicy.minimumPaise,
    minimumPaise: store.deliveryPolicy.minimumPaise,
    couponCode: appliedCoupon ? appliedCoupon.code : null,
    items: resolvedItems,
    pricing,
  };
}

export async function placeOrder({
  customerId,
  idempotencyKey,
  storeId,
  addressId,
  couponCode = null,
  items,
  io = null,
}) {
  const paymentMethod = 'cod';
  if (!idempotencyKey) {
    throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required.');
  }

  const normalizedItems = [...items]
    .map(i => ({ productId: String(i.productId), quantity: Number(i.quantity) }))
    .sort((a, b) => a.productId.localeCompare(b.productId));

  const requestHash = hashPayload({
    storeId: String(storeId),
    addressId: String(addressId),
    couponCode: couponCode ? couponCode.toUpperCase() : null,
    paymentMethod,
    items: normalizedItems,
  });

  const existing = await Order.findOne({ customer: customerId, idempotencyKey }).lean();
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used with a different payload.');
    }
    const existingPayment = await Payment.findOne({ order: existing._id }).lean();
    return { order: existing, payment: existingPayment, deduplicated: true };
  }

  let created;
  try {
    created = await runInTransaction(async (session) => {
      const { store, address, distanceMetres: dist, resolvedItems, appliedCoupon } = await resolveCartInputs({
        customerId,
        storeId,
        addressId,
        couponCode,
        items: normalizedItems,
        session,
      });

      const pricing = priceCart(resolvedItems, store.deliveryPolicy, appliedCoupon, { enforceMinimum: true });

      const capacityUpdated = await Store.findOneAndUpdate(
        {
          _id: store._id,
          active: true,
          $expr: { $lt: ['$activeOrderCount', '$maxActiveOrders'] },
        },
        { $inc: { activeOrderCount: 1 } },
        { session, new: true },
      );

      if (!capacityUpdated) {
        throw new ApiError(409, 'STORE_AT_CAPACITY', 'Store has reached its active order capacity. Please try again shortly.');
      }

      for (const item of resolvedItems) {
        const inv = await Inventory.findOneAndUpdate(
          {
            store: store._id,
            product: item.product,
            active: true,
            availableQty: { $gte: item.quantity },
          },
          { $inc: { availableQty: -item.quantity, reservedQty: item.quantity } },
          { session, new: true },
        );
        if (!inv) {
          throw new ApiError(409, 'INSUFFICIENT_STOCK', `Insufficient stock for ${item.name}.`, {
            productId: String(item.product),
          });
        }
      }

      const [order] = await Order.create([{
        orderNumber: generateOrderNumber(),
        customer: customerId,
        store: store._id,
        village: store.village,
        idempotencyKey,
        requestHash,
        status: 'placed',
        paymentMethod,
        paymentStatus: 'pending',
        reservationStatus: 'reserved',
        couponCode: appliedCoupon ? appliedCoupon.code : null,
        items: resolvedItems,
        pricing,
        storeSnapshot: {
          name: store.name,
          radiusMetres: Math.min(store.radiusMetres, MAX_RADIUS),
          location: store.location,
        },
        addressSnapshot: {
          label: address.label,
          line1: address.line1,
          landmark: address.landmark,
          phone: address.phone,
          instructions: address.instructions,
          location: address.location,
          distanceMetres: dist,
        },
        timeline: [{ status: 'placed', at: new Date(), actorId: customerId, note: 'Order created (COD)' }],
      }], { session });

      const [payment] = await Payment.create([{
        order: order._id,
        customer: customerId,
        method: paymentMethod,
        provider: 'cod',
        amountPaise: pricing.totalPaise,
        status: 'pending',
      }], { session });

      await Cart.updateOne(
        { customer: customerId },
        { $set: { items: [], couponCode: null, store: null } },
        { session },
      );

      return { order, payment };
    });
  } catch (err) {
    if (err?.code === 11000) {
      const dup = await Order.findOne({ customer: customerId, idempotencyKey }).lean();
      if (dup) {
        if (dup.requestHash !== requestHash) {
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used with a different payload.');
        }
        const dupPayment = await Payment.findOne({ order: dup._id }).lean();
        return { order: dup, payment: dupPayment, deduplicated: true };
      }
    }
    throw err;
  }

  await enqueueNotification({
    userId: customerId,
    orderId: created.order._id,
    title: 'Order Placed',
    body: `Order ${created.order.orderNumber} for ₹${(created.order.pricing.totalPaise / 100).toFixed(2)}`,
    data: { orderId: String(created.order._id), status: created.order.status },
  });
  emitOrderEvent(io, created.order, 'order:created');

  return { order: created.order.toObject(), payment: created.payment.toObject(), deduplicated: false };
}

export async function releaseOrderReservation(order, session) {
  if (order.reservationStatus === 'reserved') {
    for (const item of order.items) {
      await Inventory.updateOne(
        { store: order.store, product: item.product, reservedQty: { $gte: item.quantity } },
        { $inc: { availableQty: item.quantity, reservedQty: -item.quantity } },
        { session },
      );
    }
    order.reservationStatus = 'released';
  }
  if (!order.capacityReleased) {
    await Store.updateOne(
      { _id: order.store, activeOrderCount: { $gt: 0 } },
      { $inc: { activeOrderCount: -1 } },
      { session },
    );
    order.capacityReleased = true;
  }
}

export async function consumeOrderReservation(order, session) {
  if (order.reservationStatus === 'reserved') {
    for (const item of order.items) {
      await Inventory.updateOne(
        { store: order.store, product: item.product, reservedQty: { $gte: item.quantity } },
        { $inc: { reservedQty: -item.quantity } },
        { session },
      );
    }
    order.reservationStatus = 'consumed';
  }
}

export async function assignRider({ orderId, riderId, actorUser, io = null }) {
  const updated = await runInTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    assertStoreScope(actorUser, order.store);
    if (order.riderAssignment) throw new ApiError(409, 'APP_DISPATCH_ACTIVE', 'Manage this assignment in delivery operations.');
    assertTransition(order.status, 'rider_assigned');

    const rider = await Rider.findById(riderId).session(session);
    if (!rider || !rider.active) {
      throw new ApiError(404, 'RIDER_NOT_FOUND', 'Rider is unavailable or inactive.');
    }
    if (rider.approval) throw new ApiError(409, 'APP_RIDER_REQUIRES_OFFER', 'Send app riders an offer from Delivery Operations.');
    if (String(rider.village) !== String(order.village)) {
      throw new ApiError(422, 'RIDER_VILLAGE_MISMATCH', 'Rider does not belong to the order village.');
    }

    order.rider = rider._id;
    order.status = 'rider_assigned';
    order.timeline.push({ status: 'rider_assigned', at: new Date(), actorId: actorUser.id, note: `Assigned rider ${rider.name}` });
    await order.save({ session });
    return order;
  });

  await enqueueNotification({
    userId: updated.customer,
    orderId: updated._id,
    title: 'Rider Assigned',
    body: `A delivery partner is assigned to order ${updated.orderNumber}.`,
    data: { orderId: String(updated._id), status: updated.status },
  });
  emitOrderEvent(io, updated, 'order:updated');
  return updated.toObject();
}

export async function transitionOrder({ orderId, nextStatus, note = '', actorUser, io = null }) {
  const updated = await runInTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (actorUser.role === 'vendor') {
      assertVendorScope(actorUser, order.store);
      if (!['confirmed', 'preparing', 'ready_for_pickup', 'cancelled'].includes(nextStatus)) {
        throw new ApiError(403, 'FORBIDDEN', 'This delivery status is managed by operations.');
      }
    } else assertStoreScope(actorUser, order.store);
    if (order.riderAssignment && ['rider_assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed_delivery'].includes(nextStatus)) {
      throw new ApiError(409, 'RIDER_VERIFICATION_REQUIRED', 'Use the delivery assignment workflow.');
    }
    assertTransition(order.status, nextStatus);

    if (nextStatus === 'rider_assigned' && !order.rider) {
      throw new ApiError(422, 'RIDER_REQUIRED', 'Use assign-rider to assign a rider before moving to rider_assigned.');
    }

    if (nextStatus === 'picked_up') {
      await consumeOrderReservation(order, session);
    }

    if (nextStatus === 'cancelled' || nextStatus === 'failed_delivery') {
      await releaseOrderReservation(order, session);
      if (nextStatus === 'cancelled') {
        await cancelRiderAssignment(order, session);
        order.cancelledAt = new Date();
        order.cancelReason = note || 'Cancelled by operator';
      }
    }

    if (nextStatus === 'delivered') {
      order.deliveredAt = new Date();
      if (!order.capacityReleased) {
        await Store.updateOne(
          { _id: order.store, activeOrderCount: { $gt: 0 } },
          { $inc: { activeOrderCount: -1 } },
          { session },
        );
        order.capacityReleased = true;
      }
    }

    order.status = nextStatus;
    order.timeline.push({ status: nextStatus, at: new Date(), actorId: actorUser.id, note });
    await order.save({ session });
    if (nextStatus === 'ready_for_pickup' && order.riderAssignment && order.rider) {
      const riderUser = await User.findOne({ role: 'rider', riderId: order.rider, active: true }).select('_id').session(session);
      if (riderUser) await Notification.create([{
        user: riderUser._id, order: order._id, title: 'Order ready for pickup', body: order.orderNumber,
      }], { session });
    }
    return order;
  });

  await enqueueNotification({
    userId: updated.customer,
    orderId: updated._id,
    title: `Order ${updated.status.replaceAll('_', ' ')}`,
    body: `Order ${updated.orderNumber} is now ${updated.status.replaceAll('_', ' ')}.`,
    data: { orderId: String(updated._id), status: updated.status },
  });
  emitOrderEvent(io, updated, 'order:updated');
  return updated.toObject();
}

export async function cancelCustomerOrder({ orderId, customerId, reason = 'Cancelled by customer', io = null }) {
  const updated = await runInTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order || String(order.customer) !== String(customerId)) {
      throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }
    if (order.status === 'awaiting_payment') {
      await releaseOrderReservation(order, session);
      order.status = 'cancelled';
      order.cancelledAt = new Date();
      order.cancelReason = reason;
      order.timeline.push({ status: 'cancelled', at: new Date(), actorId: customerId, note: reason });
      await order.save({ session });
      return order;
    }

    assertTransition(order.status, 'cancelled');
    await cancelRiderAssignment(order, session);
    await releaseOrderReservation(order, session);
    order.status = 'cancelled';
    order.cancelledAt = new Date();
    order.cancelReason = reason;
    order.timeline.push({ status: 'cancelled', at: new Date(), actorId: customerId, note: reason });
    await order.save({ session });
    return order;
  });

  emitOrderEvent(io, updated, 'order:updated');
  return updated.toObject();
}

async function cancelRiderAssignment(order, session) {
  if (!order.riderAssignment) return;
  const assignment = await DeliveryAssignment.findOneAndUpdate({ _id: order.riderAssignment, active: true }, {
    $set: { active: false, state: 'cancelled' },
    $unset: { pickupCode: 1, deliveryCode: 1 },
  }, { session });
  const riderUser = assignment && await User.findOne({ role: 'rider', riderId: assignment.rider, active: true }).select('_id').session(session);
  if (riderUser) await Notification.create([{
    user: riderUser._id, order: order._id, title: 'Delivery assignment cancelled', body: order.orderNumber,
  }], { session });
  order.riderAssignment = null;
}

export async function collectCodPayment({ orderId, actorUser, receiptRef = '', io = null }) {
  const updated = await runInTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    assertStoreScope(actorUser, order.store);
    if (order.riderAssignment) throw new ApiError(409, 'RIDER_COLLECTION_REQUIRED', 'Record cash through the delivery assignment.');
    if (order.paymentMethod !== 'cod') {
      throw new ApiError(422, 'NOT_COD_ORDER', 'Only COD orders support manual payment collection.');
    }
    if (order.status === 'cancelled' || order.status === 'failed_delivery') {
      throw new ApiError(409, 'INVALID_ORDER_STATE', 'Cannot collect payment for a cancelled or failed order.');
    }
    if (order.paymentStatus === 'paid') {
      return order;
    }

    order.paymentStatus = 'paid';
    order.codCollection = {
      collectedAt: new Date(),
      collectedBy: actorUser.id,
      amountPaise: order.pricing.totalPaise,
      receiptRef: receiptRef || `COD-${order.orderNumber}`,
    };
    order.timeline.push({ status: order.status, at: new Date(), actorId: actorUser.id, note: 'COD payment collected' });
    await order.save({ session });

    await Payment.updateOne(
      { order: order._id, method: 'cod' },
      { $set: { status: 'captured' } },
      { session },
    );
    return order;
  });

  emitOrderEvent(io, updated, 'order:payment_updated');
  return updated.toObject();
}

export async function initiateRefund({ orderId, amountPaise, reason = '', idempotencyKey, actorUser, io = null }) {
  if (!idempotencyKey) {
    throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required for refunds.');
  }

  const existingRefund = await Refund.findOne({ order: orderId, idempotencyKey }).lean();
  if (existingRefund) {
    return { refund: existingRefund, deduplicated: true };
  }

  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  assertStoreScope(actorUser, order.store);

  if (order.paymentMethod !== 'upi') {
    throw new ApiError(422, 'REFUND_NOT_SUPPORTED', 'Online refunds apply only to UPI payments.');
  }

  const payment = await Payment.findOne({ order: order._id, method: 'upi' });
  if (!payment || payment.status !== 'captured' || !payment.gatewayPaymentId) {
    throw new ApiError(409, 'PAYMENT_NOT_CAPTURED', 'Cannot refund an uncaptured payment.');
  }

  const priorRefunds = await Refund.find({
    order: order._id,
    status: { $in: ['pending', 'processed'] },
  }).lean();
  const alreadyRefunded = priorRefunds.reduce((sum, r) => sum + r.amountPaise, 0);
  const refundAmount = amountPaise ?? (payment.amountPaise - alreadyRefunded);

  if (refundAmount <= 0 || alreadyRefunded + refundAmount > payment.amountPaise) {
    throw new ApiError(422, 'INVALID_REFUND_AMOUNT', 'Refund amount exceeds remaining captured amount.', {
      capturedPaise: payment.amountPaise,
      alreadyRefundedPaise: alreadyRefunded,
    });
  }

  const gwRefund = await createGatewayRefund({
    gatewayPaymentId: payment.gatewayPaymentId,
    amountPaise: refundAmount,
    notes: { orderId: String(order._id), reason },
  });

  const result = await runInTransaction(async (session) => {
    const refundStatus = gwRefund.status === 'processed' ? 'processed' : 'pending';
    const [refund] = await Refund.create([{
      order: order._id,
      payment: payment._id,
      amountPaise: refundAmount,
      reason,
      idempotencyKey,
      status: refundStatus,
      gatewayRefundId: gwRefund.id,
      initiatedBy: actorUser.id,
    }], { session });

    const totalRefunded = alreadyRefunded + refundAmount;
    if (refundStatus === 'processed') {
      order.paymentStatus = totalRefunded >= payment.amountPaise ? 'refunded' : 'partially_refunded';
      if (totalRefunded >= payment.amountPaise) {
        payment.status = 'refunded';
        await payment.save({ session });
      }
      await order.save({ session });
    }
    return refund;
  });

  emitOrderEvent(io, order, 'order:refund_updated');
  return { refund: result.toObject(), deduplicated: false };
}

export async function handleRazorpayWebhook({ rawBody, signature, eventIdHeader = '', io = null }) {
  if (!verifyRazorpayWebhook(rawBody, signature)) {
    throw new ApiError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed.');
  }

  const payload = JSON.parse(rawBody.toString('utf8'));
  const eventType = payload.event || 'unknown';
  const payloadHash = hashPayload(payload);
  const eventId = eventIdHeader || payload.id || `${eventType}:${payloadHash}`;

  const existingEvent = await WebhookEvent.findOne({ provider: 'razorpay', eventId }).lean();
  if (existingEvent) {
    return { status: 'duplicate', eventId, eventType };
  }

  let outcome = 'processed';
  let affectedOrder = null;

  await runInTransaction(async (session) => {
    await WebhookEvent.create([{
      provider: 'razorpay',
      eventId,
      eventType,
      payloadHash,
      status: 'processed',
    }], { session });

    if (eventType === 'payment.captured' || eventType === 'payment.authorized') {
      const entity = payload.payload?.payment?.entity;
      if (!entity?.order_id) {
        outcome = 'ignored';
        return;
      }
      const payment = await Payment.findOne({ gatewayOrderId: entity.order_id }).session(session);
      if (!payment) {
        outcome = 'ignored';
        return;
      }
      const order = await Order.findById(payment.order).session(session);
      if (!order) {
        outcome = 'ignored';
        return;
      }

      if (eventType === 'payment.authorized') {
        if (payment.status === 'pending') {
          payment.status = 'authorized';
          payment.gatewayPaymentId = entity.id;
          await payment.save({ session });
        } else {
          outcome = 'ignored';
        }
        return;
      }

      // payment.captured
      if (payment.status === 'captured' || payment.status === 'refunded') {
        outcome = 'ignored';
        return;
      }

      payment.status = 'captured';
      payment.gatewayPaymentId = entity.id;
      payment.reconciliationRequired = false;
      await payment.save({ session });

      if (order.status === 'awaiting_payment') {
        order.status = 'placed';
        order.paymentStatus = 'paid';
        order.reservationExpiresAt = null;
        order.timeline.push({ status: 'placed', at: new Date(), note: 'UPI payment captured via webhook' });
        await order.save({ session });
        affectedOrder = order;
      } else if (order.status === 'cancelled') {
        // Out-of-order: payment captured after order expired/cancelled -> flag for refund reconciliation
        order.paymentStatus = 'paid';
        payment.reconciliationRequired = true;
        await payment.save({ session });
        await order.save({ session });
        affectedOrder = order;
      } else {
        order.paymentStatus = 'paid';
        await order.save({ session });
        affectedOrder = order;
      }
    } else if (eventType === 'payment.failed') {
      const entity = payload.payload?.payment?.entity;
      const payment = entity?.order_id
        ? await Payment.findOne({ gatewayOrderId: entity.order_id }).session(session)
        : null;
      if (!payment) {
        outcome = 'ignored';
        return;
      }
      // Out-of-order guard: never regress a captured/refunded payment to failed
      if (payment.status === 'captured' || payment.status === 'refunded') {
        outcome = 'ignored';
        return;
      }
      payment.status = 'failed';
      payment.failureReason = entity.error_description || 'Payment failed';
      await payment.save({ session });

      const order = await Order.findById(payment.order).session(session);
      if (order && order.status === 'awaiting_payment') {
        await releaseOrderReservation(order, session);
        order.status = 'cancelled';
        order.paymentStatus = 'failed';
        order.cancelledAt = new Date();
        order.cancelReason = 'UPI payment failed';
        order.timeline.push({ status: 'cancelled', at: new Date(), note: 'UPI payment failed via webhook' });
        await order.save({ session });
        affectedOrder = order;
      }
    } else if (eventType === 'refund.processed' || eventType === 'refund.failed') {
      const entity = payload.payload?.refund?.entity;
      const refund = entity?.id
        ? await Refund.findOne({ gatewayRefundId: entity.id }).session(session)
        : null;
      if (!refund) {
        outcome = 'ignored';
        return;
      }
      if (refund.status === 'processed') {
        outcome = 'ignored';
        return;
      }
      refund.status = eventType === 'refund.processed' ? 'processed' : 'failed';
      await refund.save({ session });

      if (refund.status === 'processed') {
        const order = await Order.findById(refund.order).session(session);
        const payment = await Payment.findById(refund.payment).session(session);
        const processedRefunds = await Refund.find({ order: refund.order, status: 'processed' }).session(session);
        const totalRefunded = processedRefunds.reduce((sum, r) => sum + r.amountPaise, 0);
        if (order && payment) {
          order.paymentStatus = totalRefunded >= payment.amountPaise ? 'refunded' : 'partially_refunded';
          if (totalRefunded >= payment.amountPaise) {
            payment.status = 'refunded';
            await payment.save({ session });
          }
          await order.save({ session });
          affectedOrder = order;
        }
      }
    } else {
      outcome = 'ignored';
    }
  });

  if (affectedOrder) {
    emitOrderEvent(io, affectedOrder, 'order:updated');
  }

  return { status: outcome, eventId, eventType };
}

export async function expireAwaitingPaymentOrders(io = null, now = new Date()) {
  const expired = await Order.find({
    status: 'awaiting_payment',
    reservationExpiresAt: { $lte: now },
  }).select('_id').lean();

  let count = 0;
  for (const row of expired) {
    const cancelled = await runInTransaction(async (session) => {
      const order = await Order.findById(row._id).session(session);
      if (!order || order.status !== 'awaiting_payment') return null;
      await releaseOrderReservation(order, session);
      order.status = 'cancelled';
      order.cancelledAt = now;
      order.cancelReason = 'Payment reservation expired';
      order.timeline.push({ status: 'cancelled', at: now, note: 'Payment reservation expired' });
      await order.save({ session });
      return order;
    });
    if (cancelled) {
      count += 1;
      emitOrderEvent(io, cancelled, 'order:updated');
    }
  }
  return count;
}

export async function reconcilePendingPayments(io = null) {
  const staleCutoff = new Date(Date.now() - 2 * 60 * 1000);
  const candidates = await Payment.find({
    method: 'upi',
    status: { $in: ['pending', 'authorized'] },
    gatewayOrderId: { $ne: null },
    updatedAt: { $lte: staleCutoff },
  }).limit(25);

  let reconciled = 0;
  for (const payment of candidates) {
    try {
      const res = await fetchGatewayOrderPayments(payment.gatewayOrderId);
      const items = res?.items || [];
      const captured = items.find(p => p.status === 'captured');
      if (captured) {
        await runInTransaction(async (session) => {
          const p = await Payment.findById(payment._id).session(session);
          const order = await Order.findById(payment.order).session(session);
          if (!p || !order || p.status === 'captured') return;
          p.status = 'captured';
          p.gatewayPaymentId = captured.id;
          p.lastReconciledAt = new Date();
          if (order.status === 'awaiting_payment') {
            order.status = 'placed';
            order.paymentStatus = 'paid';
            order.reservationExpiresAt = null;
            order.timeline.push({ status: 'placed', at: new Date(), note: 'Reconciled captured UPI payment' });
          } else {
            order.paymentStatus = 'paid';
            if (terminalStatuses.includes(order.status)) {
              p.reconciliationRequired = true;
            }
          }
          await p.save({ session });
          await order.save({ session });
          emitOrderEvent(io, order, 'order:updated');
        });
        reconciled += 1;
      } else {
        await Payment.updateOne({ _id: payment._id }, { $set: { lastReconciledAt: new Date() } });
      }
    } catch {
      // Gateway errors during reconciliation are retried on next tick
    }
  }
  return reconciled;
}

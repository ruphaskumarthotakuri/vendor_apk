import { Server } from 'socket.io';
import { config } from '../config.js';
import mongoose from 'mongoose';
import { DeliveryAssignment } from '../models/delivery.js';
import { Order } from '../models/index.js';
import { activeTokenUser, verifyJwt } from './auth.js';

export function createRealtimeServer(httpServer, { prepareDb } = {}) {
  const io = new Server(httpServer, {
    cors: {
      origin: config.webOrigins,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token
        || socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');
      const claims = verifyJwt(token);
      if (!claims?.sub) return next(new Error('UNAUTHORIZED'));
      if (prepareDb) await prepareDb();
      const user = await activeTokenUser(claims);
      if (!user || !user.active) return next(new Error('UNAUTHORIZED'));
      socket.user = {
        id: String(user._id),
        role: user.role,
        riderId: user.riderId,
        sessionId: claims.sid,
        storeIds: (user.storeIds || []).map(String),
      };
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { id, role, storeIds } = socket.user;
    socket.join(`user:${id}`);
    if (role === 'rider' && socket.user.riderId) {
      socket.join(`rider:${socket.user.riderId}`);
      socket.join(`session:${socket.user.sessionId}`);
    }
    if (role === 'admin') {
      socket.join('admin');
    }
    for (const storeId of storeIds) {
      socket.join(`store:${storeId}`);
    }
    socket.on('order:subscribe', async (orderId) => {
      if (!mongoose.isObjectIdOrHexString(orderId)) return;
      try {
        const order = await Order.findById(orderId).select('customer store riderAssignment').lean();
        if (!order) return;
        const allowed = role === 'admin'
          || (role === 'customer' && String(order.customer) === id)
          || (['vendor', 'store_manager'].includes(role) && storeIds.includes(String(order.store)))
          || (role === 'rider' && socket.user.riderId && await DeliveryAssignment.exists({
            _id: order.riderAssignment, active: true, rider: socket.user.riderId, state: { $ne: 'offered' },
          }));
        if (allowed) socket.join(`order:${orderId}`);
      } catch {
        // Subscription failures leave the socket outside the order room.
      }
    });
  });

  return io;
}

export function emitOrderEvent(io, order, eventName = 'order:updated') {
  if (!io || !order) return;
  const payload = {
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    riderId: order.rider ? String(order.rider) : null,
    updatedAt: order.updatedAt || new Date(),
  };
  io.to([`user:${order.customer}`, `store:${order.store}`, 'admin']).emit(eventName, payload);
  if (order.rider && order.riderAssignment) io.to(`rider:${order.rider}`).emit('delivery:updated');
}

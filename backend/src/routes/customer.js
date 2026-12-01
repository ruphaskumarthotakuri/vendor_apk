import { Router } from 'express';
import { z } from 'zod';
import { ApiError, MAX_RADIUS, distanceMetres, isOpen } from '../domain.js';
import { requireAuth, requireRole, validate } from '../lib/auth.js';
import { Address, BusinessSettings, Cart, Category, CoverageRequest, Inventory, Notification, Order, Payment, Promotion, Rider, Store, SupportTicket, User } from '../models/index.js';
import { cancelCustomerOrder, placeOrder, quoteCart } from '../services/orderService.js';
import { viewHandoverCode } from '../services/delivery.js';
import { DeliveryAssignment, RiderDocument, RiderLocation } from '../models/delivery.js';
import { decryptRiderDocument } from './rider.js';

export function createCustomerRouter({ getIo }) {
  const router = Router();
  router.use(requireAuth, requireRole('customer'));

  const coordsSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

  // Addresses
  const addressSchema = z.object({
    label: z.string().max(60).optional().default('Home'),
    line1: z.string().min(3).max(240),
    landmark: z.string().max(160).optional().default(''),
    phone: z.string().trim().regex(/^\+?[0-9]{10,15}$/).optional(),
    instructions: z.string().trim().max(240).optional(),
    villageId: z.string().nullable().optional().default(null),
    coordinates: coordsSchema,
    isDefault: z.boolean().optional().default(false),
  });

  router.post('/addresses', validate(addressSchema), async (req, res, next) => {
    try {
      if (req.body.isDefault) {
        await Address.updateMany({ customer: req.user.id }, { $set: { isDefault: false } });
      }
      const address = await Address.create({
        customer: req.user.id,
        label: req.body.label,
        line1: req.body.line1,
        landmark: req.body.landmark,
        phone: req.body.phone,
        instructions: req.body.instructions,
        village: req.body.villageId || null,
        location: { type: 'Point', coordinates: req.body.coordinates },
        isDefault: req.body.isDefault,
      });
      res.status(201).json({ address });
    } catch (err) {
      next(err);
    }
  });

  router.get('/addresses', async (req, res, next) => {
    try {
      const addresses = await Address.find({ customer: req.user.id }).sort({ isDefault: -1, createdAt: -1 }).lean();
      res.json({ addresses });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/addresses/:id', validate(addressSchema.partial()), async (req, res, next) => {
    try {
      const address = await Address.findOne({ _id: req.params.id, customer: req.user.id });
      if (!address) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'Address not found.');
      if (req.body.isDefault) {
        await Address.updateMany({ customer: req.user.id }, { $set: { isDefault: false } });
      }
      Object.assign(address, {
        ...(req.body.label !== undefined ? { label: req.body.label } : {}),
        ...(req.body.line1 !== undefined ? { line1: req.body.line1 } : {}),
        ...(req.body.landmark !== undefined ? { landmark: req.body.landmark } : {}),
        ...(req.body.isDefault !== undefined ? { isDefault: req.body.isDefault } : {}),
        ...(req.body.coordinates ? { location: { type: 'Point', coordinates: req.body.coordinates } } : {}),
      });
      await address.save();
      res.json({ address });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/addresses/:id', async (req, res, next) => {
    try {
      const deleted = await Address.findOneAndDelete({ _id: req.params.id, customer: req.user.id });
      if (!deleted) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'Address not found.');
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Eligible Stores & Catalog
  router.get('/stores', async (req, res, next) => {
    try {
      let coords;
      if (req.query.addressId) {
        const addr = await Address.findOne({ _id: req.query.addressId, customer: req.user.id }).lean();
        if (!addr) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'Address not found.');
        coords = addr.location.coordinates;
      } else if (req.query.lng !== undefined && req.query.lat !== undefined) {
        const lng = Number(req.query.lng);
        const lat = Number(req.query.lat);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          throw new ApiError(400, 'INVALID_COORDINATES', 'Invalid lng/lat query parameters.');
        }
        coords = [lng, lat];
      } else {
        throw new ApiError(400, 'LOCATION_REQUIRED', 'Provide addressId or lng & lat.');
      }

      const stores = await Store.find({ active: true }).lean();
      const now = new Date();
      const eligible = stores
        .map((store) => {
          const dist = Math.round(distanceMetres(store.location.coordinates, coords));
          const effectiveRadius = Math.min(store.radiusMetres, MAX_RADIUS);
          return {
            ...store,
            distanceMetres: dist,
            effectiveRadiusMetres: effectiveRadius,
            open: isOpen(store.hours, now),
          };
        })
        .filter(s => s.distanceMetres <= s.effectiveRadiusMetres)
        .sort((a, b) => a.distanceMetres - b.distanceMetres);

      res.json({ stores: eligible });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stores/:storeId/products', async (req, res, next) => {
    try {
      const store = await Store.findOne({ _id: req.params.storeId, active: true }).lean();
      if (!store) throw new ApiError(404, 'STORE_NOT_FOUND', 'Store not found.');

      const q = String(req.query.q || '').trim().toLowerCase();
      const category = String(req.query.category || '').trim().toLowerCase();
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));

      const rows = await Inventory.find({ store: store._id, active: true })
        .populate('product')
        .lean();

      let products = rows
        .filter(r => r.product && r.product.active)
        .map(r => ({
          productId: String(r.product._id),
          sku: r.product.sku,
          name: r.product.name,
          nameTe: r.product.nameTe || '',
          aliases: r.product.aliases || [],
          category: r.product.category,
          unit: r.product.unit,
          description: r.product.description,
          imageUrl: r.product.imageUrl,
          mrpPaise: r.mrpPaise ?? r.product.mrpPaise,
          pricePaise: r.pricePaise ?? r.product.pricePaise,
          variants: r.product.variants || [],
          availableQty: r.availableQty,
          inStock: r.availableQty > 0,
        }));

      if (category && category !== 'all') {
        products = products.filter(p => p.category.toLowerCase() === category);
      }
      if (q) {
        products = products.filter(p =>
          p.name.toLowerCase().includes(q)
          || p.nameTe.toLowerCase().includes(q)
          || p.category.toLowerCase().includes(q)
          || p.sku.toLowerCase().includes(q)
          || p.aliases.some(a => a.toLowerCase().includes(q)));
      }

      const total = products.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const paged = products.slice((page - 1) * limit, page * limit);

      res.json({ storeId: String(store._id), products: paged, page, limit, total, totalPages });
    } catch (err) {
      next(err);
    }
  });

  // Home feed (location -> assigned store, ETA, promotions, categories, featured products)
  router.get('/home', async (req, res, next) => {
    try {
      let coords = null;
      if (req.query.addressId) {
        const addr = await Address.findOne({ _id: req.query.addressId, customer: req.user.id }).lean();
        if (addr) coords = addr.location.coordinates;
      } else if (req.query.lng !== undefined && req.query.lat !== undefined) {
        const lng = Number(req.query.lng);
        const lat = Number(req.query.lat);
        if (Number.isFinite(lng) && Number.isFinite(lat)) coords = [lng, lat];
      }

      const [stores, settings, categories, promotions] = await Promise.all([
        Store.find({ active: true }).lean(),
        BusinessSettings.findOne({ key: 'default' }).lean(),
        Category.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean(),
        Promotion.find({ active: true, startsAt: { $lte: new Date() }, endsAt: { $gte: new Date() } }).sort({ createdAt: -1 }).lean(),
      ]);

      let assignedStore = null;
      if (coords) {
        const now = new Date();
        const eligible = stores
          .map((store) => {
            const dist = Math.round(distanceMetres(store.location.coordinates, coords));
            const effectiveRadius = Math.min(store.radiusMetres, MAX_RADIUS);
            return { ...store, distanceMetres: dist, effectiveRadiusMetres: effectiveRadius, open: isOpen(store.hours, now) };
          })
          .filter(s => s.distanceMetres <= s.effectiveRadiusMetres)
          .sort((a, b) => a.distanceMetres - b.distanceMetres);
        assignedStore = eligible[0] || null;
      } else if (stores.length > 0) {
        const now = new Date();
        assignedStore = {
          ...stores[0],
          distanceMetres: 0,
          effectiveRadiusMetres: Math.min(stores[0].radiusMetres, MAX_RADIUS),
          open: isOpen(stores[0].hours, now),
        };
      }

      let products = [];
      if (assignedStore) {
        const rows = await Inventory.find({ store: assignedStore._id, active: true }).populate('product').limit(30).lean();
        products = rows
          .filter(r => r.product && r.product.active)
          .map(r => ({
            productId: String(r.product._id),
            sku: r.product.sku,
            name: r.product.name,
            nameTe: r.product.nameTe || '',
            aliases: r.product.aliases || [],
            category: r.product.category,
            unit: r.product.unit,
            description: r.product.description,
            imageUrl: r.product.imageUrl,
            mrpPaise: r.mrpPaise ?? r.product.mrpPaise,
            pricePaise: r.pricePaise ?? r.product.pricePaise,
            variants: r.product.variants || [],
            availableQty: r.availableQty,
            inStock: r.availableQty > 0,
          }));
      }

      res.json({
        serviceable: Boolean(assignedStore),
        estimatedDeliveryMinutes: settings?.estimatedDeliveryMinutes || 18,
        store: assignedStore,
        categories,
        promotions,
        products,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/categories', async (_req, res, next) => {
    try {
      const categories = await Category.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean();
      res.json({ categories });
    } catch (err) {
      next(err);
    }
  });

  router.get('/settings', async (_req, res, next) => {
    try {
      const settings = await BusinessSettings.findOne({ key: 'default' }).lean();
      res.json({ settings: { brandName: 'GramBasket', estimatedDeliveryMinutes: 18, ...settings, codEnabled: true, upiEnabled: false } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/coverage-requests', validate(z.object({
    villageName: z.string().min(2).max(120),
    landmark: z.string().max(160).optional().default(''),
    coordinates: coordsSchema,
  })), async (req, res, next) => {
    try {
      const request = await CoverageRequest.create({
        customer: req.user.id,
        phone: req.user.phone || '',
        villageName: req.body.villageName,
        landmark: req.body.landmark,
        location: { type: 'Point', coordinates: req.body.coordinates },
      });
      res.status(201).json({ request });
    } catch (err) {
      next(err);
    }
  });

  // Cart & Quote
  const cartSchema = z.object({
    storeId: z.string().min(1),
    addressId: z.string().min(1).nullable().optional(),
    couponCode: z.string().trim().max(40).nullable().optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      quantity: z.number().int().min(1).max(100),
    })).min(1),
  });

  router.get('/cart', async (req, res, next) => {
    try {
      const cart = await Cart.findOne({ customer: req.user.id }).lean();
      res.json({ cart: cart || { customer: req.user.id, store: null, address: null, couponCode: null, items: [] } });
    } catch (err) {
      next(err);
    }
  });

  router.put('/cart', validate(cartSchema), async (req, res, next) => {
    try {
      const cart = await Cart.findOneAndUpdate(
        { customer: req.user.id },
        {
          $set: {
            store: req.body.storeId,
            address: req.body.addressId || null,
            couponCode: req.body.couponCode ? req.body.couponCode.toUpperCase() : null,
            items: req.body.items.map(i => ({ product: i.productId, quantity: i.quantity })),
          },
        },
        { upsert: true, new: true },
      );
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/cart', async (req, res, next) => {
    try {
      await Cart.deleteOne({ customer: req.user.id });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  const quoteSchema = z.object({
    storeId: z.string().min(1).optional(),
    addressId: z.string().min(1).optional(),
    couponCode: z.string().trim().max(40).nullable().optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      quantity: z.number().int().min(1).max(100),
    })).optional(),
  });

  router.post('/cart/quote', validate(quoteSchema), async (req, res, next) => {
    try {
      const cart = await Cart.findOne({ customer: req.user.id }).lean();
      const storeId = req.body.storeId || cart?.store;
      const addressId = req.body.addressId || cart?.address;
      const couponCode = req.body.couponCode !== undefined ? req.body.couponCode : cart?.couponCode;
      const items = req.body.items || cart?.items?.map(i => ({ productId: i.product, quantity: i.quantity }));

      if (!storeId || !addressId || !items?.length) {
        throw new ApiError(400, 'INCOMPLETE_CART', 'storeId, addressId, and items are required to generate a quote.');
      }

      const quote = await quoteCart({
        customerId: req.user.id,
        storeId,
        addressId,
        couponCode,
        items,
      });
      res.json({ quote });
    } catch (err) {
      next(err);
    }
  });

  // Orders
  const createOrderSchema = z.object({
    storeId: z.string().min(1).optional(),
    addressId: z.string().min(1).optional(),
    couponCode: z.string().trim().max(40).nullable().optional(),
    paymentMethod: z.literal('cod').optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      quantity: z.number().int().min(1).max(100),
    })).optional(),
  });

  router.post('/orders', validate(createOrderSchema), async (req, res, next) => {
    try {
      const idempotencyKey = req.get('Idempotency-Key');
      const cart = await Cart.findOne({ customer: req.user.id }).lean();
      const storeId = req.body.storeId || cart?.store;
      const addressId = req.body.addressId || cart?.address;
      const couponCode = req.body.couponCode !== undefined ? req.body.couponCode : cart?.couponCode;
      const items = req.body.items || cart?.items?.map(i => ({ productId: i.product, quantity: i.quantity }));

      if (!storeId || !addressId || !items?.length) {
        throw new ApiError(400, 'INCOMPLETE_ORDER', 'storeId, addressId, and items are required.');
      }

      const result = await placeOrder({
        customerId: req.user.id,
        idempotencyKey,
        storeId,
        addressId,
        couponCode,
        items,
        io: getIo?.(),
      });
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders', async (req, res, next) => {
    try {
      const orders = await Order.find({ customer: req.user.id }).sort({ createdAt: -1 }).limit(50).lean();
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders/:id/delivery-code', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await viewHandoverCode(req.params.id, req.user, 'deliveryCode'));
  });

  router.get('/orders/:id/tracking', async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user.id, status: 'out_for_delivery' }).select('rider riderAssignment').lean();
    const active = order?.riderAssignment && await DeliveryAssignment.findOne({ _id: order.riderAssignment, active: true }).select('estimatedMinutes').lean();
    if (!active) throw new ApiError(404, 'TRACKING_UNAVAILABLE', 'Tracking is unavailable.');
    const [rider, location, photo] = await Promise.all([
      Rider.findById(order.rider).select('name phone').lean(),
      RiderLocation.findOne({ rider: order.rider, expiresAt: { $gt: new Date() } }).select('point capturedAt accuracy').lean(),
      RiderDocument.exists({ rider: order.rider, kind: 'photo' }),
    ]);
    res.set('Cache-Control', 'no-store').json({ rider, location, hasPhoto: Boolean(photo), estimatedMinutes: active.estimatedMinutes });
  });
  router.get('/orders/:id/tracking/photo', async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user.id, status: 'out_for_delivery' }).select('rider riderAssignment').lean();
    const active = order?.riderAssignment && await DeliveryAssignment.exists({ _id: order.riderAssignment, active: true });
    const photo = active && await RiderDocument.findOne({ rider: order.rider, kind: 'photo' }).select('+encrypted +iv +tag');
    if (!photo || !['image/jpeg', 'image/png'].includes(photo.mime)) throw new ApiError(404, 'PHOTO_UNAVAILABLE', 'Rider photo is unavailable.');
    res.set('Cache-Control', 'private, no-store').type(photo.mime).send(decryptRiderDocument(photo));
  });

  router.get('/orders/:id', async (req, res, next) => {
    try {
      const order = await Order.findOne({ _id: req.params.id, customer: req.user.id }).lean();
      if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      const payment = await Payment.findOne({ order: order._id }).lean();
      res.json({ order, payment });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/cancel', validate(z.object({
    reason: z.string().max(240).optional().default('Cancelled by customer'),
  })), async (req, res, next) => {
    try {
      const order = await cancelCustomerOrder({
        orderId: req.params.id,
        customerId: req.user.id,
        reason: req.body.reason,
        io: getIo?.(),
      });
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  // Push Notification Device Tokens
  router.post('/devices', validate(z.object({
    token: z.string().min(10).max(500),
    platform: z.enum(['android', 'ios', 'web', 'expo']).default('expo'),
  })), async (req, res, next) => {
    try {
      await User.updateOne(
        { _id: req.user.id },
        { $pull: { deviceTokens: { token: req.body.token } } },
      );
      await User.updateOne(
        { _id: req.user.id },
        { $push: { deviceTokens: { token: req.body.token, platform: req.body.platform, updatedAt: new Date() } } },
      );
      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/devices/:token', async (req, res, next) => {
    try {
      await User.updateOne(
        { _id: req.user.id },
        { $pull: { deviceTokens: { token: req.params.token } } },
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Favorites
  router.get('/favorites', async (req, res, next) => {
    try {
      const user = await User.findById(req.user.id).populate('favorites').lean();
      res.json({ favorites: user?.favorites || [] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/favorites/:productId', async (req, res, next) => {
    try {
      await User.updateOne({ _id: req.user.id }, { $addToSet: { favorites: req.params.productId } });
      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/favorites/:productId', async (req, res, next) => {
    try {
      await User.updateOne({ _id: req.user.id }, { $pull: { favorites: req.params.productId } });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Reorder and rating
  router.post('/orders/:id/reorder', async (req, res, next) => {
    try {
      const order = await Order.findOne({ _id: req.params.id, customer: req.user.id }).lean();
      if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      const cart = await Cart.findOneAndUpdate(
        { customer: req.user.id },
        {
          $set: {
            store: order.store,
            items: order.items.map(i => ({ product: i.product, quantity: i.quantity })),
          },
        },
        { upsert: true, new: true },
      );
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/rate', validate(z.object({
    score: z.number().int().min(1).max(5),
    comment: z.string().max(400).optional().default(''),
  })), async (req, res, next) => {
    try {
      const order = await Order.findOne({ _id: req.params.id, customer: req.user.id });
      if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.status !== 'delivered') {
        throw new ApiError(409, 'ORDER_NOT_DELIVERED', 'Only delivered orders can be rated.');
      }
      order.rating = { score: req.body.score, comment: req.body.comment, ratedAt: new Date() };
      await order.save();
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  // Support & Notifications
  router.get('/support', async (req, res, next) => {
    try {
      const tickets = await SupportTicket.find({ customer: req.user.id }).select('order subject message status createdAt updatedAt resolvedAt').sort({ createdAt: -1 }).lean();
      res.json({ tickets });
    } catch (err) {
      next(err);
    }
  });

  router.post('/support', validate(z.object({
    orderId: z.string().optional().nullable(),
    subject: z.string().min(3).max(160),
    message: z.string().min(5).max(1000),
  })), async (req, res, next) => {
    try {
      if (req.body.orderId && !await Order.exists({ _id: req.body.orderId, customer: req.user.id })) {
        throw new ApiError(400, 'ORDER_MISMATCH', 'Choose one of your own orders.');
      }
      const ticket = await SupportTicket.create({
        customer: req.user.id,
        order: req.body.orderId || null,
        subject: req.body.subject,
        message: req.body.message,
      });
      res.status(201).json({ ticket });
    } catch (err) {
      next(err);
    }
  });

  router.get('/notifications', async (req, res, next) => {
    try {
      const notifications = await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(50).lean();
      res.json({ notifications });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

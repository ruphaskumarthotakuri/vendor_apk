import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ApiError, canonicalRiderPhone, distanceMetres, MAX_RADIUS, riderPhoneAliases } from '../domain.js';
import { config } from '../config.js';
import { runInTransaction } from '../db.js';
import { assertStoreScope, hashPassword, requireAuth, requireRole, validate } from '../lib/auth.js';
import { dateRange, indiaDateRange, objectId, pinCode } from '../lib/vendorInput.js';
import { generateVendorSettlement } from '../services/vendorSettlement.js';
import {
  BusinessSettings,
  Category,
  Coupon,
  CoverageRequest,
  Inventory,
  Notification,
  Order,
  Product,
  ProductApprovalRequest,
  Promotion,
  Rider,
  Settlement,
  Store,
  SupportTicket,
  User,
  Vendor,
  VendorRegistration,
  Village,
} from '../models/index.js';
import {
  assignRider,
  collectCodPayment,
  transitionOrder,
} from '../services/orderService.js';

export function createAdminRouter({ getIo }) {
  const router = Router();
  router.use(requireAuth, requireRole('admin', 'store_manager'));

  const coordsSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

  // Villages
  const villageSchema = z.object({
    name: z.string().min(1).max(120),
    district: z.string().max(120).optional().default(''),
    state: z.string().max(120).optional().default(''),
    pinCode: pinCode.optional(),
    coordinates: coordsSchema,
    active: z.boolean().optional().default(true),
  });

  router.post('/villages', requireRole('admin'), validate(villageSchema), async (req, res, next) => {
    try {
      const village = await Village.create({
        name: req.body.name,
        district: req.body.district,
        state: req.body.state,
        pinCode: req.body.pinCode,
        center: { type: 'Point', coordinates: req.body.coordinates },
        active: req.body.active,
      });
      res.status(201).json({ village });
    } catch (err) {
      next(err);
    }
  });

  router.get('/villages', async (_req, res, next) => {
    try {
      const villages = await Village.find().sort({ name: 1 }).lean();
      res.json({ villages });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/villages/:id', requireRole('admin'), validate(villageSchema.partial()), async (req, res, next) => {
    try {
      const update = { ...req.body };
      if (update.coordinates) {
        update.center = { type: 'Point', coordinates: update.coordinates };
        delete update.coordinates;
      }
      const village = await Village.findByIdAndUpdate(req.params.id, update, { new: true });
      if (!village) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.');
      res.json({ village });
    } catch (err) {
      next(err);
    }
  });

  // Vendors
  const vendorSchema = z.object({
    name: z.string().min(1).max(120),
    contactName: z.string().max(120).optional().default(''),
    phone: z.string().min(10).max(20),
    email: z.string().email().optional().or(z.literal('')).default(''),
    commissionPercent: z.number().min(0).max(100).optional(),
    active: z.boolean().optional().default(true),
  });

  router.post('/vendors', requireRole('admin'), validate(vendorSchema), async (req, res, next) => {
    try {
      const vendor = await Vendor.create(req.body);
      res.status(201).json({ vendor });
    } catch (err) {
      next(err);
    }
  });

  router.get('/vendors', async (_req, res, next) => {
    try {
      const vendors = await Vendor.find().sort({ name: 1 }).lean();
      res.json({ vendors });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/vendors/:id', requireRole('admin'), validate(vendorSchema.partial()), async (req, res, next) => {
    try {
      const vendor = await Vendor.findByIdAndUpdate(req.params.id, req.body, { new: true });
      if (!vendor) throw new ApiError(404, 'VENDOR_NOT_FOUND', 'Vendor not found.');
      res.json({ vendor });
    } catch (err) {
      next(err);
    }
  });

  // Stores
  const storeSchema = z.object({
    villageId: z.string().min(1),
    vendorId: z.string().min(1),
    name: z.string().min(1).max(120),
    coordinates: coordsSchema,
    radiusMetres: z.number().int().min(100).max(MAX_RADIUS).default(3000),
    hours: z.array(z.object({
      weekday: z.number().int().min(0).max(6),
      start: z.number().int().min(0).max(1440),
      end: z.number().int().min(0).max(1440),
    })).optional(),
    deliveryPolicy: z.object({
      minimumPaise: z.number().int().min(0).default(0),
      deliveryPaise: z.number().int().min(0).default(2000),
      freeAbovePaise: z.number().int().min(0).nullable().default(null),
    }).optional(),
    maxActiveOrders: z.number().int().min(1).default(50),
    active: z.boolean().optional().default(true),
  });

  router.post('/stores', requireRole('admin'), validate(storeSchema), async (req, res, next) => {
    try {
      const [village, vendor] = await Promise.all([
        Village.findById(req.body.villageId),
        Vendor.findById(req.body.vendorId),
      ]);
      if (!village) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.');
      if (!vendor) throw new ApiError(404, 'VENDOR_NOT_FOUND', 'Vendor not found.');
      const store = await Store.create({
        village: village._id,
        vendor: vendor._id,
        name: req.body.name,
        location: { type: 'Point', coordinates: req.body.coordinates },
        radiusMetres: req.body.radiusMetres,
        ...(req.body.hours ? { hours: req.body.hours } : {}),
        ...(req.body.deliveryPolicy ? { deliveryPolicy: req.body.deliveryPolicy } : {}),
        maxActiveOrders: req.body.maxActiveOrders,
        active: req.body.active,
      });
      res.status(201).json({ store });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stores', async (req, res, next) => {
    try {
      const filter = req.user.role === 'store_manager' ? { _id: { $in: req.user.storeIds } } : {};
      const stores = await Store.find(filter).sort({ name: 1 }).lean();
      res.json({ stores });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/stores/:id', validate(storeSchema.partial()), async (req, res, next) => {
    try {
      assertStoreScope(req.user, req.params.id);
      const update = { ...req.body };
      if (update.coordinates) {
        update.location = { type: 'Point', coordinates: update.coordinates };
        delete update.coordinates;
      }
      if (update.villageId) {
        update.village = update.villageId;
        delete update.villageId;
      }
      if (update.vendorId) {
        update.vendor = update.vendorId;
        delete update.vendorId;
      }
      const store = await Store.findByIdAndUpdate(req.params.id, update, { new: true });
      if (!store) throw new ApiError(404, 'STORE_NOT_FOUND', 'Store not found.');
      res.json({ store });
    } catch (err) {
      next(err);
    }
  });

  // Products
  const productSchema = z.object({
    sku: z.string().min(1).max(64),
    name: z.string().min(1).max(160),
    nameTe: z.string().max(160).optional().default(''),
    aliases: z.array(z.string()).optional().default([]),
    category: z.string().max(80).optional().default('general'),
    unit: z.string().max(40).optional().default('1 unit'),
    description: z.string().max(500).optional().default(''),
    imageUrl: z.string().max(500).optional().default(''),
    mrpPaise: z.number().int().min(1),
    pricePaise: z.number().int().min(1),
    variants: z.array(z.object({
      label: z.string().min(1),
      sku: z.string().min(1),
      mrpPaise: z.number().int().min(1),
      pricePaise: z.number().int().min(1),
    })).optional().default([]),
    active: z.boolean().optional().default(true),
  });

  router.post('/products', requireRole('admin'), validate(productSchema), async (req, res, next) => {
    try {
      const product = await Product.create(req.body);
      res.status(201).json({ product });
    } catch (err) {
      next(err);
    }
  });

  router.get('/products', async (_req, res, next) => {
    try {
      const products = await Product.find().sort({ name: 1 }).lean();
      res.json({ products });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/products/:id', requireRole('admin'), validate(productSchema.partial()), async (req, res, next) => {
    try {
      const product = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true });
      if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      res.json({ product });
    } catch (err) {
      next(err);
    }
  });

  // Inventory
  const inventorySchema = z.object({
    availableQty: z.number().int().min(0),
    pricePaise: z.number().int().min(1).optional(),
    mrpPaise: z.number().int().min(1).optional(),
    active: z.boolean().optional().default(true),
  });

  router.put('/stores/:storeId/inventory/:productId', validate(inventorySchema), async (req, res, next) => {
    try {
      assertStoreScope(req.user, req.params.storeId);
      const [store, product] = await Promise.all([
        Store.findById(req.params.storeId),
        Product.findById(req.params.productId),
      ]);
      if (!store) throw new ApiError(404, 'STORE_NOT_FOUND', 'Store not found.');
      if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

      const inventory = await Inventory.findOneAndUpdate(
        { store: store._id, product: product._id },
        { $set: { ...req.body, store: store._id, product: product._id } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      res.json({ inventory });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stores/:storeId/inventory', async (req, res, next) => {
    try {
      assertStoreScope(req.user, req.params.storeId);
      const items = await Inventory.find({ store: req.params.storeId }).populate('product').lean();
      res.json({ inventory: items });
    } catch (err) {
      next(err);
    }
  });

  // Coupons
  const couponSchema = z.object({
    code: z.string().min(2).max(40),
    type: z.enum(['fixed', 'percent', 'delivery']),
    value: z.number().int().min(0),
    minimumPaise: z.number().int().min(0).default(0),
    maximumPaise: z.number().int().min(0).nullable().default(null),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    firstOrder: z.boolean().default(false),
    villageIds: z.array(z.string()).default([]),
    active: z.boolean().default(true),
  });

  router.post('/coupons', requireRole('admin'), validate(couponSchema), async (req, res, next) => {
    try {
      const coupon = await Coupon.create(req.body);
      res.status(201).json({ coupon });
    } catch (err) {
      next(err);
    }
  });

  router.get('/coupons', async (_req, res, next) => {
    try {
      const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
      res.json({ coupons });
    } catch (err) {
      next(err);
    }
  });

  // Riders
  const riderSchema = z.object({
    name: z.string().min(1).max(120),
    phone: z.string().trim().transform(value => value.replace(/[ ()-]/g, ''))
      .pipe(z.string().regex(/^\+?[0-9]{10,15}$/)).transform(canonicalRiderPhone),
    villageId: z.string().min(1),
    storeId: z.string().nullable().optional().default(null),
    active: z.boolean().optional().default(true),
    available: z.boolean().optional().default(true),
  });

  router.post('/riders', requireRole('admin'), validate(riderSchema), async (req, res, next) => {
    try {
      const village = await Village.findById(req.body.villageId);
      if (!village) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'Village not found.');
      if (await Rider.existsForPhone(req.body.phone)) {
        throw new ApiError(409, 'RIDER_PHONE_IN_USE', 'This phone number is already registered to a rider.');
      }
      const rider = await Rider.create({
        name: req.body.name,
        phone: req.body.phone,
        village: village._id,
        store: req.body.storeId || null,
        active: req.body.active,
        available: req.body.available,
      });
      res.status(201).json({ rider });
    } catch (err) {
      next(err);
    }
  });

  router.get('/riders', async (req, res, next) => {
    try {
      const filter = req.query.villageId ? { village: req.query.villageId } : {};
      const riders = await Rider.find(filter).sort({ name: 1 }).lean();
      res.json({ riders });
    } catch (err) {
      next(err);
    }
  });

  // Orders & Fulfillment
  router.get('/orders', async (req, res, next) => {
    try {
      const filter = {};
      if (req.user.role === 'store_manager') {
        filter.store = { $in: req.user.storeIds };
      } else if (req.query.storeId) {
        filter.store = req.query.storeId;
      }
      if (req.query.status) {
        filter.status = req.query.status;
      }
      const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(100).lean();
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders/:id', async (req, res, next) => {
    try {
      const order = await Order.findById(req.params.id).lean();
      if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      assertStoreScope(req.user, order.store);
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/assign-rider', validate(z.object({ riderId: z.string().min(1) })), async (req, res, next) => {
    try {
      const order = await assignRider({
        orderId: req.params.id,
        riderId: req.body.riderId,
        actorUser: req.user,
        io: getIo?.(),
      });
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/transition', validate(z.object({
    status: z.string().min(1),
    note: z.string().max(300).optional().default(''),
  })), async (req, res, next) => {
    try {
      const order = await transitionOrder({
        orderId: req.params.id,
        nextStatus: req.body.status,
        note: req.body.note,
        actorUser: req.user,
        io: getIo?.(),
      });
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/collect-payment', validate(z.object({
    receiptRef: z.string().max(120).optional().default(''),
  })), async (req, res, next) => {
    try {
      const order = await collectCodPayment({
        orderId: req.params.id,
        actorUser: req.user,
        receiptRef: req.body.receiptRef,
        io: getIo?.(),
      });
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  // Dashboard
  router.get('/dashboard', async (req, res, next) => {
    try {
      const storeFilter = req.user.role === 'store_manager' ? { store: { $in: req.user.storeIds } } : {};
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const [
        todayOrders,
        pendingOrders,
        activeStores,
        activeRiders,
        lowStockCount,
        recentOrders,
      ] = await Promise.all([
        Order.find({ ...storeFilter, createdAt: { $gte: startOfDay }, status: { $ne: 'cancelled' } }).select('pricing.totalPaise').lean(),
        Order.countDocuments({ ...storeFilter, status: { $in: ['placed', 'confirmed', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'out_for_delivery'] } }),
        Store.countDocuments(req.user.role === 'store_manager' ? { _id: { $in: req.user.storeIds }, active: true } : { active: true }),
        Rider.countDocuments({ active: true }),
        Inventory.countDocuments({ ...(req.user.role === 'store_manager' ? { store: { $in: req.user.storeIds } } : {}), availableQty: { $lte: 5 }, active: true }),
        Order.find(storeFilter).sort({ createdAt: -1 }).limit(10).lean(),
      ]);

      const revenueTodayPaise = todayOrders.reduce((sum, o) => sum + (o.pricing?.totalPaise || 0), 0);
      res.json({
        metrics: {
          ordersToday: todayOrders.length,
          revenueTodayPaise,
          pendingOrders,
          activeStores,
          activeRiders,
          lowStockCount,
        },
        recentOrders,
      });
    } catch (err) {
      next(err);
    }
  });

  // Global Inventory View
  router.get('/inventory', async (req, res, next) => {
    try {
      const filter = {};
      if (req.user.role === 'store_manager') {
        filter.store = { $in: req.user.storeIds };
      } else if (req.query.storeId) {
        filter.store = req.query.storeId;
      }
      const inventory = await Inventory.find(filter).populate('product').populate('store', 'name').lean();
      res.json({ inventory });
    } catch (err) {
      next(err);
    }
  });

  // CSV Product Import
  router.post('/products/import', requireRole('admin'), validate(z.object({
    csv: z.string().min(1),
  })), async (req, res, next) => {
    try {
      const lines = req.body.csv.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) throw new ApiError(400, 'INVALID_CSV', 'CSV must include header and at least one row.');
      const headers = lines[0].split(',').map(h => h.trim());
      let imported = 0;
      for (const line of lines.slice(1)) {
        const cols = line.split(',').map(c => c.trim());
        const row = Object.fromEntries(headers.map((h, idx) => [h, cols[idx] ?? '']));
        if (!row.sku || !row.name) continue;
        const mrpPaise = Math.max(100, Number(row.mrpPaise) || 1000);
        const pricePaise = Math.max(100, Number(row.pricePaise) || mrpPaise);
        await Product.findOneAndUpdate(
          { sku: row.sku },
          {
            $set: {
              name: row.name,
              nameTe: row.nameTe || '',
              category: row.category || 'general',
              unit: row.unit || '1 unit',
              imageUrl: row.imageUrl || '/assets/products/rice.svg',
              mrpPaise,
              pricePaise,
              aliases: row.aliases ? row.aliases.split('|').map(s => s.trim()).filter(Boolean) : [],
              active: true,
            },
          },
          { upsert: true, new: true },
        );
        imported += 1;
      }
      res.json({ imported });
    } catch (err) {
      next(err);
    }
  });

  // Categories
  const categorySchema = z.object({
    name: z.string().min(1).max(80),
    nameTe: z.string().max(80).optional().default(''),
    slug: z.string().min(1).max(80),
    imageUrl: z.string().max(500).optional().default(''),
    sortOrder: z.number().int().optional().default(0),
    active: z.boolean().optional().default(true),
  });

  router.get('/categories', async (_req, res, next) => {
    try {
      const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
      res.json({ categories });
    } catch (err) {
      next(err);
    }
  });

  router.post('/categories', requireRole('admin'), validate(categorySchema), async (req, res, next) => {
    try {
      const category = await Category.create(req.body);
      res.status(201).json({ category });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/categories/:id', requireRole('admin'), validate(categorySchema.partial()), async (req, res, next) => {
    try {
      const category = await Category.findByIdAndUpdate(req.params.id, req.body, { new: true });
      if (!category) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
      res.json({ category });
    } catch (err) {
      next(err);
    }
  });

  // Promotions
  const promotionSchema = z.object({
    title: z.string().min(1).max(120),
    titleTe: z.string().max(120).optional().default(''),
    subtitle: z.string().max(240).optional().default(''),
    badge: z.string().max(40).optional().default(''),
    imageUrl: z.string().max(500).optional().default(''),
    couponCode: z.string().max(40).optional().default(''),
    villageIds: z.array(z.string()).optional().default([]),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional(),
    active: z.boolean().optional().default(true),
  });

  router.get('/promotions', async (_req, res, next) => {
    try {
      const promotions = await Promotion.find().sort({ createdAt: -1 }).lean();
      res.json({ promotions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/promotions', requireRole('admin'), validate(promotionSchema), async (req, res, next) => {
    try {
      const promotion = await Promotion.create(req.body);
      res.status(201).json({ promotion });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/promotions/:id', requireRole('admin'), validate(promotionSchema.partial()), async (req, res, next) => {
    try {
      const promotion = await Promotion.findByIdAndUpdate(req.params.id, req.body, { new: true });
      if (!promotion) throw new ApiError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
      res.json({ promotion });
    } catch (err) {
      next(err);
    }
  });

  // Customers
  router.get('/customers', async (_req, res, next) => {
    try {
      const customers = await User.find({ role: 'customer' }).sort({ createdAt: -1 }).limit(100).lean();
      const orderStats = await Order.aggregate([
        { $group: { _id: '$customer', orderCount: { $sum: 1 }, totalPaise: { $sum: '$pricing.totalPaise' } } },
      ]);
      const statMap = new Map(orderStats.map(s => [String(s._id), s]));
      res.json({
        customers: customers.map(c => ({
          ...c,
          orderCount: statMap.get(String(c._id))?.orderCount || 0,
          totalPaise: statMap.get(String(c._id))?.totalPaise || 0,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // Support Tickets & Coverage Requests
  router.get('/support', async (_req, res, next) => {
    try {
      const tickets = await SupportTicket.find().populate('customer', 'email phone name').sort({ createdAt: -1 }).limit(100).lean();
      res.json({ tickets });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/support/:id', validate(z.object({
    status: z.enum(['open', 'in_progress', 'resolved']).optional(),
    adminNote: z.string().max(500).optional(),
  })), async (req, res, next) => {
    try {
      const update = { ...req.body };
      if (update.status === 'resolved') update.resolvedAt = new Date();
      const ticket = await SupportTicket.findByIdAndUpdate(req.params.id, update, { new: true });
      if (!ticket) throw new ApiError(404, 'TICKET_NOT_FOUND', 'Support ticket not found.');
      res.json({ ticket });
    } catch (err) {
      next(err);
    }
  });

  router.get('/coverage-requests', async (_req, res, next) => {
    try {
      const requests = await CoverageRequest.find().sort({ createdAt: -1 }).limit(100).lean();
      res.json({ requests });
    } catch (err) {
      next(err);
    }
  });

  // Staff Permissions (admin only)
  router.get('/staff', requireRole('admin'), async (_req, res, next) => {
    try {
      const staff = await User.find({ role: { $in: ['admin', 'store_manager'] } }).sort({ createdAt: -1 }).lean();
      res.json({ staff });
    } catch (err) {
      next(err);
    }
  });

  router.post('/staff', requireRole('admin'), validate(z.object({
    name: z.string().min(1).max(120),
    email: z.string().email(),
    password: z.string().min(6),
    role: z.enum(['admin', 'store_manager']),
    storeIds: z.array(z.string()).optional().default([]),
  })), async (req, res, next) => {
    try {
      const staff = await User.create({
        name: req.body.name,
        email: req.body.email.toLowerCase(),
        passwordHash: hashPassword(req.body.password),
        role: req.body.role,
        storeIds: req.body.storeIds,
        active: true,
      });
      res.status(201).json({ staff: { _id: staff._id, name: staff.name, email: staff.email, role: staff.role, storeIds: staff.storeIds, active: staff.active } });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/staff/:id', requireRole('admin'), validate(z.object({
    role: z.enum(['admin', 'store_manager']).optional(),
    storeIds: z.array(z.string()).optional(),
    active: z.boolean().optional(),
  })), async (req, res, next) => {
    try {
      const staff = await User.findByIdAndUpdate(req.params.id, req.body, { new: true });
      if (!staff) throw new ApiError(404, 'STAFF_NOT_FOUND', 'Staff user not found.');
      res.json({ staff });
    } catch (err) {
      next(err);
    }
  });

  // Reports
  router.get('/reports', async (req, res, next) => {
    try {
      const match = {};
      if (req.user.role === 'store_manager') {
        match.store = { $in: req.user.storeIds };
      }
      const [byStatus, byPaymentMethod] = await Promise.all([
        Order.aggregate([
          { $match: match },
          { $group: { _id: '$status', count: { $sum: 1 }, totalPaise: { $sum: '$pricing.totalPaise' } } },
        ]),
        Order.aggregate([
          { $match: { ...match, status: { $ne: 'cancelled' } } },
          { $group: { _id: '$paymentMethod', count: { $sum: 1 }, totalPaise: { $sum: '$pricing.totalPaise' } } },
        ]),
      ]);
      res.json({ byStatus, byPaymentMethod });
    } catch (err) {
      next(err);
    }
  });

  // Business Settings
  router.get('/settings', async (_req, res, next) => {
    try {
      const settings = await BusinessSettings.findOneAndUpdate(
        { key: 'default' },
        { $setOnInsert: { key: 'default' } },
        { upsert: true, new: true },
      ).lean();
      res.json({ settings: { ...settings, codEnabled: true, upiEnabled: false } });
    } catch (err) {
      next(err);
    }
  });

  router.put('/settings', requireRole('admin'), validate(z.object({
    brandName: z.string().min(1).max(80).optional(),
    supportPhone: z.string().max(40).optional(),
    supportEmail: z.string().email().optional(),
    defaultDeliveryPaise: z.number().int().min(0).optional(),
    defaultMinimumPaise: z.number().int().min(0).optional(),
    defaultFreeAbovePaise: z.number().int().min(0).optional(),
    maxRadiusMetres: z.number().int().min(100).max(3000).optional(),
    estimatedDeliveryMinutes: z.number().int().min(5).max(120).optional(),
  })), async (req, res, next) => {
    try {
      const settings = await BusinessSettings.findOneAndUpdate(
        { key: 'default' },
        { $set: req.body },
        { upsert: true, new: true },
      ).lean();
      res.json({ settings: { ...settings, codEnabled: true, upiEnabled: false } });
    } catch (err) {
      next(err);
    }
  });

  // Vendor Registrations
  router.get('/vendor-registrations', requireRole('admin'), async (req, res, next) => {
    try {
      const filter = req.query.status ? { status: req.query.status } : {};
      const items = await VendorRegistration.find(filter).sort({ createdAt: -1 }).lean();
      res.json({ items });
    } catch (err) { next(err); }
  });

  router.post('/vendor-registrations/:id/approve', requireRole('admin'), validate(z.object({
    villageId: objectId.optional(), email: z.string().trim().toLowerCase().email().optional(),
  })), async (req, res) => {
    const result = await runInTransaction(async session => {
      const reg = await VendorRegistration.findById(req.params.id).select('+passwordHash').session(session);
      if (!reg) throw new ApiError(404, 'NOT_FOUND', 'Registration not found.');
      if (reg.status === 'approved') return { vendorId: reg.approvedVendorId };
      if (reg.status !== 'pending') throw new ApiError(409, 'REGISTRATION_CLOSED', 'This application is closed.');

      const email = z.string().email().safeParse(reg.email).success ? reg.email : req.body.email;
      if (!z.string().email().safeParse(email).success) throw new ApiError(400, 'EMAIL_REQUIRED', 'A valid vendor email is required.');
      const village = await Village.findOne({ _id: req.body.villageId || reg.village, active: true }).session(session);
      if (!village) throw new ApiError(400, 'VILLAGE_REQUIRED', 'Choose the correct active village.');
      const shopCoords = reg.coordinates?.length === 2 ? reg.coordinates : village.center.coordinates;
      if (distanceMetres(shopCoords, village.center.coordinates) > MAX_RADIUS) {
        throw new ApiError(400, 'VILLAGE_MISMATCH', 'The shop coordinates are outside the selected village.');
      }
      const identity = { $or: [{ email }, { phone: { $in: riderPhoneAliases(reg.phone) } }] };
      if (await User.exists(identity).session(session)) {
        throw new ApiError(409, 'ACCOUNT_EXISTS', 'The vendor email or phone is already tied to another account.');
      }

      const [vendor] = await Vendor.create([{ name: reg.shopName, contactName: reg.ownerName, phone: reg.phone,
        email, registrationStatus: 'approved', bankDetails: reg.bankDetails }], { session });
      const [store] = await Store.create([{ village: village._id, vendor: vendor._id, name: reg.shopName,
        location: { type: 'Point', coordinates: shopCoords }, radiusMetres: MAX_RADIUS }], { session });
      const [user] = await User.create([{ role: 'vendor', name: reg.ownerName, phone: reg.phone, email,
        vendorId: vendor._id, storeIds: [store._id], passwordHash: reg.passwordHash }], { session });

      vendor.ownerId = user._id;
      await vendor.save({ session });
      reg.status = 'approved';
      reg.email = email;
      reg.village = village._id;
      reg.villageName = village.name;
      reg.approvedVendorId = vendor._id;
      reg.approvedUserId = user._id;
      reg.passwordHash = undefined;
      await reg.save({ session });

      return { vendorId: vendor._id, storeId: store._id };
    });
    res.json({ ok: true, ...result });
  });

  router.post('/vendors/:id/password-reset', requireRole('admin'), async (req, res) => {
    const token = randomBytes(32).toString('hex');
    const vendorResetExpiresAt = new Date(Date.now() + 60 * 60_000);
    const user = await User.findOneAndUpdate({ vendorId: req.params.id, role: 'vendor', active: true }, {
      $set: { vendorResetHash: createHash('sha256').update(token).digest('hex'), vendorResetExpiresAt },
    });
    if (!user) throw new ApiError(404, 'VENDOR_ACCOUNT_NOT_FOUND', 'No active sign-in account for this vendor.');
    const link = new URL(config.vendorOrigin);
    link.hash = 'reset=' + token;
    res.set('Cache-Control', 'no-store').json({ resetUrl: link.toString(), expiresAt: vendorResetExpiresAt });
  });

  router.post('/vendor-registrations/:id/reject', requireRole('admin'), validate(z.object({ reason: z.string().trim().min(1).max(400) })), async (req, res, next) => {
    try {
      const reg = await VendorRegistration.findOneAndUpdate(
        { _id: req.params.id, status: 'pending' },
        { $set: { status: 'rejected', rejectionReason: req.body.reason }, $unset: { passwordHash: 1 } },
        { returnDocument: 'after' },
      );
      if (!reg) throw new ApiError(409, 'REGISTRATION_CLOSED', 'No pending application was found.');
      res.json({ ok: true, registration: reg });
    } catch (err) { next(err); }
  });

  // Product Approval Requests
  router.get('/product-approval-requests', requireRole('admin'), async (req, res, next) => {
    try {
      const filter = req.query.status ? { status: req.query.status } : {};
      const items = await ProductApprovalRequest.find(filter).populate('vendorId', 'name').populate('storeId', 'name').sort({ createdAt: -1 }).lean();
      res.json({ items });
    } catch (err) { next(err); }
  });

  router.post('/product-approval-requests/:id/approve', requireRole('admin'), async (req, res, next) => {
    try {
      const request = await ProductApprovalRequest.findById(req.params.id);
      if (!request) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
      if (request.status === 'approved') return res.json({ ok: true, request });

      const p = request.product;
      const product = await Product.create({
        sku: p.sku || `SKU-${Date.now().toString().slice(-6)}`,
        name: p.name,
        nameTe: p.nameTe || '',
        aliases: p.aliases || [],
        category: p.category || 'general',
        unit: p.unit || '1 unit',
        description: p.description || '',
        imageUrl: p.imageUrl || '/assets/products/rice.svg',
        mrpPaise: p.mrpPaise,
        pricePaise: p.pricePaise,
        active: true,
      });

      await Inventory.findOneAndUpdate(
        { store: request.storeId, product: product._id },
        { $setOnInsert: { availableQty: 0, pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, active: true } },
        { upsert: true },
      );

      request.status = 'approved';
      request.approvedProductId = product._id;
      request.adminNote = req.body?.note || 'Approved';
      await request.save();

      await Notification.create({
        user: request.submittedBy,
        title: 'Product Approved',
        body: `${p.name} has been approved and added to your store.`,
        status: 'sent',
        sentAt: new Date(),
      });

      res.json({ ok: true, request, product });
    } catch (err) { next(err); }
  });

  router.post('/product-approval-requests/:id/reject', requireRole('admin'), async (req, res, next) => {
    try {
      const request = await ProductApprovalRequest.findByIdAndUpdate(
        req.params.id,
        { status: 'rejected', adminNote: req.body?.note || 'Rejected by admin' },
        { new: true },
      );
      if (!request) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
      res.json({ ok: true, request });
    } catch (err) { next(err); }
  });

  // Settlements
  router.get('/settlements', requireRole('admin'), async (_req, res, next) => {
    try {
      const items = await Settlement.find({}).populate('vendor', 'name').populate('store', 'name').sort({ createdAt: -1 }).lean();
      res.json({ items });
    } catch (err) { next(err); }
  });

  router.post('/settlements', requireRole('admin'), validate(z.object({ storeId: objectId, from: z.iso.date(), to: z.iso.date() })
    .refine(({ from, to }) => dateRange.safeParse({ from, to }).success && Date.parse(to) - Date.parse(from) < 31 * 86_400_000,
      'Select a period of up to 31 days.')), async (req, res) => {
    const settlement = await generateVendorSettlement(req.body.storeId, indiaDateRange(req.body));
    res.status(201).json({ settlement });
  });

  router.post('/settlements/:id/mark-paid', requireRole('admin'), validate(z.object({ transactionRef: z.string().trim().min(1).max(120) })), async (req, res, next) => {
    try {
      const settlement = await Settlement.findOneAndUpdate(
        { _id: req.params.id, status: { $ne: 'paid' } },
        { status: 'paid', paidAt: new Date(), transactionRef: req.body.transactionRef },
        { returnDocument: 'after' },
      );
      if (!settlement) {
        const existing = await Settlement.findById(req.params.id);
        if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Settlement not found.');
        if (existing.transactionRef === req.body.transactionRef) return res.json({ ok: true, settlement: existing });
        throw new ApiError(409, 'SETTLEMENT_PAID', 'This settlement is already marked paid.');
      }
      res.json({ ok: true, settlement });
    } catch (err) { next(err); }
  });

  return router;
}

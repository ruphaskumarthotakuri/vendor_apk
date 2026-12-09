import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ApiError, canonicalRiderPhone, distanceMetres, MAX_RADIUS, riderPhoneAliases } from '../domain.js';
import { config } from '../config.js';
import { runInTransaction } from '../db.js';
import { requireAuth, requireRole, validate } from '../lib/auth.js';
import { dateRange, escapeSearch, indiaDateRange, objectId, orderFilters, pagination, pinCode, registration } from '../lib/vendorInput.js';
import { registerVendor } from './vendor.js';
import { generateVendorSettlement } from '../services/vendorSettlement.js';
import { overdueOrderFilter, orderAlerts, codReconciliation, previewProductImport } from '../services/adminOperations.js';
import {
  BusinessSettings,
  AdminAudit,
  Category,
  Coupon,
  CoverageRequest,
  Inventory,
  InventoryLog,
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

const adminAudit = (req, action, target, summary, session = null) => AdminAudit.create([
  { actor: req.user.id, action, target: String(target ?? ''), summary },
], { session });

export function createAdminRouter({ getIo }) {
  const router = Router();
  router.use(requireAuth, requireRole('admin'));

  router.get('/audit', validate(pagination(25), 'query'), async (_req, res) => {
    const { q, page, limit } = res.locals.validatedQuery;
    const term = new RegExp(escapeSearch(q), 'i');
    const filter = q ? { $or: [{ action: term }, { summary: term }, { target: term }] } : {};
    const [events, total] = await Promise.all([AdminAudit.find(filter).populate('actor', 'name email')
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), AdminAudit.countDocuments(filter)]);
    res.json({ events, total });
  });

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
      const stores = await Store.find().sort({ name: 1 }).lean();
      res.json({ stores });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/stores/:id', validate(storeSchema.partial()), async (req, res, next) => {
    try {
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
      if (req.body.pricePaise > req.body.mrpPaise) throw new ApiError(400, 'INVALID_PRICE', 'Selling price cannot exceed MRP.');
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

  const storeProduct = z.object({
    storeId: objectId,
    name: z.string().trim().min(1).max(120).optional(),
    pricePaise: z.number().int().min(1).max(100_000_000),
    availableQty: z.number().int().min(0).max(1_000_000),
    imageUrl: z.string().trim().max(500).refine(value => !value || /^\/assets\/[^/]/.test(value) ||
      /^https?:\/\//i.test(value) && URL.canParse(value), 'Use an HTTP or HTTPS image URL.'),
  });

  router.post('/products/store-listing', validate(storeProduct.refine(value => !!value.imageUrl, { path: ['imageUrl'], message: 'Add an image.' })), async (req, res) => {
    const { storeId, pricePaise, availableQty, imageUrl, name } = req.body;
    const product = await runInTransaction(async session => {
      if (!await Store.exists({ _id: storeId }).session(session)) throw new ApiError(404, 'STORE_NOT_FOUND', 'Store not found.');
      const reference = randomBytes(8).toString('hex').toUpperCase();
      const [row] = await Product.create([{ sku: `PRODUCT-${reference}`, name: name ?? `Product ${reference}`, imageUrl, pricePaise, mrpPaise: pricePaise }], { session });
      await Inventory.create([{ store: storeId, product: row._id, pricePaise, mrpPaise: pricePaise, availableQty }], { session });
      await adminAudit(req, 'product.create', row._id, `Added product with ${availableQty} units at ${pricePaise} paise`, session);
      return row;
    });
    res.status(201).json({ product });
  });

  router.patch('/products/:id/store-listing', validate(storeProduct.extend({ expectedQty: z.number().int().min(0) })), async (req, res) => {
    const { storeId, pricePaise, availableQty, expectedQty, imageUrl, name } = req.body;
    await runInTransaction(async session => {
      const product = await Product.findById(req.params.id).session(session);
      if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      if (!await Store.exists({ _id: storeId }).session(session)) throw new ApiError(404, 'STORE_NOT_FOUND', 'Store not found.');
      const existing = await Inventory.findOne({ store: storeId, product: product._id }).session(session);
      const before = existing?.availableQty ?? 0;
      const previousPrice = existing?.pricePaise ?? product.pricePaise;
      if (availableQty !== expectedQty && before !== expectedQty) throw new ApiError(409, 'STOCK_CHANGED', 'Stock changed. Refresh and try again.');
      const inventory = existing ?? new Inventory({ store: storeId, product: product._id });
      if (availableQty !== expectedQty) inventory.availableQty = availableQty;
      if (!existing || pricePaise !== previousPrice) {
        inventory.pricePaise = pricePaise;
        inventory.mrpPaise = Math.max(pricePaise, inventory.mrpPaise ?? product.mrpPaise);
      }
      await inventory.save({ session });
      if (product.imageUrl !== imageUrl || (name !== undefined && product.name !== name)) {
        if (name !== undefined) product.name = name;
        product.imageUrl = imageUrl;
        await product.save({ session });
      }
      if (inventory.availableQty !== before) await InventoryLog.create([{ store: storeId, product: product._id, changeType: 'adjustment',
        quantityBefore: before, quantityAfter: inventory.availableQty, quantityChange: inventory.availableQty - before, actorId: req.user.id }], { session });
      await adminAudit(req, 'product.update', product._id, `Store price ${previousPrice} → ${pricePaise} paise, quantity ${before} → ${inventory.availableQty}`, session);
    });
    res.json({ ok: true });
  });

  router.patch('/products/:id', requireRole('admin'), validate(productSchema.partial()), async (req, res, next) => {
    try {
      const product = await runInTransaction(async session => {
        const row = await Product.findById(req.params.id).session(session);
        if (!row) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        const previousPrice = row.pricePaise;
        const previousMrp = row.mrpPaise;
        row.set(req.body);
        if (row.pricePaise > row.mrpPaise) throw new ApiError(400, 'INVALID_PRICE', 'Selling price cannot exceed MRP.');
        await row.save({ session });
        await adminAudit(req, 'product.update', row._id,
          `${row.sku} price ${previousPrice} → ${row.pricePaise} paise, MRP ${previousMrp} → ${row.mrpPaise} paise`, session);
        return row;
      });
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
  const adminOrderQuery = orderFilters.and(z.object({ storeId: objectId.optional(), alert: z.enum(['accept', 'assign', 'pickup', 'any']).optional() }));
  router.get('/orders', validate(adminOrderQuery, 'query'), async (req, res, next) => {
    try {
      const { storeId, status, q, from, to, page, alert } = res.locals.validatedQuery;
      const limit = req.query.limit === undefined && req.query.page === undefined ? 100 : res.locals.validatedQuery.limit;
      const term = new RegExp(escapeSearch(q), 'i');
      const filter = { ...(storeId && { store: storeId }), ...(status && { status }),
        ...((from || to) && { createdAt: indiaDateRange({ from, to }) }),
        ...(q && { $or: [{ orderNumber: term }, { 'addressSnapshot.line1': term }, { 'storeSnapshot.name': term }] }) };
      const scope = alert ? { $and: [filter, overdueOrderFilter(alert)] } : filter;
      const [orders, total, overdue] = await Promise.all([Order.find(scope).sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit).limit(limit).lean(), Order.countDocuments(scope),
      Order.countDocuments({ $and: [storeId ? { store: storeId } : {}, overdueOrderFilter('any')] })]);
      res.json({ orders: orders.map(order => ({ ...order, dispatchAlerts: orderAlerts(order) })), total, overdue });
    } catch (err) {
      next(err);
    }
  });

  router.get('/orders/:id', async (req, res, next) => {
    try {
      const order = await Order.findById(req.params.id).lean();
      if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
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
        Order.find({ createdAt: { $gte: startOfDay }, status: { $ne: 'cancelled' } }).select('pricing.totalPaise').lean(),
        Order.countDocuments({ status: { $in: ['placed', 'confirmed', 'preparing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'out_for_delivery'] } }),
        Store.countDocuments({ active: true }),
        Rider.countDocuments({ active: true }),
        Inventory.countDocuments({ availableQty: { $lte: 5 }, active: true }),
        Order.find().sort({ createdAt: -1 }).limit(10).lean(),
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
      if (req.query.storeId) {
        filter.store = req.query.storeId;
      }
      const inventory = await Inventory.find(filter).populate('product').populate('store', 'name').lean();
      res.json({ inventory });
    } catch (err) {
      next(err);
    }
  });

  const csvInput = z.object({ csv: z.string().min(1).max(500_000) });
  router.post('/products/import/preview', validate(csvInput), async (req, res) => {
    const preview = await previewProductImport(req.body.csv, productSchema);
    res.json({ hash: preview.hash, rows: preview.rows.map(({ product, ...row }) => row) });
  });

  router.post('/products/import', validate(csvInput.extend({ confirmHash: z.string().regex(/^[a-f\d]{64}$/) })), async (req, res) => {
    const preview = await previewProductImport(req.body.csv, productSchema);
    if (preview.hash !== req.body.confirmHash) throw new ApiError(409, 'CSV_CHANGED', 'Preview the updated CSV before importing.');
    if (preview.rows.some(row => row.errors.length)) throw new ApiError(400, 'INVALID_CSV', 'Correct all preview errors before importing.');
    await runInTransaction(async session => {
      const prior = await Product.find({ sku: { $in: preview.rows.map(row => row.sku) } }).select('sku pricePaise mrpPaise').session(session).lean();
      const bySku = new Map(prior.map(row => [row.sku, row]));
      await Product.bulkWrite(preview.rows.map(row => ({ updateOne: {
        filter: { sku: row.sku }, update: { $set: row.product }, upsert: true,
      } })), { session });
      await adminAudit(req, 'product.import', preview.hash, 'Imported ' + preview.rows.length + ' product rows', session);
      const changes = preview.rows.filter(row => bySku.get(row.sku)?.pricePaise !== row.product.pricePaise ||
        bySku.get(row.sku)?.mrpPaise !== row.product.mrpPaise).map(row => ({ actor: req.user.id, action: 'product.import-price',
        target: row.sku, summary: `Price ${bySku.get(row.sku)?.pricePaise ?? 'new'} → ${row.product.pricePaise} paise, MRP ${bySku.get(row.sku)?.mrpPaise ?? 'new'} → ${row.product.mrpPaise} paise` }));
      if (changes.length) await AdminAudit.insertMany(changes, { session });
    });
    res.json({ imported: preview.rows.length });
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
  const ticketStatuses = z.enum(['open', 'in_progress', 'resolved']);
  const ticketFilters = pagination(25).and(z.object({ status: ticketStatuses.optional() }));
  router.get('/support', validate(ticketFilters, 'query'), async (_req, res) => {
    const { page, limit, q, status } = res.locals.validatedQuery;
    const term = new RegExp(escapeSearch(q), 'i');
    const filter = { ...(status && { status }), ...(q && { $or: [{ subject: term }, { message: term }] }) };
    const [tickets, total, admins] = await Promise.all([
      SupportTicket.find(filter).populate('customer', 'email phone name').populate('order', 'orderNumber').populate('assignedAdmin', 'name email')
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      SupportTicket.countDocuments(filter), User.find({ role: 'admin', active: true }).select('name email').sort({ name: 1 }).lean(),
    ]);
    res.json({ tickets, total, admins });
  });

  router.patch('/support/:id', validate(z.object({
    status: ticketStatuses.optional(), assignedAdmin: objectId.nullable().optional(), orderNumber: z.string().trim().max(80).optional(),
    note: z.string().trim().min(1).max(500).optional(), adminNote: z.string().trim().max(500).optional(),
  }).refine(value => Object.keys(value).length > 0)), async (req, res) => {
    const ticket = await runInTransaction(async session => {
      const record = await SupportTicket.findById(req.params.id).session(session);
      if (!record) throw new ApiError(404, 'TICKET_NOT_FOUND', 'Support ticket not found.');
      const { assignedAdmin, orderNumber, status, note, adminNote } = req.body;
      if (assignedAdmin !== undefined) {
        if (assignedAdmin && !await User.exists({ _id: assignedAdmin, role: 'admin', active: true }).session(session)) {
          throw new ApiError(400, 'ADMIN_NOT_FOUND', 'Choose an active administrator.');
        }
        record.assignedAdmin = assignedAdmin;
      }
      if (orderNumber !== undefined) {
        const order = orderNumber ? await Order.findOne({ orderNumber, customer: record.customer }).select('_id').session(session) : null;
        if (orderNumber && !order) throw new ApiError(400, 'ORDER_MISMATCH', 'The order must belong to this customer.');
        record.order = order?._id ?? null;
      }
      if (status !== undefined) {
        if (status === 'resolved' && record.status !== 'resolved') record.resolvedAt = new Date();
        if (status !== 'resolved') record.resolvedAt = undefined;
        record.status = status;
      }
      if (adminNote !== undefined) record.adminNote = adminNote;
      if (note) record.internalNotes.push({ author: req.user.id, text: note, at: new Date() });
      await record.save({ session });
      await adminAudit(req, 'support.update', record._id, 'Support ticket ' + record.status, session);
      return record;
    });
    res.json({ ticket });
  });

  const coverageStatuses = z.enum(['pending', 'reviewed', 'planned', 'resolved']);
  router.get('/coverage-requests', validate(pagination(25).and(z.object({ status: coverageStatuses.optional() })), 'query'), async (_req, res) => {
    const { page, limit, q, status } = res.locals.validatedQuery;
    const term = new RegExp(escapeSearch(q), 'i');
    const filter = { ...(status && { status }), ...(q && { $or: [{ villageName: term }, { landmark: term }] }) };
    const [requests, total] = await Promise.all([CoverageRequest.find(filter).sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit).limit(limit).lean(), CoverageRequest.countDocuments(filter)]);
    res.json({ requests, total });
  });

  router.patch('/coverage-requests/:id', validate(z.object({ status: coverageStatuses, adminNote: z.string().trim().max(500).default('') })), async (req, res) => {
    const request = await runInTransaction(async session => {
      const row = await CoverageRequest.findByIdAndUpdate(req.params.id,
        { ...req.body, reviewedBy: req.user.id, reviewedAt: new Date() }, { returnDocument: 'after', session });
      if (!row) throw new ApiError(404, 'COVERAGE_REQUEST_NOT_FOUND', 'Coverage request not found.');
      await adminAudit(req, 'coverage.update', row._id, 'Coverage request ' + row.status, session);
      return row;
    });
    res.json({ request });
  });

  router.get('/reports/cod', validate(z.object({ from: z.iso.date(), to: z.iso.date() }).refine(({ from, to }) =>
    from <= to && Date.parse(to) - Date.parse(from) < 31 * 86_400_000, 'Choose a period of up to 31 days.'), 'query'), async (_req, res) => {
    res.json(await codReconciliation(indiaDateRange(res.locals.validatedQuery)));
  });

  // Reports
  router.get('/reports', async (req, res, next) => {
    try {
      const match = {};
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
  router.post('/vendor-registrations', validate(registration), registerVendor);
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
      await adminAudit(req, 'vendor.approve', vendor._id, `Approved ${vendor.name}`, session);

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

  router.post('/product-approval-requests/:id/approve', requireRole('admin'), async (req, res) => {
    const result = await runInTransaction(async session => {
      const request = await ProductApprovalRequest.findById(req.params.id).session(session);
      if (!request) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
      if (request.status === 'approved') return { request };
      if (request.status !== 'pending') throw new ApiError(409, 'REQUEST_NOT_PENDING', 'Only pending requests can be approved.');

      const p = request.product;
      const [product] = await Product.create([{
        sku: p.sku || `PRODUCT-${request.id.toUpperCase()}`,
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
      }], { session });

      await Inventory.create([{
        store: request.storeId, product: product._id, availableQty: request.availableQty,
        pricePaise: p.pricePaise, mrpPaise: p.mrpPaise, active: true,
      }], { session });

      request.status = 'approved';
      request.approvedProductId = product._id;
      request.adminNote = req.body?.note || 'Approved';
      await request.save({ session });

      await Notification.create([{
        user: request.submittedBy,
        title: 'Product Approved',
        body: `${p.name} has been approved and added to your store.`,
        status: 'sent',
        sentAt: new Date(),
      }], { session });
      return { request, product };
    });
    res.json({ ok: true, ...result });
  });

  router.post('/product-approval-requests/:id/reject', requireRole('admin'), async (req, res, next) => {
    try {
      const request = await ProductApprovalRequest.findOneAndUpdate(
        { _id: req.params.id, status: 'pending' },
        { status: 'rejected', adminNote: req.body?.note || 'Rejected by admin' },
        { returnDocument: 'after' },
      );
      if (!request) {
        const existing = await ProductApprovalRequest.findById(req.params.id);
        if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
        if (existing.status === 'rejected') return res.json({ ok: true, request: existing });
        throw new ApiError(409, 'REQUEST_NOT_PENDING', 'Only pending requests can be rejected.');
      }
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
      const settlement = await runInTransaction(async session => {
        const row = await Settlement.findById(req.params.id).session(session);
        if (!row) throw new ApiError(404, 'NOT_FOUND', 'Settlement not found.');
        if (row.status === 'paid') {
          if (row.transactionRef === req.body.transactionRef) return row;
          throw new ApiError(409, 'SETTLEMENT_PAID', 'This settlement is already marked paid.');
        }
        row.set({ status: 'paid', paidAt: new Date(), transactionRef: req.body.transactionRef });
        await row.save({ session });
        await adminAudit(req, 'settlement.paid', row._id, `Recorded vendor payout of ${row.netEarningsPaise} paise`, session);
        return row;
      });
      res.json({ ok: true, settlement });
    } catch (err) { next(err); }
  });

  return router;
}

/**
 * Vendor API routes — /api/v1/vendor/*
 * Vendors are local shop owners who manage their own store's products, inventory, and orders.
 * Identity is always derived from the JWT, never trusted from the request body.
 */
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { assertVendorScope, hashPassword, requireAuth, requireRole, validate } from '../lib/auth.js';
import { runInTransaction } from '../db.js';
import { bankDetailsInput, coordinates, dateRange, escapeSearch, indiaDateRange, objectId, orderFilters, pagination, registration,
  stockAdd, stockBatch, stockEdit, storeEdit, storeProductCreate } from '../lib/vendorInput.js';
import {
  Inventory,
  InventoryLog,
  Notification,
  Order,
  Product,
  Settlement,
  Store,
  User,
  Vendor,
  VendorRegistration,
  Village,
} from '../models/index.js';
import { ApiError, distanceMetres, MAX_RADIUS, riderPhoneAliases } from '../domain.js';
import { codStatementRows, sumCodRows } from '../services/vendorSettlement.js';
import { viewHandoverCode } from '../services/delivery.js';
import { transitionOrder } from '../services/orderService.js';

export function createVendorRouter({ getIo = () => null } = {}) {
  const router = Router();

  /* ─────────── PUBLIC: Vendor self-registration ─────────── */
  router.get('/registration-villages', async (_req, res) => {
    const items = await Village.find({ active: true }).select('name district pinCode').sort({ name: 1 }).lean();
    res.json({ items });
  });

  router.post('/registration-location', validate(z.object({ coordinates })), async (req, res) => {
    const near = await Village.findOne({ active: true, center: { $near: {
      $geometry: { type: 'Point', coordinates: req.body.coordinates }, $maxDistance: MAX_RADIUS,
    } } }).select('name district state pinCode').lean();
    if (!near) throw new ApiError(404, 'VILLAGE_NOT_FOUND', 'No supported village was found nearby. Select your village manually.');
    const available = Boolean(await Store.exists({ village: near._id, active: true }));
    res.json({ village: near, available });
  });

  router.post('/register', validate(registration), registerVendor);

  /* ─────────── PUBLIC: Check registration status ─────────── */
  router.get('/registration-status/:phone', async (req, res, next) => {
    try {
      const reg = await VendorRegistration.findOne({ phone: req.params.phone }).lean();
      if (!reg) throw new ApiError(404, 'NOT_FOUND', 'No registration found for this phone.');
      res.json({ status: reg.status, rejectionReason: reg.rejectionReason, shopName: reg.shopName });
    } catch (err) { next(err); }
  });

  /* ─────────── All routes below require vendor auth ─────────── */
  router.use(requireAuth);
  router.use(requireRole('admin', 'vendor'));

  /** Resolve vendor's stores from the JWT user */
  async function getVendorStores(user) {
    if (user.role === 'admin') return null; // admin sees all
    return user.storeIds;
  }

  /* ─────────── Dashboard ─────────── */
  router.get('/dashboard', async (req, res, next) => {
    try {
      const storeIds = await getVendorStores(req.user);
      const filter = storeIds ? { store: { $in: storeIds } } : {};
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const [orders, inventory, pendingSettlements] = await Promise.all([
        Order.find({ ...filter, createdAt: { $gte: today } }).lean(),
        Inventory.find(filter).lean(),
        Settlement.find({ ...(storeIds ? { store: { $in: storeIds } } : {}), status: 'pending' }).lean(),
      ]);
      const byStatus = s => orders.filter(o => o.status === s).length;
      const todaySales = orders.filter(o => ['delivered'].includes(o.status)).reduce((s, o) => s + (o.pricing?.totalPaise || 0), 0);
      res.json({
        todayOrders: orders.length,
        pending: byStatus('placed'),
        preparing: byStatus('confirmed') + byStatus('preparing'),
        completed: byStatus('delivered'),
        cancelled: byStatus('cancelled'),
        todaySalesPaise: todaySales,
        activeProducts: inventory.filter(i => i.active).length,
        outOfStock: inventory.filter(i => i.availableQty === 0 && i.active).length,
        lowStock: inventory.filter(i => i.availableQty > 0 && i.availableQty <= 5 && i.active).length,
        pendingSettlements: pendingSettlements.length,
        pendingSettlementPaise: pendingSettlements.reduce((s, st) => s + (st.netEarningsPaise || 0), 0),
      });
    } catch (err) { next(err); }
  });

  /* ─────────── Catalogue search (read-only) ─────────── */
  router.get('/catalogue', validate(pagination(20), 'query'), async (_req, res, next) => {
    try {
      const { q, page, limit } = res.locals.validatedQuery;
      const skip = (page - 1) * limit;
      const search = new RegExp(escapeSearch(q), 'i');
      const qFilter = q ? { $or: [{ name: search }, { nameTe: search }, { aliases: search }, { sku: search }] } : {};
      const filter = { ...qFilter, active: true, vendorStore: null };
      const [items, total] = await Promise.all([
        Product.find(filter).sort({ name: 1 }).skip(skip).limit(Number(limit)).lean(),
        Product.countDocuments(filter),
      ]);
      res.json({ items, total, page: Number(page) });
    } catch (err) { next(err); }
  });

  /* ─────────── Store inventory ─────────── */
  router.get('/store/:storeId/inventory', validate(pagination(50), 'query'), async (req, res, next) => {
    try {
      assertVendorScope(req.user, req.params.storeId);
      const { q, page, limit } = res.locals.validatedQuery;
      const skip = (page - 1) * limit;
      const filter = { store: req.params.storeId };
      if (q) {
        const search = new RegExp(escapeSearch(q), 'i');
        filter.product = { $in: await Product.distinct('_id', { $or: [{ name: search }, { nameTe: search }, { sku: search }] }) };
      }
      const [items, total] = await Promise.all([
        Inventory.find(filter).populate('product', 'name nameTe sku imageUrl unit category pricePaise mrpPaise vendorStore').sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
        Inventory.countDocuments(filter),
      ]);
      res.json({ items, total, page: Number(page) });
    } catch (err) { next(err); }
  });

  /* Add existing catalogue product to vendor's store */
  router.post('/store/:storeId/inventory', validate(stockAdd), async (req, res, next) => {
    try {
      assertVendorScope(req.user, req.params.storeId);
      const { productId, pricePaise, mrpPaise, availableQty = 0 } = req.body;
      const product = await Product.findOne({ _id: productId, active: true, vendorStore: null }).lean();
      if (!product) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
      const mrp = mrpPaise ?? product.mrpPaise;
      if (pricePaise > mrp) throw new ApiError(400, 'VALIDATION_ERROR', 'Selling price must not exceed MRP.');
      const inv = await Inventory.findOneAndUpdate(
        { store: req.params.storeId, product: productId },
        { $setOnInsert: { pricePaise, mrpPaise: mrp, active: true, availableQty } },
        { upsert: true, returnDocument: 'after', runValidators: true, includeResultMetadata: true }
      );
      if (inv.lastErrorObject?.updatedExisting) throw new ApiError(409, 'INVENTORY_EXISTS', 'This product is already in inventory. Edit it there.');
      res.status(201).json({ ok: true, inventory: inv.value });
    } catch (err) { next(err); }
  });

  router.put('/store/:storeId/inventory/:productId', validate(stockEdit), async (req, res) => {
    const [inventory] = await writeStock(req, [{ ...req.body, productId: req.params.productId }]);
    res.json({ ok: true, inventory });
  });

  router.put('/store/:storeId/inventory', validate(stockBatch), async (req, res) => {
    const rows = await writeStock(req, req.body.updates);
    res.json({ ok: true, updated: rows.length });
  });

  router.post('/store/:storeId/products', validate(storeProductCreate), async (req, res) => {
    const { storeId } = req.params;
    assertVendorScope(req.user, storeId);
    if (!objectId.safeParse(storeId).success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid store ID.');
    const { name, pricePaise, availableQty, imageUrl, submissionId } = req.body;
    const reference = createHash('sha256').update(JSON.stringify([storeId, submissionId, name, pricePaise, availableQty, imageUrl]))
      .digest('hex').toUpperCase();
    const sku = `VND-${reference}`;

    try {
      const product = await runInTransaction(async session => {
        if (!await Store.exists({ _id: storeId }).session(session)) throw new ApiError(404, 'NOT_FOUND', 'Store not found.');
        const [row] = await Product.create([{
          sku, name, imageUrl, pricePaise, mrpPaise: pricePaise, vendorStore: storeId,
        }], { session });
        await Inventory.create([{
          store: storeId, product: row._id, pricePaise, mrpPaise: pricePaise, availableQty,
        }], { session });
        return row;
      });
      res.status(201).json({ product });
    } catch (err) {
      if (err.code !== 11000) throw err;
      const product = await Product.findOne({ sku, vendorStore: storeId }).lean();
      if (!product) throw err;
      res.json({ product });
    }
  });

  /* ─────────── Orders ─────────── */
  router.get('/orders', validate(orderFilters, 'query'), async (req, res, next) => {
    try {
      const storeIds = await getVendorStores(req.user);
      const { status, q, page, limit, from, to } = res.locals.validatedQuery;
      const skip = (page - 1) * limit;
      const filter = { ...(storeIds ? { store: { $in: storeIds } } : {}), ...(status && { status }),
        ...(q && { orderNumber: new RegExp(escapeSearch(q), 'i') }), ...((from || to) && { createdAt: indiaDateRange({ from, to }) }) };
      const [orders, total] = await Promise.all([
        Order.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit)
          .populate('store', 'name').populate('rider', 'name').populate('riderAssignment', 'state').lean(),
        Order.countDocuments(filter),
      ]);
      res.json({ items: orders, total, page: Number(page) });
    } catch (err) { next(err); }
  });

  router.get('/orders/:id', async (req, res, next) => {
    try {
      const order = await Order.findById(req.params.id).populate('store', 'name')
        .populate('rider', 'name').populate('riderAssignment', 'state').lean();
      if (!order) throw new ApiError(404, 'NOT_FOUND', 'Order not found.');
      const storeIds = await getVendorStores(req.user);
      if (storeIds && !storeIds.includes(String(order.store?._id || order.store))) throw new ApiError(403, 'FORBIDDEN', 'Not your store.');
      res.json(order);
    } catch (err) { next(err); }
  });

  const orderTransitions = { accept: 'confirmed', reject: 'cancelled', preparing: 'preparing', ready: 'ready_for_pickup' };
  router.get('/orders/:id/pickup-code', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await viewHandoverCode(req.params.id, req.user, 'pickupCode'));
  });
  for (const [action, toStatus] of Object.entries(orderTransitions)) {
    router.post('/orders/:id/' + action, async (req, res, next) => {
      try {
        const order = await transitionOrder({
          orderId: req.params.id, nextStatus: toStatus, actorUser: req.user, io: getIo(),
          note: typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 400) : '',
        });
        res.json({ ok: true, status: order.status });
      } catch (err) { next(err); }
    });
  }

  /* ─────────── Store settings ─────────── */
  router.get('/store/:storeId', async (req, res, next) => {
    try {
      assertVendorScope(req.user, req.params.storeId);
      const store = await Store.findById(req.params.storeId).populate('village', 'name district').lean();
      if (!store) throw new ApiError(404, 'NOT_FOUND', 'Store not found.');
      res.json(store);
    } catch (err) { next(err); }
  });

  router.patch('/store/:storeId', validate(storeEdit), async (req, res, next) => {
    try {
      assertVendorScope(req.user, req.params.storeId);
      const store = await Store.findByIdAndUpdate(req.params.storeId, { $set: req.body }, { returnDocument: 'after', runValidators: true });
      if (!store) throw new ApiError(404, 'NOT_FOUND', 'Store not found.');
      res.json({ ok: true, store });
    } catch (err) { next(err); }
  });

  router.get('/stores', async (req, res, next) => {
    try {
      const storeIds = await getVendorStores(req.user);
      if (!storeIds) {
        const all = await Store.find({}).populate('village', 'name').lean();
        return res.json({ items: all });
      }
      const stores = await Store.find({ _id: { $in: storeIds } }).populate('village', 'name').lean();
      res.json({ items: stores });
    } catch (err) { next(err); }
  });

  /* ─────────── Earnings & Settlements ─────────── */
  router.get('/earnings', validate(dateRange, 'query'), async (req, res, next) => {
    try {
      const storeIds = await getVendorStores(req.user);
      const { from, to } = res.locals.validatedQuery;
      const rows = await codStatementRows({ ...(storeIds && { store: { $in: storeIds } }),
        ...((from || to) && { deliveredAt: indiaDateRange({ from, to }) }) });
      const totals = sumCodRows(rows);
      res.json({ ...totals, discountPaise: totals.vendorDiscountPaise, orderCount: rows.length });
    } catch (err) { next(err); }
  });

  router.get('/settlements', async (req, res, next) => {
    try {
      const storeIds = await getVendorStores(req.user);
      const filter = storeIds ? { store: { $in: storeIds } } : {};
      const items = await Settlement.find(filter).populate('store', 'name').sort({ createdAt: -1 }).lean();
      res.json({ items });
    } catch (err) { next(err); }
  });

  /* ─────────── Notifications ─────────── */
  router.get('/notifications', async (req, res, next) => {
    try {
      const items = await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(50).lean();
      res.json({ items });
    } catch (err) { next(err); }
  });

  /* ─────────── Profile ─────────── */
  router.get('/profile', async (req, res, next) => {
    try {
      const user = await User.findById(req.user.id).lean();
      if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found.');
      const account = user.vendorId && await Vendor.findById(user.vendorId)
        .select('name phone email registrationStatus commissionPercent ownerId bankDetails').lean();
      const { bankDetails, ownerId, ...vendor } = account || {};
      const ownsAccount = user.role === 'vendor' && (!ownerId || String(ownerId) === req.user.id);
      res.set('Cache-Control', 'no-store').json({
        user: { id: user._id, name: user.name, email: user.email, phone: user.phone, role: user.role, storeIds: user.storeIds },
        vendor: account ? vendor : null,
        canEditBankDetails: Boolean(account && ownsAccount),
        bankDetails: ownsAccount ? bankDetailsSummary(bankDetails) : null,
      });
    } catch (err) { next(err); }
  });

  router.put('/profile/bank-details', requireRole('vendor'), validate(bankDetailsInput), async (req, res) => {
    const user = await User.findById(req.user.id).select('vendorId').lean();
    if (!user?.vendorId) throw new ApiError(404, 'VENDOR_NOT_FOUND', 'Vendor profile not found.');
    const { accountName, accountNumber, ifsc } = req.body;
    const account = await Vendor.findOneAndUpdate(
      { _id: user.vendorId, $or: [{ ownerId: req.user.id }, { ownerId: null }] },
      { $set: { 'bankDetails.accountName': accountName, 'bankDetails.accountNumber': accountNumber, 'bankDetails.ifsc': ifsc } },
      { returnDocument: 'after', runValidators: true },
    ).select('bankDetails').lean();
    if (!account) throw new ApiError(404, 'VENDOR_NOT_FOUND', 'Vendor profile not found.');
    res.set('Cache-Control', 'no-store').json({ bankDetails: bankDetailsSummary(account.bankDetails) });
  });

  return router;
}

function bankDetailsSummary(details) {
  if (!details?.accountNumber) return null;
  const { accountName, accountNumber, ifsc } = details;
  return { accountName, accountLast4: accountNumber.slice(-4), ifsc };
}

async function writeStock(req, updates) {
  const { storeId } = req.params;
  assertVendorScope(req.user, storeId);
  return runInTransaction(async session => {
    const rows = [];
    for (const { productId, expectedQty, reason, ...changes } of updates) {
      const inv = await Inventory.findOne({ store: storeId, product: productId }).populate('product', 'name pricePaise mrpPaise vendorStore').session(session);
      if (!inv?.product) throw new ApiError(404, 'NOT_FOUND', 'An inventory row no longer exists.', { productId });
      const before = inv.availableQty;
      if (expectedQty !== undefined && expectedQty !== before) {
        throw new ApiError(409, 'STOCK_CHANGED', `${inv.product.name} stock changed. Refresh and try again.`, { productId });
      }
      const price = changes.pricePaise ?? inv.pricePaise ?? inv.product.pricePaise;
      if (String(inv.product.vendorStore) === storeId && changes.pricePaise !== undefined && changes.mrpPaise === undefined) {
        changes.mrpPaise = price;
      }
      const mrp = changes.mrpPaise ?? inv.mrpPaise ?? inv.product.mrpPaise;
      if ((changes.pricePaise !== undefined || changes.mrpPaise !== undefined) && price > mrp) {
        throw new ApiError(400, 'VALIDATION_ERROR', `${inv.product.name} selling price must not exceed MRP.`, { productId });
      }
      inv.set(changes);
      await inv.save({ session });
      if (inv.availableQty !== before) {
        await InventoryLog.create([{ store: storeId, product: productId, changeType: 'adjustment', quantityBefore: before,
          quantityChange: inv.availableQty - before, quantityAfter: inv.availableQty, reason: reason || 'vendor update', actorId: req.user.id }], { session });
      }
      rows.push(inv);
    }
    return rows;
  });
}

export async function registerVendor(req, res, next) {
  try {
    const { villageId, password, ...input } = req.body;
    const village = villageId
      ? await Village.findOne({ _id: villageId, active: true }).lean()
      : await Village.findOne(registrationVillageFilter(input)).lean();
    if ((villageId && !village) || village?.active === false) throw new ApiError(400, 'VILLAGE_NOT_FOUND', 'Select an active village.');
    if (village && input.coordinates && distanceMetres(input.coordinates, village.center.coordinates) > MAX_RADIUS) {
      throw new ApiError(400, 'VILLAGE_MISMATCH', 'The detected location is outside the selected village area.');
    }
    const identity = { $or: [{ phone: { $in: riderPhoneAliases(input.phone) } }, { email: input.email }] };
    if (await VendorRegistration.exists(identity) || await User.exists(identity)) {
      throw new ApiError(409, 'DUPLICATE_RESOURCE', 'This email or mobile number is already in use.');
    }
    const available = village ? Boolean(await Store.exists({ village: village._id, active: true })) : false;
    const reg = await VendorRegistration.create({ ...input, village: village?._id, villageName: village?.name || input.villageName,
      district: village?.district || input.district, pinCode: input.pinCode || village?.pinCode,
      identityPhone: input.phone, identityEmail: input.email, passwordHash: hashPassword(password) });
    res.status(201).json({ ok: true, registrationId: reg._id, status: reg.status, available });
  } catch (err) { next(err); }
}

export function registrationVillageFilter({ villageName, district, pinCode }) {
  const exact = value => new RegExp(`^${escapeSearch(value)}$`, 'i');
  return { name: exact(villageName), district: exact(district), pinCode };
}

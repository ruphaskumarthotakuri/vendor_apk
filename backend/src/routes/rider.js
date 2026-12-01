import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { runInTransaction } from '../db.js';
import { canonicalRiderPhone, distanceMetres } from '../domain.js';
import { findPasswordAccount, hashPassword, requireAuth, requireRole, signJwt, validate } from '../lib/auth.js';
import { emitOrderEvent } from '../lib/realtime.js';
import { DeliveryAssignment, DeliveryEvent, RiderDocument, RiderLedger, RiderLocation, RiderSession } from '../models/delivery.js';
import { BusinessSettings, Notification, Rider, User, Village } from '../models/index.js';
import { closeOffer, dispatchSettings, fail, handoverDelivery, offerDelivery, resolveDelivery, riderAction, riderDashboard, takeRiderOffline } from '../services/delivery.js';

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const phone = z.string().trim().regex(/^\+?[0-9]{10,15}$/);
const credentials = z.object({ email: z.string().trim().toLowerCase().max(254).email(), password: z.string().min(1).max(128) });
const vehicle = z.enum(['motorcycle', 'scooter', 'bicycle']);
const docKind = z.enum(['photo', 'identity', 'licence', 'bank']);
const digest = value => createHash('sha256').update(value).digest('hex');
const refreshValue = () => randomBytes(32).toString('hex');
const newExpiry = () => new Date(Date.now() + 30 * 86400_000);

function tokens(session, refreshToken) {
  return { token: signJwt({ sub: String(session.user), role: 'rider', sid: String(session._id) }, 900), refreshToken };
}

async function openSession(user) {
  const refreshToken = refreshValue();
  const session = await RiderSession.create({ user, refreshHash: digest(refreshToken), expiresAt: newExpiry() });
  return tokens(session, refreshToken);
}

function documentKey() {
  if (!/^[0-9a-f]{64}$/i.test(config.riderDocumentKey)) fail(503, 'DOCUMENT_STORAGE_UNAVAILABLE', 'Private document storage must be configured.');
  return Buffer.from(config.riderDocumentKey, 'hex');
}

export function decryptRiderDocument(doc) {
  const decipher = createDecipheriv('aes-256-gcm', documentKey(), Buffer.from(doc.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(doc.tag, 'hex'));
  return Buffer.concat([decipher.update(doc.encrypted), decipher.final()]);
}

const locationInput = z.object({
  coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
  accuracy: z.number().min(0).max(200),
  capturedAt: z.iso.datetime(),
});

async function saveLocation(location, rider, session) {
  const at = new Date(location.capturedAt);
  if (at < Date.now() - 120_000 || at > Date.now() + 10_000) fail(422, 'STALE_LOCATION', 'Send a fresh location reading.');
  const current = await RiderLocation.findOne({ rider }).session(session);
  if (current && current.capturedAt >= at) return;
  if (current) {
    const elapsed = (at.getTime() - current.capturedAt.getTime()) / 1000;
    const travelled = distanceMetres(current.point.coordinates, location.coordinates);
    if (elapsed > 0 && elapsed <= 120 && travelled > Math.max(500, elapsed * 55)) {
      await DeliveryEvent.create([{ rider, action: 'location-jump', detail: 'Unusually large change between consecutive GPS readings.' }], { session });
    }
  }
  await RiderLocation.updateOne({ rider }, { $set: {
    point: { type: 'Point', coordinates: location.coordinates }, accuracy: location.accuracy, capturedAt: at,
    expiresAt: new Date(Date.now() + 15 * 60_000),
  } }, { upsert: true, session });
}

export function createRiderRouter({ getIo }) {
  const router = Router();
  router.get('/auth/villages', async (_req, res) => {
    res.json({ villages: await Village.find({ active: true }).select('name district').sort({ name: 1 }).limit(500).lean(), vehicles: (await dispatchSettings()).vehicleTypes });
  });
  router.post('/auth/register', validate(credentials.extend({
    password: z.string().min(8).max(128), name: z.string().trim().min(2).max(120), phone: phone.transform(canonicalRiderPhone),
    villageId: id, vehicle, vehicleNumber: z.string().trim().max(30).optional(),
    residence: z.string().trim().min(5).max(300), emergencyPhone: phone,
  })), async (req, res) => {
    const { email, password, name, phone, villageId, vehicle, vehicleNumber, residence, emergencyPhone } = req.body;
    if (vehicle !== 'bicycle' && !vehicleNumber) fail(400, 'VEHICLE_NUMBER_REQUIRED', 'Enter the vehicle registration number.');
    if (!(await dispatchSettings()).vehicleTypes.includes(vehicle)) fail(400, 'VEHICLE_UNSUPPORTED', 'This vehicle type is unavailable.');
    const passwordHash = hashPassword(password);
    const user = await runInTransaction(async session => {
      if (!await Village.exists({ _id: villageId, active: true }).session(session)) fail(404, 'VILLAGE_NOT_FOUND', 'Village not found.');
      if (await Rider.existsForPhone(phone, session)) fail(409, 'RIDER_PHONE_IN_USE', 'This phone number is already registered to a rider.');
      const [rider] = await Rider.create([{ name, phone, village: villageId, vehicle, vehicleNumber, residence, emergencyPhone, approval: 'pending' }], { session });
      const [user] = await User.create([{ email, passwordHash, name, role: 'rider', riderId: rider._id }], { session });
      return user;
    });
    res.status(201).json(await openSession(user._id));
  });
  router.post('/auth/login', validate(credentials), async (req, res) => {
    const user = await findPasswordAccount(req.body.email, req.body.password, ['rider']);
    res.json(await openSession(user._id));
  });
  router.post('/auth/refresh', validate(z.object({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/) })), async (req, res) => {
    const fresh = refreshValue();
    const session = await RiderSession.findOneAndUpdate({
      refreshHash: digest(req.body.refreshToken), expiresAt: { $gt: new Date() },
    }, { $set: { refreshHash: digest(fresh) } }, { returnDocument: 'after' });
    if (!session || !await User.exists({ _id: session.user, role: 'rider', active: true })) fail(401, 'UNAUTHORIZED', 'Sign in again.');
    res.json(tokens(session, fresh));
  });
  router.use(requireAuth, requireRole('rider'), async (req, _res, next) => {
    const rider = await Rider.findById(req.user.riderId);
    if (!rider) fail(403, 'RIDER_PROFILE_REQUIRED', 'Rider profile is unavailable.');
    req.rider = rider;
    next();
  });
  router.post('/auth/logout', async (req, res) => {
    const order = await runInTransaction(async session => {
      await RiderSession.deleteOne({ _id: req.user.sessionId, user: req.user.id }, { session });
      return takeRiderOffline(req.rider._id, req.user.id, session);
    });
    const io = getIo();
    io?.in(`session:${req.user.sessionId}`).disconnectSockets(true);
    io?.to(`rider:${req.rider._id}`).emit('delivery:updated');
    if (order) emitOrderEvent(io, order);
    res.json({ ok: true });
  });
  router.get('/me', async (req, res) => {
    const result = await riderDashboard(req.rider);
    const documents = await RiderDocument.find({ rider: req.rider._id }).select('kind').lean();
    res.json({ ...result, documents: documents.map(row => row.kind) });
  });
  router.patch('/me', validate(z.object({ emergencyPhone: phone })), async (req, res) => {
    await Rider.updateOne({ _id: req.rider._id }, { $set: { emergencyPhone: req.body.emergencyPhone } });
    res.status(204).end();
  });
  router.put('/documents/:kind', validate(z.object({ kind: docKind }), 'params'), validate(z.object({
    mime: z.enum(['image/jpeg', 'image/png', 'application/pdf']), base64: z.string().min(16).max(900_000).regex(/^[a-zA-Z0-9+/]+={0,2}$/),
  })), async (req, res) => {
    const bytes = Buffer.from(req.body.base64, 'base64');
    const { mime } = req.body;
    const valid = mime === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : mime === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
        : bytes.subarray(0, 5).toString() === '%PDF-';
    if (!valid || (req.params.kind === 'photo' && mime === 'application/pdf')) fail(422, 'INVALID_DOCUMENT', 'Choose a valid image or PDF.');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', documentKey(), iv);
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    await runInTransaction(async session => {
      const rider = await Rider.findOneAndUpdate({ _id: req.rider._id, approval: { $in: ['pending', 'rejected'] } }, {
        $currentDate: { updatedAt: true },
      }, { session });
      if (!rider) fail(409, 'DOCUMENT_UPDATE_UNAVAILABLE', 'Contact operations to change verified documents.');
      await RiderDocument.updateOne({ rider: req.rider._id, kind: req.params.kind }, { $set: {
        mime, encrypted, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'),
      } }, { upsert: true, session });
    });
    res.status(204).end();
  });
  router.put('/availability', validate(z.object({ online: z.boolean(), location: locationInput.optional() })), async (req, res) => {
    const { online, location } = req.body;
    const order = await runInTransaction(async session => {
      const rider = await Rider.findById(req.rider._id).session(session);
      if (!rider.active || rider.approval !== 'approved') fail(403, 'RIDER_APPROVAL_REQUIRED', 'Rider approval is required.');
      if (!await RiderSession.exists({ _id: req.user.sessionId, user: req.user.id, expiresAt: { $gt: new Date() } }).session(session)) {
        fail(401, 'UNAUTHORIZED', 'Sign in again.');
      }
      if (!online) return takeRiderOffline(rider._id, req.user.id, session);
      if (!location) fail(422, 'LOCATION_REQUIRED', 'Enable location to go online.');
      rider.online = true;
      rider.markModified('online');
      await rider.save({ session });
      await saveLocation(location, rider._id, session);
      return null;
    });
    if (order) emitOrderEvent(getIo(), order);
    res.json({ online });
  });
  router.get('/availability', async (req, res) => {
    const dashboard = await riderDashboard(req.rider);
    const currentLocation = await RiderLocation.findOne({ rider: req.rider._id }).select('capturedAt accuracy').lean();
    const profile = dashboard.profile;
    const state = profile.approval === 'suspended' ? 'suspended'
      : dashboard.assignment?.state === 'offered' ? 'offered'
      : dashboard.assignment ? 'busy'
      : !profile.online ? 'offline'
      : currentLocation && Date.now() - currentLocation.capturedAt.getTime() <= 120000 && req.rider.available ? 'available' : 'temporarily_unavailable';
    res.json({ state, location: currentLocation });
  });
  router.put('/location', validate(locationInput), async (req, res) => {
    await runInTransaction(async session => {
      const rider = await Rider.findOneAndUpdate({ _id: req.rider._id, approval: 'approved', active: true }, {
        $currentDate: { updatedAt: true },
      }, { session });
      if (!rider || (!rider.online && !await DeliveryAssignment.exists({ rider: req.rider._id, active: true, state: { $ne: 'offered' } }).session(session))) {
        fail(403, 'TRACKING_INACTIVE', 'Location tracking is inactive.');
      }
      await saveLocation(req.body, req.rider._id, session);
    });
    res.status(204).end();
  });
  router.post('/assignments/:id/:action', validate(z.object({
    id, action: z.enum(['accept', 'reject', 'pickup-arrival', 'pickup', 'delivery-arrival', 'collect-cash', 'complete', 'report']),
  }), 'params'), validate(z.object({
    requestKey: z.string().min(8).max(100), code: z.string().regex(/^\d{6}$/).optional(), detail: z.string().trim().min(3).max(400).optional(),
  })), async (req, res) => {
    if (req.rider.approval !== 'approved' || !req.rider.active) fail(403, 'RIDER_APPROVAL_REQUIRED', 'Rider approval is required.');
    if (req.params.action === 'report' && !req.body.detail) fail(400, 'DETAIL_REQUIRED', 'Describe the delivery issue.');
    res.json({ assignment: await riderAction({ ...req.params, riderId: req.rider._id, actor: req.user.id, body: req.body, io: getIo() }) });
  });
  router.get('/history', validate(z.object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    from: z.iso.datetime().optional(), to: z.iso.datetime().optional(),
  }), 'query'), async (req, res) => {
    const { page, from, to } = res.locals.validatedQuery;
    const filter = { rider: req.rider._id, active: false };
    if (from || to) filter.createdAt = { ...(from && { $gte: new Date(from) }), ...(to && { $lt: new Date(to) }) };
    const rows = await DeliveryAssignment.find(filter)
      .select('orderNumber storeName state deliveryMetres earningsPaise cashCollectedAt completedAt createdAt').sort({ createdAt: -1 }).skip((page - 1) * 20).limit(21).lean();
    const deliveries = rows.slice(0, 20).map(row => ({
      ...row, earningsPaise: row.state === 'completed' ? row.earningsPaise : 0,
    }));
    res.json({ deliveries, hasMore: rows.length > 20 });
  });
  router.get('/finance', async (req, res) => {
    res.json(await finances(req.rider._id));
  });
  router.get('/notifications', async (req, res) => {
    res.json({ notifications: await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(50).lean() });
  });
  router.patch('/notifications/:id', validate(z.object({ id }), 'params'), async (req, res) => {
    await Notification.updateOne({ _id: req.params.id, user: req.user.id }, { $set: { readAt: new Date() } });
    res.status(204).end();
  });
  router.post('/devices', validate(z.object({ token: z.string().min(10).max(512), platform: z.enum(['expo', 'android']) })), async (req, res) => {
    await User.updateOne({ _id: req.user.id, 'deviceTokens.token': { $ne: req.body.token } }, { $push: { deviceTokens: req.body } });
    res.status(204).end();
  });
  return router;
}

async function finances(rider) {
  const date = new Date();
  const local = new Date(date.getTime() + 330 * 60_000);
  const today = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 330 * 60_000);
  const week = new Date(today.getTime() - ((local.getUTCDay() + 6) % 7) * 86400_000);
  const month = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 330 * 60_000);
  const [totals, records] = await Promise.all([
    RiderLedger.aggregate([{ $match: { rider } }, { $group: {
      _id: '$kind', total: { $sum: '$amountPaise' },
      today: { $sum: { $cond: [{ $gte: ['$createdAt', today] }, '$amountPaise', 0] } },
      week: { $sum: { $cond: [{ $gte: ['$createdAt', week] }, '$amountPaise', 0] } },
      month: { $sum: { $cond: [{ $gte: ['$createdAt', month] }, '$amountPaise', 0] } },
      completedToday: { $sum: { $cond: [{ $gte: ['$createdAt', today] }, 1, 0] } },
    } }]),
    RiderLedger.find({ rider }).select('kind amountPaise createdAt').sort({ createdAt: -1 }).limit(50).lean(),
  ]);
  const byKind = Object.fromEntries(totals.map(row => [row._id, row]));
  const amount = kind => byKind[kind]?.total || 0;
  return {
    collectedPaise: amount('collection'), paidOutPaise: amount('payout'),
    incentivePaise: amount('incentive'), deductionPaise: amount('deduction'),
    outstandingCashPaise: amount('collection') - amount('deposit'),
    pendingPayoutPaise: amount('earning') + amount('incentive') - amount('deduction') - amount('payout'),
    todayPaise: byKind.earning?.today || 0, weekPaise: byKind.earning?.week || 0, monthPaise: byKind.earning?.month || 0,
    completedToday: byKind.earning?.completedToday || 0, records,
  };
}

export function createDeliveryAdminRouter({ getIo }) {
  const router = Router();
  router.use(requireAuth, requireRole('admin'));
  router.get('/riders', async (_req, res) => {
    const riders = await Rider.find({ approval: { $exists: true } }).select('+residence +emergencyPhone').sort({ createdAt: -1 }).limit(200).lean();
    const ids = riders.map(row => row._id);
    const [locations, docs, offers] = await Promise.all([
      RiderLocation.find({ rider: { $in: ids }, expiresAt: { $gt: new Date() } }).lean(),
      RiderDocument.find({ rider: { $in: ids } }).select('rider kind').lean(),
      DeliveryAssignment.find({ active: true }).select('rider order state orderNumber').lean(),
    ]);
    res.json({ riders, locations, documents: docs, assignments: offers });
  });
  router.get('/riders/:id/documents/:kind', validate(z.object({ id, kind: docKind }), 'params'), async (req, res) => {
    const doc = await RiderDocument.findOne({ rider: req.params.id, kind: req.params.kind }).select('+encrypted +iv +tag');
    if (!doc) fail(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
    const bytes = decryptRiderDocument(doc);
    await DeliveryEvent.create({ rider: doc.rider, actor: req.user.id, action: 'document-viewed', detail: doc.kind });
    res.set('Cache-Control', 'no-store').attachment(`${doc.kind}.${{ 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' }[doc.mime]}`).type(doc.mime)
      .send(bytes);
  });
  router.put('/riders/:id/approval', validate(z.object({ id }), 'params'), validate(z.object({
    approval: z.enum(['approved', 'rejected', 'suspended', 'pending']), detail: z.string().trim().min(3).max(400),
  })), async (req, res) => {
    const { approval, detail } = req.body;
    await runInTransaction(async session => {
      const rider = await Rider.findOne({ _id: req.params.id, approval: { $exists: true } }).session(session);
      if (!rider) fail(404, 'RIDER_NOT_FOUND', 'Rider not found.');
      if (approval === 'approved') {
        const required = ['photo', 'identity', 'bank', ...(rider.vehicle === 'bicycle' ? [] : ['licence'])];
        const uploaded = await RiderDocument.distinct('kind', { rider: rider._id }).session(session);
        if (!required.every(kind => uploaded.includes(kind))) fail(409, 'DOCUMENTS_REQUIRED', 'Required verification documents are missing.');
      } else if (await DeliveryAssignment.exists({ rider: rider._id, active: true }).session(session)) {
        fail(409, 'ACTIVE_DELIVERY', 'Resolve the rider’s active assignment before changing approval.');
      }
      rider.approval = approval;
      rider.online = false;
      await rider.save({ session });
      await RiderLocation.deleteOne({ rider: rider._id }).session(session);
      await DeliveryEvent.create([{ rider: rider._id, actor: req.user.id, action: `approval:${approval}`, detail }], { session });
    });
    if (approval !== 'approved') getIo()?.in(`rider:${req.params.id}`).disconnectSockets(true);
    res.status(204).end();
  });
  router.put('/riders/:id/operating-area', validate(z.object({ id }), 'params'), validate(z.object({
    villageId: id, reason: z.string().trim().min(3).max(400),
  })), async (req, res) => {
    await runInTransaction(async session => {
      const rider = await Rider.findById(req.params.id).session(session);
      if (!rider?.approval) fail(404, 'RIDER_NOT_FOUND', 'Rider not found.');
      if (await DeliveryAssignment.exists({ rider: rider._id, active: true }).session(session)) fail(409, 'ACTIVE_DELIVERY', 'Resolve the current assignment first.');
      if (!await Village.exists({ _id: req.body.villageId, active: true }).session(session)) fail(404, 'VILLAGE_NOT_FOUND', 'Village not found.');
      rider.village = req.body.villageId;
      rider.store = null;
      rider.online = false;
      await rider.save({ session });
      await RiderLocation.deleteOne({ rider: rider._id }).session(session);
      await DeliveryEvent.create([{ rider: rider._id, actor: req.user.id, action: 'operating-area', detail: req.body.reason }], { session });
    });
    getIo()?.to(`rider:${req.params.id}`).emit('delivery:updated');
    res.status(204).end();
  });
  router.put('/riders/:id/availability', validate(z.object({ id }), 'params'), validate(z.object({
    available: z.boolean(), reason: z.string().trim().min(3).max(400),
  })), async (req, res) => {
    await runInTransaction(async session => {
      const result = await Rider.updateOne({ _id: req.params.id, approval: { $exists: true } }, { $set: { available: req.body.available } }, { session });
      if (!result.matchedCount) fail(404, 'RIDER_NOT_FOUND', 'Rider not found.');
      await DeliveryEvent.create([{ rider: req.params.id, actor: req.user.id, action: 'availability-override', detail: req.body.reason }], { session });
    });
    getIo()?.to(`rider:${req.params.id}`).emit('delivery:updated');
    res.status(204).end();
  });
  router.get('/settings', async (_req, res) => res.json({ settings: await dispatchSettings() }));
  router.put('/settings', validate(z.object({
    automatic: z.boolean(), offerSeconds: z.number().int().min(15).max(600), searchMetres: z.number().int().min(100).max(20000),
    basePaise: z.number().int().min(0).max(1_000_000), perKmPaise: z.number().int().min(0).max(1_000_000),
    peakBonusPaise: z.number().int().min(0).max(1_000_000).optional(),
    peakStartMinute: z.number().int().min(0).max(1439).optional(),
    peakEndMinute: z.number().int().min(0).max(1439).optional(),
    cashLimitPaise: z.number().int().min(0).max(100_000_000).nullable().optional(),
    idleLocationSeconds: z.number().int().min(30).max(60).optional(),
    activeLocationSeconds: z.number().int().min(5).max(10).optional(),
    codeMinutes: z.number().int().min(5).max(1440).optional(),
    codeAttempts: z.number().int().min(1).max(10).optional(),
    vehicleTypes: z.array(vehicle).min(1).max(3),
  })), async (req, res) => {
    await runInTransaction(async session => {
      const entries = Object.entries(req.body).map(([key, value]) => [`riderDispatch.${key}`, value]);
      await BusinessSettings.updateOne({ key: 'default' }, { $set: Object.fromEntries(entries) }, { upsert: true, session });
      await DeliveryEvent.create([{ actor: req.user.id, action: 'dispatch-settings', detail: JSON.stringify(req.body) }], { session });
    });
    res.status(204).end();
  });
  router.post('/offers', validate(z.object({ orderId: id, riderId: id })), async (req, res) => {
    res.status(201).json({ assignment: await offerDelivery({ ...req.body, actor: req.user, io: getIo() }) });
  });
  router.post('/offers/:id/release', validate(z.object({ id }), 'params'), async (req, res) => {
    res.json({ assignment: await closeOffer(req.params.id, 'reassigned', { actor: req.user, io: getIo() }) });
  });
  router.post('/assignments/:id/resolve', validate(z.object({ id }), 'params'), validate(z.object({
    operation: z.enum(['reissue-code', 'complete-exception', 'record-return']),
    reason: z.string().trim().min(8).max(400),
    refundReference: z.string().trim().min(3).max(100).optional(),
  })), async (req, res) => {
    res.json({ assignment: await resolveDelivery({ id: req.params.id, ...req.body, actor: req.user.id, io: getIo() }) });
  });
  router.post('/assignments/:id/handover', validate(z.object({ id }), 'params'), validate(z.object({
    recipient: id, reason: z.string().trim().min(8).max(400),
  })), async (req, res) => {
    res.json({ assignment: await handoverDelivery({ id: req.params.id, ...req.body, actor: req.user.id, io: getIo() }) });
  });
  router.get('/exceptions', async (_req, res) => {
    res.json({ events: await DeliveryEvent.find({ action: { $in: ['report', 'location-jump'] } }).sort({ createdAt: -1 }).limit(100).lean() });
  });
  router.get('/riders/:id/finance', validate(z.object({ id }), 'params'), async (req, res) => {
    const rider = await Rider.findById(req.params.id);
    if (!rider) fail(404, 'RIDER_NOT_FOUND', 'Rider not found.');
    res.json(await finances(rider._id));
  });
  router.post('/riders/:id/finance', validate(z.object({ id }), 'params'), validate(z.object({
    kind: z.enum(['deposit', 'payout', 'incentive', 'deduction']), amountPaise: z.number().int().positive().max(100_000_000),
    reference: z.string().trim().min(3).max(100),
  })), async (req, res) => {
    const { kind, amountPaise, reference } = req.body;
    const key = `${kind}:${req.params.id}:${reference}`;
    await runInTransaction(async session => {
      const rider = await Rider.findOneAndUpdate({ _id: req.params.id }, { $currentDate: { updatedAt: true } }, { session });
      if (!rider) fail(404, 'RIDER_NOT_FOUND', 'Rider not found.');
      const prior = await RiderLedger.findOne({ key }).session(session);
      if (prior) {
        if (prior.amountPaise !== amountPaise) fail(409, 'FINANCE_CONFLICT', 'This reference was used for a different amount.');
        return;
      }
      if (kind !== 'incentive') {
        const credits = kind === 'deposit' ? ['collection'] : ['earning', 'incentive'];
        const debits = kind === 'deposit' ? ['deposit'] : ['payout', 'deduction'];
        const rows = await RiderLedger.aggregate([{ $match: { rider: rider._id, kind: { $in: [...credits, ...debits] } } }, {
          $group: { _id: null, balance: { $sum: { $cond: [{ $in: ['$kind', credits] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] } } },
        }]).session(session);
        if ((rows[0]?.balance || 0) < amountPaise) fail(409, 'INSUFFICIENT_BALANCE', 'Amount exceeds the outstanding balance.');
      }
      await RiderLedger.create([{ rider: rider._id, kind, amountPaise, key, actor: req.user.id }], { session });
      await DeliveryEvent.create([{ rider: rider._id, actor: req.user.id, action: kind, detail: reference }], { session });
      const user = await User.findOne({ riderId: rider._id, role: 'rider' }).select('_id').session(session);
      if (user && ['deposit', 'payout'].includes(kind)) {
        await Notification.create([{ user: user._id, title: kind === 'deposit' ? 'Cash deposit recorded' : 'Rider payout recorded', body: reference }], { session });
      }
    });
    res.status(204).end();
  });
  return router;
}

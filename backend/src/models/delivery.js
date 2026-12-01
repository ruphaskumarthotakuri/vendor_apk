import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const ref = (modelName, options = {}) => ({ type: Schema.Types.ObjectId, ref: modelName, ...options });

const session = new Schema({
  user: ref('User', { required: true, index: true }),
  refreshHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
}, { timestamps: true });

const point = new Schema({
  type: { type: String, enum: ['Point'], default: 'Point' },
  coordinates: { type: [Number], required: true },
}, { _id: false });

const location = new Schema({
  rider: ref('Rider', { required: true, unique: true }),
  point: { type: point, required: true },
  capturedAt: { type: Date, required: true },
  accuracy: { type: Number, required: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});
location.index({ point: '2dsphere' });

const challenge = new Schema({
  nonce: String,
  expiresAt: Date,
  attempts: { type: Number, default: 0 },
  limit: { type: Number, default: 5 },
}, { _id: false });

const assignment = new Schema({
  order: ref('Order', { required: true }),
  rider: ref('Rider', { required: true }),
  store: ref('Store', { required: true }),
  active: { type: Boolean, default: true },
  state: { type: String, required: true, index: true },
  orderNumber: { type: String, required: true },
  storeName: { type: String, required: true },
  estimatedMinutes: { type: Number, required: true },
  pickupMetres: { type: Number, required: true },
  deliveryMetres: { type: Number, required: true },
  earningsPaise: { type: Number, required: true },
  earningsBreakdown: { basePaise: Number, distancePaise: Number, bonusPaise: Number },
  cashDuePaise: { type: Number, required: true },
  expiresAt: { type: Date, required: true, index: true },
  availableAfter: Date,
  pickupCode: challenge,
  deliveryCode: challenge,
  cashCollectedAt: Date,
  completedAt: Date,
}, { timestamps: true });
assignment.index({ order: 1 }, { name: 'one_active_delivery_per_order', unique: true, partialFilterExpression: { active: true } });
assignment.index({ rider: 1 }, { name: 'one_active_delivery_per_rider', unique: true, partialFilterExpression: { active: true } });
assignment.index({ order: 1, createdAt: -1 });
assignment.index({ rider: 1, createdAt: -1 });

const event = new Schema({
  assignment: ref('DeliveryAssignment', { index: true }),
  rider: ref('Rider', { index: true }),
  actor: ref('User'),
  action: { type: String, required: true },
  detail: String,
  requestKey: String,
  fingerprint: { type: String, select: false },
}, { timestamps: true });

const ledger = new Schema({
  rider: ref('Rider', { required: true, index: true }),
  order: ref('Order'),
  kind: { type: String, enum: ['collection', 'deposit', 'earning', 'payout', 'incentive', 'deduction'], required: true },
  key: { type: String, required: true, unique: true },
  amountPaise: { type: Number, required: true, min: 0 },
  actor: ref('User'),
}, { timestamps: true });

export const RiderSession = model('RiderSession', session);
export const RiderLocation = model('RiderLocation', location);
export const DeliveryAssignment = model('DeliveryAssignment', assignment);
export const DeliveryEvent = model('DeliveryEvent', event);
export const RiderLedger = model('RiderLedger', ledger);

const document = new Schema({
  rider: ref('Rider', { required: true }),
  kind: { type: String, required: true },
  mime: { type: String, required: true },
  encrypted: { type: Buffer, required: true, select: false },
  iv: { type: String, required: true, select: false },
  tag: { type: String, required: true, select: false },
}, { timestamps: true });
document.index({ rider: 1, kind: 1 }, { unique: true });
export const RiderDocument = model('RiderDocument', document);

import mongoose from 'mongoose';
import { canonicalRiderPhone, orderStatuses, riderPhoneAliases } from '../domain.js';

const { Schema, model } = mongoose;

const pointSchema = new Schema({
  type: { type: String, enum: ['Point'], required: true, default: 'Point' },
  coordinates: {
    type: [Number],
    required: true,
    validate: {
      validator: v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite),
      message: 'Coordinates must be [lng, lat].',
    },
  },
}, { _id: false });

const userSchema = new Schema({
  role: { type: String, enum: ['admin', 'rider', 'customer', 'vendor'], required: true },
  vendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', default: null },
  name: { type: String, trim: true, default: '' },
  email: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
  phone: { type: String, trim: true, sparse: true, unique: true },
  passwordHash: { type: String, select: false },
  vendorPasswordVersion: { type: Number, default: 0 },
  vendorResetHash: { type: String, select: false },
  vendorResetExpiresAt: { type: Date, select: false },
  storeIds: [{ type: Schema.Types.ObjectId, ref: 'Store' }],
  riderId: { type: Schema.Types.ObjectId, ref: 'Rider' },
  deviceTokens: [{
    token: { type: String, required: true },
    platform: { type: String, enum: ['android', 'ios', 'web', 'expo'], default: 'expo' },
    updatedAt: { type: Date, default: Date.now },
  }],
  favorites: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
  active: { type: Boolean, default: true },
}, { timestamps: true });

const villageSchema = new Schema({
  name: { type: String, required: true, trim: true },
  district: { type: String, trim: true, default: '' },
  state: { type: String, trim: true, default: '' },
  pinCode: { type: String, trim: true, default: '' },
  center: { type: pointSchema, required: true },
  active: { type: Boolean, default: true },
}, { timestamps: true });
villageSchema.index({ center: '2dsphere' });

const vendorSchema = new Schema({
  name: { type: String, required: true, trim: true },
  contactName: { type: String, trim: true, default: '' },
  phone: { type: String, trim: true, required: true },
  email: { type: String, trim: true, lowercase: true, default: '' },
  registrationStatus: { type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'approved' },
  commissionPercent: { type: Number, default: 10, min: 0, max: 100 },
  bankDetails: {
    accountNumber: { type: String, default: '' },
    ifsc: { type: String, default: '' },
    accountName: { type: String, default: '' },
    upiId: { type: String, default: '' },
  },
  documents: [{ docType: String, url: String, uploadedAt: { type: Date, default: Date.now } }],
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  active: { type: Boolean, default: true },
}, { timestamps: true });

const storeHourSchema = new Schema({
  weekday: { type: Number, min: 0, max: 6, required: true },
  start: { type: Number, min: 0, max: 1440, required: true },
  end: { type: Number, min: 0, max: 1440, required: true },
}, { _id: false });

const storeSchema = new Schema({
  village: { type: Schema.Types.ObjectId, ref: 'Village', required: true, index: true },
  vendor: { type: Schema.Types.ObjectId, ref: 'Vendor', required: true },
  name: { type: String, required: true, trim: true },
  location: { type: pointSchema, required: true },
  radiusMetres: { type: Number, required: true, min: 100, max: 3000, default: 3000 },
  hours: { type: [storeHourSchema], default: () => Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: 360, end: 1380 })) },
  deliveryPolicy: {
    minimumPaise: { type: Number, default: 0, min: 0 },
    deliveryPaise: { type: Number, default: 2000, min: 0 },
    freeAbovePaise: { type: Number, default: null },
  },
  maxActiveOrders: { type: Number, default: 50, min: 1 },
  activeOrderCount: { type: Number, default: 0, min: 0 },
  active: { type: Boolean, default: true },
}, { timestamps: true });
storeSchema.index({ location: '2dsphere' });

const productSchema = new Schema({
  sku: { type: String, required: true, unique: true, trim: true },
  name: { type: String, required: true, trim: true },
  nameTe: { type: String, trim: true, default: '' },
  aliases: [{ type: String, trim: true }],
  category: { type: String, trim: true, default: 'general' },
  unit: { type: String, trim: true, default: '1 unit' },
  description: { type: String, trim: true, default: '' },
  imageUrl: { type: String, trim: true, default: '' },
  mrpPaise: { type: Number, required: true, min: 1 },
  pricePaise: { type: Number, required: true, min: 1 },
  variants: [{
    label: { type: String, required: true, trim: true },
    sku: { type: String, required: true, trim: true },
    mrpPaise: { type: Number, required: true, min: 1 },
    pricePaise: { type: Number, required: true, min: 1 },
  }],
  active: { type: Boolean, default: true },
}, { timestamps: true });

const inventorySchema = new Schema({
  store: { type: Schema.Types.ObjectId, ref: 'Store', required: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  availableQty: { type: Number, required: true, min: 0, default: 0 },
  reservedQty: { type: Number, required: true, min: 0, default: 0 },
  pricePaise: { type: Number, min: 1 },
  mrpPaise: { type: Number, min: 1 },
  active: { type: Boolean, default: true },
}, { timestamps: true });
inventorySchema.index({ store: 1, product: 1 }, { unique: true });

const couponSchema = new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  type: { type: String, enum: ['fixed', 'percent', 'delivery'], required: true },
  value: { type: Number, required: true, min: 0 },
  minimumPaise: { type: Number, default: 0, min: 0 },
  maximumPaise: { type: Number, default: null },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  firstOrder: { type: Boolean, default: false },
  villageIds: [{ type: Schema.Types.ObjectId, ref: 'Village' }],
  active: { type: Boolean, default: true },
}, { timestamps: true });

const riderSchema = new Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, unique: true, trim: true },
  village: { type: Schema.Types.ObjectId, ref: 'Village', required: true, index: true },
  store: { type: Schema.Types.ObjectId, ref: 'Store', default: null },
  active: { type: Boolean, default: true },
  available: { type: Boolean, default: true },
  approval: { type: String, enum: ['pending', 'approved', 'rejected', 'suspended'] },
  online: { type: Boolean, default: false },
  vehicle: { type: String, enum: ['motorcycle', 'scooter', 'bicycle'] },
  vehicleNumber: String,
  residence: { type: String, select: false },
  emergencyPhone: { type: String, select: false },
}, { timestamps: true });

riderSchema.statics.existsForPhone = async function (phone, session) {
  return this.exists({ phone: { $in: riderPhoneAliases(canonicalRiderPhone(phone)) } }).session(session ?? null);
};

const addressSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  label: { type: String, trim: true, default: 'Home' },
  line1: { type: String, required: true, trim: true },
  landmark: { type: String, trim: true, default: '' },
  phone: String,
  instructions: String,
  village: { type: Schema.Types.ObjectId, ref: 'Village', default: null },
  location: { type: pointSchema, required: true },
  isDefault: { type: Boolean, default: false },
}, { timestamps: true });

const cartSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  store: { type: Schema.Types.ObjectId, ref: 'Store', default: null },
  address: { type: Schema.Types.ObjectId, ref: 'Address', default: null },
  couponCode: { type: String, uppercase: true, trim: true, default: null },
  items: [{
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, min: 1 },
  }],
}, { timestamps: true });

const orderItemSchema = new Schema({
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  sku: { type: String, required: true },
  name: { type: String, required: true },
  unit: { type: String, default: '' },
  mrpPaise: { type: Number, required: true },
  pricePaise: { type: Number, required: true },
  quantity: { type: Number, required: true, min: 1 },
  lineTotalPaise: { type: Number, required: true },
}, { _id: false });

const orderSchema = new Schema({
  orderNumber: { type: String, required: true, unique: true },
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  store: { type: Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  village: { type: Schema.Types.ObjectId, ref: 'Village', required: true },
  rider: { type: Schema.Types.ObjectId, ref: 'Rider', default: null, index: true },
  riderAssignment: { type: Schema.Types.ObjectId, ref: 'DeliveryAssignment', default: null },
  dispatchRetryAt: { type: Date, default: null },
  dispatchIssue: String,
  idempotencyKey: { type: String, required: true },
  requestHash: { type: String, required: true },
  status: { type: String, enum: orderStatuses, required: true, index: true },
  paymentMethod: { type: String, enum: ['cod', 'upi'], required: true },
  paymentStatus: { type: String, enum: ['pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded'], required: true },
  reservationStatus: { type: String, enum: ['reserved', 'consumed', 'released'], default: 'reserved' },
  reservationExpiresAt: { type: Date, default: null, index: true },
  capacityReleased: { type: Boolean, default: false },
  couponCode: { type: String, default: null },
  items: { type: [orderItemSchema], required: true },
  pricing: {
    subtotalPaise: { type: Number, required: true },
    mrpPaise: { type: Number, required: true },
    discountPaise: { type: Number, required: true },
    deliveryPaise: { type: Number, required: true },
    totalPaise: { type: Number, required: true },
  },
  storeSnapshot: {
    name: String,
    radiusMetres: Number,
    location: pointSchema,
  },
  addressSnapshot: {
    label: String,
    line1: String,
    landmark: String,
    phone: String,
    instructions: String,
    location: pointSchema,
    distanceMetres: Number,
  },
  codCollection: {
    collectedAt: Date,
    collectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    amountPaise: Number,
    receiptRef: String,
  },
  timeline: [{
    status: String,
    at: { type: Date, default: Date.now },
    actorId: Schema.Types.ObjectId,
    note: String,
  }],
  deliveredAt: Date,
  vendorSettlement: { type: Schema.Types.ObjectId, ref: 'Settlement', default: null },
  cancelledAt: Date,
  cancelReason: String,
  rating: {
    score: { type: Number, min: 1, max: 5 },
    comment: { type: String, trim: true, default: '' },
    ratedAt: Date,
  },
}, { timestamps: true });
orderSchema.index({ customer: 1, idempotencyKey: 1 }, { unique: true });

const paymentSchema = new Schema({
  order: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  method: { type: String, enum: ['cod', 'upi'], required: true },
  provider: { type: String, required: true },
  amountPaise: { type: Number, required: true },
  status: { type: String, enum: ['pending', 'authorized', 'captured', 'failed', 'refunded'], default: 'pending', index: true },
}, { timestamps: true });

const refundSchema = new Schema({
  order: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  payment: { type: Schema.Types.ObjectId, ref: 'Payment', required: true },
  amountPaise: { type: Number, required: true, min: 1 },
  reason: { type: String, default: '' },
  idempotencyKey: { type: String, required: true },
  status: { type: String, enum: ['pending', 'processed', 'failed'], default: 'pending' },
  manualReceiptRef: String,
  initiatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
refundSchema.index({ order: 1, idempotencyKey: 1 }, { unique: true });

const notificationSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  order: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
  title: { type: String, required: true },
  body: { type: String, required: true },
  data: { type: Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ['pending', 'sent', 'failed', 'skipped'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  lastError: { type: String, default: '' },
  sentAt: Date,
  readAt: Date,
  pushLeaseUntil: Date,
}, { timestamps: true });

const categorySchema = new Schema({
  name: { type: String, required: true, trim: true },
  nameTe: { type: String, trim: true, default: '' },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  imageUrl: { type: String, trim: true, default: '' },
  sortOrder: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
}, { timestamps: true });

const promotionSchema = new Schema({
  title: { type: String, required: true, trim: true },
  titleTe: { type: String, trim: true, default: '' },
  subtitle: { type: String, trim: true, default: '' },
  badge: { type: String, trim: true, default: '' },
  imageUrl: { type: String, trim: true, default: '' },
  couponCode: { type: String, uppercase: true, trim: true, default: '' },
  villageIds: [{ type: Schema.Types.ObjectId, ref: 'Village' }],
  startsAt: { type: Date, default: Date.now },
  endsAt: { type: Date, default: () => new Date(Date.now() + 30 * 86_400_000) },
  active: { type: Boolean, default: true },
}, { timestamps: true });

const supportTicketSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  order: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
  subject: { type: String, required: true, trim: true },
  message: { type: String, required: true, trim: true },
  status: { type: String, enum: ['open', 'in_progress', 'resolved'], default: 'open', index: true },
  adminNote: { type: String, trim: true, default: '' },
  resolvedAt: Date,
  assignedAdmin: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  internalNotes: [{ _id: false, author: { type: Schema.Types.ObjectId, ref: 'User' }, text: String, at: Date }],
}, { timestamps: true });

const coverageRequestSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  phone: { type: String, trim: true, default: '' },
  villageName: { type: String, required: true, trim: true },
  landmark: { type: String, trim: true, default: '' },
  location: { type: pointSchema, required: true },
  status: { type: String, enum: ['pending', 'reviewed', 'planned', 'resolved'], default: 'pending' },
  adminNote: { type: String, trim: true, default: '' },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
}, { timestamps: true });

const adminAuditSchema = new Schema({
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: { type: String, required: true },
  target: String,
  summary: String,
}, { timestamps: true });
adminAuditSchema.index({ createdAt: -1, _id: -1 });

const businessSettingsSchema = new Schema({
  key: { type: String, unique: true, default: 'default' },
  brandName: { type: String, default: 'GramBasket' },
  supportPhone: { type: String, default: '+91 80000 12345' },
  supportEmail: { type: String, default: 'support@grambasket.in' },
  defaultDeliveryPaise: { type: Number, default: 1500, min: 0 },
  defaultMinimumPaise: { type: Number, default: 5000, min: 0 },
  defaultFreeAbovePaise: { type: Number, default: 29900, min: 0 },
  maxRadiusMetres: { type: Number, default: 3000, min: 100, max: 3000 },
  estimatedDeliveryMinutes: { type: Number, default: 18, min: 5, max: 120 },
  codEnabled: { type: Boolean, default: true },
  upiEnabled: { type: Boolean, default: false },
  riderDispatch: {
    automatic: { type: Boolean, default: false },
    offerSeconds: { type: Number, default: 60, min: 15, max: 600 },
    searchMetres: { type: Number, default: 3000, min: 100, max: 20000 },
    basePaise: { type: Number, min: 0 },
    perKmPaise: { type: Number, default: 0, min: 0 },
    peakBonusPaise: { type: Number, default: 0, min: 0 },
    peakStartMinute: { type: Number, default: 0, min: 0, max: 1439 },
    peakEndMinute: { type: Number, default: 0, min: 0, max: 1439 },
    cashLimitPaise: { type: Number, min: 0 },
    idleLocationSeconds: { type: Number, default: 45, min: 30, max: 60 },
    activeLocationSeconds: { type: Number, default: 8, min: 5, max: 10 },
    codeMinutes: { type: Number, default: 240, min: 5, max: 1440 },
    codeAttempts: { type: Number, default: 5, min: 1, max: 10 },
    vehicleTypes: { type: [String], default: ['motorcycle', 'scooter', 'bicycle'] },
  },
}, { timestamps: true });

const vendorRegistrationSchema = new Schema({
  ownerName: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true, default: '' },
  identityEmail: { type: String, unique: true, sparse: true, select: false },
  identityPhone: { type: String, unique: true, sparse: true, select: false },
  passwordHash: { type: String, select: false },
  shopName: { type: String, required: true, trim: true },
  shopCategory: { type: String, trim: true, default: 'grocery' },
  shopAddress: { type: String, trim: true, default: '' },
  villageName: { type: String, trim: true, default: '' },
  village: { type: Schema.Types.ObjectId, ref: 'Village' },
  pinCode: { type: String, trim: true, default: '' },
  coordinates: { type: [Number], default: [] },
  bankDetails: {
    accountNumber: { type: String, default: '' },
    ifsc: { type: String, default: '' },
    accountName: { type: String, default: '' },
    upiId: { type: String, default: '' },
  },
  documents: [{ docType: String, url: String, uploadedAt: { type: Date, default: Date.now } }],
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true },
  rejectionReason: { type: String, default: '' },
  adminNote: { type: String, default: '' },
  approvedVendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', default: null },
  approvedUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

const productApprovalRequestSchema = new Schema({
  vendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', required: true, index: true },
  storeId: { type: Schema.Types.ObjectId, ref: 'Store', required: true },
  submittedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  availableQty: { type: Number, default: 0, min: 0, max: 1_000_000 },
  product: {
    sku: String,
    name: { type: String, required: true },
    nameTe: { type: String, default: '' },
    category: { type: String, default: 'general' },
    unit: { type: String, default: '1 unit' },
    description: { type: String, default: '' },
    imageUrl: { type: String, default: '' },
    mrpPaise: { type: Number, required: true, min: 1 },
    pricePaise: { type: Number, required: true, min: 1 },
    aliases: [String],
    brand: { type: String, default: '' },
    barcode: { type: String, default: '' },
  },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  adminNote: { type: String, default: '' },
  approvedProductId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
}, { timestamps: true });

const inventoryLogSchema = new Schema({
  store: { type: Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  changeType: { type: String, enum: ['add', 'deduct', 'reserve', 'release', 'adjustment'], required: true },
  quantityBefore: { type: Number, required: true },
  quantityChange: { type: Number, required: true },
  quantityAfter: { type: Number, required: true },
  reason: { type: String, default: '' },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

const settlementSchema = new Schema({
  vendor: { type: Schema.Types.ObjectId, ref: 'Vendor', required: true, index: true },
  store: { type: Schema.Types.ObjectId, ref: 'Store', required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  grossSalesPaise: { type: Number, default: 0 },
  vendorDiscountPaise: { type: Number, default: 0 },
  platformCommissionPaise: { type: Number, default: 0 },
  refundDeductionsPaise: { type: Number, default: 0 },
  cashCollectedPaise: { type: Number, default: 0 },
  statementOrders: [{
    _id: false, orderNumber: String, deliveredAt: Date, grossPaise: Number, cashPaise: Number,
    discountPaise: Number, commissionPaise: Number, refundPaise: Number, netPaise: Number,
  }],
  netEarningsPaise: { type: Number, default: 0 },
  status: { type: String, enum: ['pending', 'processing', 'paid'], default: 'pending', index: true },
  paidAt: { type: Date, default: null },
  transactionRef: { type: String, default: '' },
}, { timestamps: true });

export const User = model('User', userSchema);
export const AdminAudit = model('AdminAudit', adminAuditSchema);
export const Village = model('Village', villageSchema);
export const Vendor = model('Vendor', vendorSchema);
export const Store = model('Store', storeSchema);
export const Product = model('Product', productSchema);
export const Inventory = model('Inventory', inventorySchema);
export const Coupon = model('Coupon', couponSchema);
export const Rider = model('Rider', riderSchema);
export const Address = model('Address', addressSchema);
export const Cart = model('Cart', cartSchema);
export const Order = model('Order', orderSchema);
export const Payment = model('Payment', paymentSchema);
export const Refund = model('Refund', refundSchema);
export const Notification = model('Notification', notificationSchema);
export const Category = model('Category', categorySchema);
export const Promotion = model('Promotion', promotionSchema);
export const SupportTicket = model('SupportTicket', supportTicketSchema);
export const CoverageRequest = model('CoverageRequest', coverageRequestSchema);
export const BusinessSettings = model('BusinessSettings', businessSettingsSchema);
export const VendorRegistration = model('VendorRegistration', vendorRegistrationSchema);
export const ProductApprovalRequest = model('ProductApprovalRequest', productApprovalRequestSchema);
export const InventoryLog = model('InventoryLog', inventoryLogSchema);
export const Settlement = model('Settlement', settlementSchema);

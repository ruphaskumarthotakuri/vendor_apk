import { z } from 'zod';
import { createHash } from 'node:crypto';
import { canonicalRiderPhone, orderStatuses } from '../domain.js';

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid ID.');
export const coordinates = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export const pinCode = z.string().trim().regex(/^(?:[1-9]\d{5})?$/, 'Enter a six-digit PIN code.');
export function isLegacyVendorPassword(value) {
  return createHash('sha256').update(value).digest('hex') === 'b7961a14bbcb8dfa912bd403defbc049d97d68769397e3d219c1bd83eec9741e';
}
export const vendorPassword = z.string().min(10).max(128)
  .refine(value => !isLegacyVendorPassword(value), 'Choose a different password.');
const phone = z.string().trim().transform(value => value.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^(?:\+91|91)?[6-9]\d{9}$/, 'Enter a valid Indian mobile number.'))
  .transform(canonicalRiderPhone);
const text = (max) => z.string().trim().max(max);
const optionalText = (max) => text(max).default('');

export const registration = z.object({
  ownerName: text(120).min(1), phone, email: text(254).toLowerCase().email(), password: vendorPassword,
  shopName: text(120).min(1), shopCategory: z.enum(['grocery', 'vegetables', 'dairy', 'supermarket']).default('grocery'),
  shopAddress: text(350).min(1), villageId: objectId, pinCode: pinCode.default(''), coordinates: coordinates.optional(),
  bankDetails: z.object({
    accountName: optionalText(120), accountNumber: z.string().trim().regex(/^(?:\d{6,20})?$/).default(''),
    ifsc: z.string().trim().toUpperCase().regex(/^(?:[A-Z]{4}0[A-Z0-9]{6})?$/).default(''),
  }).optional(),
}).refine(({ bankDetails: bank }) => !bank || !Object.values(bank).some(Boolean) || Object.values(bank).every(Boolean), {
  path: ['bankDetails'], message: 'Provide the account holder, account number, and IFSC together.',
});

const quantity = z.number().int().min(0).max(1_000_000);
const money = z.number().int().min(1).max(100_000_000);
const priceFields = { pricePaise: money, mrpPaise: money };
export const stockAdd = z.object({ productId: objectId, pricePaise: money, mrpPaise: money.optional(), availableQty: quantity.default(0) });
const stockFields = z.object({ ...priceFields, availableQty: quantity, active: z.boolean(), expectedQty: quantity, reason: text(150) }).partial();
const hasEdits = ({ availableQty, pricePaise, mrpPaise, active }) => [availableQty, pricePaise, mrpPaise, active].some(value => value !== undefined);
export const stockEdit = stockFields.refine(hasEdits, 'Enter at least one change.');
export const stockBatch = z.object({ updates: z.array(stockFields.extend({ productId: objectId }).refine(hasEdits)).min(1).max(50) })
  .refine(({ updates }) => new Set(updates.map(row => row.productId.toLowerCase())).size === updates.length, 'Each product may appear once.');

export const productRequest = z.object({ storeId: objectId, availableQty: quantity.default(0), product: z.object({
  name: text(120).min(1), nameTe: optionalText(120), sku: optionalText(80), category: text(80).min(1).default('general'), unit: text(80).min(1).default('1 unit'),
  pricePaise: money, mrpPaise: money.optional(), description: optionalText(1000),
  imageUrl: optionalText(500).refine(value => !value || /^https?:\/\//i.test(value) && URL.canParse(value), 'Enter a valid HTTP or HTTPS image URL.'),
}).transform(data => ({ ...data, mrpPaise: data.mrpPaise ?? data.pricePaise }))
  .refine(data => data.pricePaise <= data.mrpPaise, { path: ['pricePaise'], message: 'Selling price must not exceed MRP.' }) });

const minutes = z.number().int().min(0).max(1440);
export const storeEdit = z.object({ name: text(120).min(1), active: z.boolean(), hours: z.array(z.object({
  weekday: z.number().int().min(0).max(6), start: minutes.max(1439), end: minutes,
}).refine(hour => hour.start !== hour.end, 'Opening and closing times must differ.')).max(7) }).partial().strict()
  .refine(({ hours }) => !hours || new Set(hours.map(hour => hour.weekday)).size === hours.length, 'Use one schedule per day.');

const positiveInt = (max) => z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(max));
export const pagination = (limit) => z.object({ page: positiveInt(10_000).default(1), limit: positiveInt(100).default(limit), q: optionalText(100) });
export const dateRange = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine(({ from, to }) => !from || !to || from <= to, { path: ['to'], message: 'End date must be on or after the start date.' });
export const orderFilters = pagination(20).extend({ status: z.enum(orderStatuses).optional() }).and(dateRange);
export const escapeSearch = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function indiaDateRange({ from, to }) {
  return { ...(from && { $gte: new Date(`${from}T00:00:00+05:30`) }),
    ...(to && { $lt: new Date(Date.parse(`${to}T00:00:00+05:30`) + 86_400_000) }) };
}

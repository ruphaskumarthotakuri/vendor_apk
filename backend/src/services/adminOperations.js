import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { ApiError } from '../domain.js';
import { RiderLedger } from '../models/delivery.js';
import { Order, Product, Refund, Settlement } from '../models/index.js';

const alertRules = {
  accept: { status: ['placed'], minutes: 5 },
  assign: { status: ['confirmed', 'preparing', 'ready_for_pickup'], minutes: 15, unassigned: true },
  pickup: { status: ['ready_for_pickup', 'rider_assigned'], minutes: 15 },
};

export function overdueOrderFilter(kind, now = new Date()) {
  const rules = kind === 'any' ? Object.values(alertRules) : [alertRules[kind]];
  return { $or: rules.map(rule => ({
    status: { $in: rule.status }, ...(rule.unassigned && { rider: null, riderAssignment: null }),
    $expr: { $lte: [{ $ifNull: [{ $arrayElemAt: ['$timeline.at', -1] }, '$createdAt'] }, new Date(now.getTime() - rule.minutes * 60_000)] },
  })) };
}

export function orderAlerts(order, now = new Date()) {
  const stageAt = order.timeline?.at(-1)?.at ?? order.createdAt;
  return Object.entries(alertRules).filter(([, rule]) => rule.status.includes(order.status) &&
    (!rule.unassigned || !order.rider && !order.riderAssignment) && now - new Date(stageAt) >= rule.minutes * 60_000).map(([kind]) => kind);
}

export async function codReconciliation(period) {
  const [cashOrders, refunds, deposits, settlements] = await Promise.all([
    Order.find({ paymentMethod: 'cod', 'codCollection.collectedAt': period }).select('orderNumber store rider codCollection vendorSettlement').sort({ 'codCollection.collectedAt': 1 }).lean(),
    Refund.find({ status: 'processed', createdAt: period, manualReceiptRef: { $exists: true, $ne: '' } }).select('order amountPaise manualReceiptRef createdAt').populate('order', 'orderNumber').lean(),
    RiderLedger.find({ kind: 'deposit', createdAt: period }).select('rider amountPaise key createdAt').populate('rider', 'name').sort({ createdAt: 1 }).lean(),
    Settlement.find({ status: 'paid', paidAt: period }).select('vendor store paidAt transactionRef netEarningsPaise').populate('vendor', 'name').populate('store', 'name').sort({ paidAt: 1 }).lean(),
  ]);
  const collections = await RiderLedger.find({ order: { $in: cashOrders.map(order => order._id) }, kind: 'collection' }).select('order rider amountPaise').populate('rider', 'name').lean();
  const byOrder = new Map(collections.map(row => [String(row.order), row]));
  const orders = cashOrders.map(order => ({ ...order, riderCollection: byOrder.get(String(order._id)) ?? null }));
  const totals = {
    cashCollectedPaise: orders.reduce((sum, row) => sum + (row.codCollection?.amountPaise ?? 0), 0),
    riderCollectedPaise: collections.reduce((sum, row) => sum + row.amountPaise, 0),
    depositsPaise: deposits.reduce((sum, row) => sum + row.amountPaise, 0),
    refundsPaise: refunds.reduce((sum, row) => sum + row.amountPaise, 0),
    vendorPayoutsPaise: settlements.reduce((sum, row) => sum + row.netEarningsPaise, 0),
  };
  return { orders, refunds, deposits, settlements, totals };
}

const columns = ['sku', 'name', 'nameTe', 'category', 'unit', 'mrpPaise', 'pricePaise', 'imageUrl', 'aliases'];

export async function previewProductImport(csv, schema) {
  let records;
  try { records = parse(csv, { bom: true, skip_empty_lines: true, trim: true, info: true, relax_column_count: true }); }
  catch (error) { throw new ApiError(400, 'INVALID_CSV', `Invalid CSV near line ${error.lines || 1}. Check the quotes and delimiters.`); }
  const [first, ...data] = records;
  const headers = first?.record ?? [];
  const required = ['sku', 'name', 'mrpPaise', 'pricePaise'];
  if (headers.some(header => !columns.includes(header)) || new Set(headers).size !== headers.length || required.some(header => !headers.includes(header))) {
    throw new ApiError(400, 'INVALID_CSV', 'Use unique product columns and include sku, name, mrpPaise, and pricePaise.');
  }
  if (!data.length || data.length > 500) throw new ApiError(400, 'INVALID_CSV', 'Import between 1 and 500 product rows at a time.');
  const seen = new Set();
  const rows = data.map(({ record, info }) => {
    const fields = Object.fromEntries(headers.map((key, index) => [key, record[index] || '']));
    const input = { ...fields, mrpPaise: Number(fields.mrpPaise), pricePaise: Number(fields.pricePaise),
      ...(Object.hasOwn(fields, 'aliases') && { aliases: fields.aliases.split('|').map(value => value.trim()).filter(Boolean) }) };
    const result = schema.safeParse(input);
    const errors = result.success ? [] : result.error.issues.map(issue => `${issue.path.join('.') || 'Row'}: ${issue.message}`);
    if (record.length !== headers.length) errors.push('Column count does not match the header.');
    if (fields.sku && seen.has(fields.sku)) errors.push('Duplicate SKU in this file.');
    if (fields.imageUrl && !/^https?:\/\/|^\/assets\//i.test(fields.imageUrl)) errors.push('Image URL must use HTTP, HTTPS, or /assets/.');
    if (input.pricePaise > input.mrpPaise) errors.push('Selling price cannot exceed MRP.');
    seen.add(fields.sku);
    return { line: info.lines, sku: fields.sku, name: fields.name, errors,
      product: result.success ? Object.fromEntries(Object.keys(input).map(key => [key, result.data[key]])) : null };
  });
  const existing = new Set(await Product.distinct('sku', { sku: { $in: rows.map(row => row.sku) } }));
  return { hash: createHash('sha256').update(csv).digest('hex'), rows: rows.map(row => ({ ...row, action: existing.has(row.sku) ? 'update' : 'create' })) };
}

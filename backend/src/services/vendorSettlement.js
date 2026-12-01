import { ApiError } from '../domain.js';
import { runInTransaction } from '../db.js';
import { Order, Refund, Settlement, Store } from '../models/index.js';

export async function codStatementRows(filter, session = null) {
  const orders = await Order.find({ status: 'delivered', paymentMethod: 'cod', 'codCollection.collectedAt': { $exists: true }, ...filter })
    .select('orderNumber store deliveredAt pricing codCollection').populate({ path: 'store', select: 'vendor', populate: { path: 'vendor', select: 'commissionPercent' } })
    .sort({ deliveredAt: 1, _id: 1 }).session(session).lean();
  const refunds = await Refund.find({ order: { $in: orders.map(order => order._id) }, status: 'processed' })
    .select('order amountPaise').session(session).lean();
  const refundTotals = new Map();
  for (const refund of refunds) {
    const id = String(refund.order);
    refundTotals.set(id, (refundTotals.get(id) ?? 0) + refund.amountPaise);
  }
  return orders.map(order => {
    const grossPaise = order.pricing.subtotalPaise;
    const discountPaise = Math.min(grossPaise, order.pricing.discountPaise ?? 0);
    const salesPaise = grossPaise - discountPaise;
    const commissionPaise = Math.round(salesPaise * (order.store?.vendor?.commissionPercent ?? 10) / 100);
    const refundPaise = Math.min(salesPaise - commissionPaise, refundTotals.get(String(order._id)) ?? 0);
    return { id: order._id, orderNumber: order.orderNumber, deliveredAt: order.deliveredAt, grossPaise,
      cashPaise: order.codCollection.amountPaise ?? 0, deliveryPaise: order.pricing.deliveryPaise ?? 0,
      discountPaise, commissionPaise, refundPaise, netPaise: salesPaise - commissionPaise - refundPaise };
  });
}

export function sumCodRows(rows) {
  return rows.reduce((sum, row) => ({
    grossSalesPaise: sum.grossSalesPaise + row.grossPaise,
    vendorDiscountPaise: sum.vendorDiscountPaise + row.discountPaise,
    deliveryPaise: sum.deliveryPaise + row.deliveryPaise,
    cashCollectedPaise: sum.cashCollectedPaise + row.cashPaise,
    platformCommissionPaise: sum.platformCommissionPaise + row.commissionPaise,
    refundDeductionsPaise: sum.refundDeductionsPaise + row.refundPaise,
    netEarningsPaise: sum.netEarningsPaise + row.netPaise,
  }), { grossSalesPaise: 0, vendorDiscountPaise: 0, deliveryPaise: 0, cashCollectedPaise: 0,
    platformCommissionPaise: 0, refundDeductionsPaise: 0, netEarningsPaise: 0 });
}

export async function generateVendorSettlement(storeId, period) {
  return runInTransaction(async session => {
    const store = await Store.findById(storeId).select('vendor').session(session);
    if (!store) throw new ApiError(404, 'STORE_NOT_FOUND', 'Store not found.');
    const rows = await codStatementRows({ store: storeId, deliveredAt: period, vendorSettlement: null }, session);
    if (!rows.length) throw new ApiError(409, 'NO_UNSETTLED_ORDERS', 'No unsettled COD deliveries in this period.');
    const [settlement] = await Settlement.create([{ vendor: store.vendor, store: storeId,
      periodStart: period.$gte, periodEnd: new Date(period.$lt.getTime() - 1), ...sumCodRows(rows), statementOrders: rows }], { session });
    await Order.updateMany({ _id: { $in: rows.map(row => row.id) }, vendorSettlement: null }, {
      $set: { vendorSettlement: settlement._id },
    }, { session });
    return settlement;
  });
}

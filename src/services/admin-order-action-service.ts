import type { DatabaseSync } from 'node:sqlite';
import { createLogger } from '@/src/lib/logger';
import { runInTransaction } from '@/src/lib/sqlite-transaction';
import { nowIso } from '@/src/lib/time';
import { createOrderPaidEvent } from '@/src/services/event-service';
import {
  getOrderById,
  getOrderByOrderNo,
  markExpiredOrderPaidManually,
  markOrderPaid,
  transitionPendingOrderToCanceled
} from '@/src/services/order-service';
import { getReceiptById, updateReceiptMatchState } from '@/src/services/receipt-service';

export function attachReceiptToOrderManually(
  database: DatabaseSync,
  receiptId: string,
  orderId: string
): boolean {
  const receipt = getReceiptById(database, receiptId);
  const order = getOrderById(database, orderId);
  if (!receipt || !order) return false;
  if (receipt.archivedAt !== null || order.archivedAt !== null) return false;
  if (receipt.alipayAccountId !== order.alipayAccountId) return false;
  if (
    receipt.matchState !== 'orphan' &&
    receipt.matchState !== 'ambiguous' &&
    receipt.matchState !== 'unmatched'
  ) {
    return false;
  }
  if (order.status !== 'pending' && order.status !== 'expired') return false;
  const paidAt = nowIso();
  const attached = runInTransaction(database, () => {
    const currentOrder = getOrderById(database, order.id);
    const currentReceipt = getReceiptById(database, receipt.id);
    if (!currentOrder || !currentReceipt) return false;
    if (currentOrder.archivedAt !== null || currentReceipt.archivedAt !== null) return false;
    const updated =
      order.status === 'pending'
        ? markOrderPaid(database, order.id, receipt.id, paidAt)
        : markExpiredOrderPaidManually(database, order.id, receipt.id, paidAt);
    if (!updated) return false;
    updateReceiptMatchState(database, receipt.id, 'matched_manual', order.id);
    createOrderPaidEvent(
      database,
      { ...order, status: 'paid', paidAt, matchedReceiptId: receipt.id, closedAt: null },
      paidAt
    );
    return true;
  });
  if (attached) {
    createLogger('AdminOrderAction').info('Receipt attached to order manually', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId,
      orderNo: order.orderNo,
      outTradeNo: order.outTradeNo,
      previousStatus: order.status
    });
  }
  return attached;
}

export function markOrderPaidManually(database: DatabaseSync, orderNo: string): boolean {
  const order = getOrderByOrderNo(database, orderNo);
  if (!order || order.status !== 'pending') return false;
  const paidAt = nowIso();
  const marked = runInTransaction(database, () => {
    const updated = markOrderPaid(database, order.id, null, paidAt);
    if (!updated) return false;
    createOrderPaidEvent(
      database,
      { ...order, status: 'paid', paidAt, matchedReceiptId: null },
      paidAt
    );
    return true;
  });
  if (marked) {
    createLogger('AdminOrderAction').info('Order marked paid manually', {
      orderNo: order.orderNo,
      outTradeNo: order.outTradeNo
    });
  }
  return marked;
}

export function cancelOrderManually(database: DatabaseSync, orderNo: string): boolean {
  const order = getOrderByOrderNo(database, orderNo);
  if (!order || order.status !== 'pending') return false;
  const canceled = transitionPendingOrderToCanceled(database, order, nowIso());
  if (canceled) {
    createLogger('AdminOrderAction').info('Order canceled manually', {
      orderNo: order.orderNo,
      outTradeNo: order.outTradeNo
    });
  }
  return canceled;
}

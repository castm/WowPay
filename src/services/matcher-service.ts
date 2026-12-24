import type { DatabaseSync } from 'node:sqlite';
import { createLogger } from '@/src/lib/logger';
import { runInTransaction } from '@/src/lib/sqlite-transaction';
import { nowIso, parseShanghaiDateTimeToIso } from '@/src/lib/time';
import type { ReceiptRecord } from '@/src/lib/types';
import { createOrderPaidEvent } from '@/src/services/event-service';
import {
  getOrderById,
  markOrderPaid
} from '@/src/services/order-service';
import { updateReceiptMatchState } from '@/src/services/receipt-service';

interface PendingOrderCandidateRow {
  id: string;
  amount_cents: number;
  created_at: string;
  lock_expires_at: string;
}

const ONE_SECOND_MS = 1000;

function isRefundReceipt(receipt: ReceiptRecord): boolean {
  const type = receipt.receiptType ?? '';
  return type.includes('退款');
}

export function matchReceiptToOrder(
  database: DatabaseSync,
  receipt: ReceiptRecord
): { matched: boolean; state: string; orderId?: string } {
  const logger = createLogger('MatcherService');
  if (receipt.direction !== '收入' || isRefundReceipt(receipt)) {
    updateReceiptMatchState(database, receipt.id, 'ignored_not_income', null);
    logger.debug('Receipt ignored: non-income or refund', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId,
      direction: receipt.direction,
      receiptType: receipt.receiptType
    });
    return { matched: false, state: 'ignored_not_income' };
  }
  const receiptIso = parseShanghaiDateTimeToIso(receipt.transDt);
  const receiptTimeMs = receiptIso ? new Date(receiptIso).getTime() : Date.now();
  const pendingRows = database
    .prepare(
      "SELECT id, amount_cents, created_at, lock_expires_at FROM orders WHERE alipay_account_id = ? AND status = 'pending'"
    )
    .all(receipt.alipayAccountId) as unknown as PendingOrderCandidateRow[];
  logger.debug('Matching receipt against pending orders', {
    receiptId: receipt.id,
    accountLogId: receipt.accountLogId,
    amountCents: receipt.amountCents,
    transDt: receipt.transDt,
    pendingOrderCount: pendingRows.length
  });

  const candidates = pendingRows.filter((row) => {
    if (row.amount_cents !== receipt.amountCents) return false;
    const createdMs = Math.floor(new Date(row.created_at).getTime() / ONE_SECOND_MS) * ONE_SECOND_MS;
    const lockExpiresMs = new Date(row.lock_expires_at).getTime();
    return receiptTimeMs >= createdMs && receiptTimeMs <= lockExpiresMs;
  });

  if (candidates.length === 0) {
    updateReceiptMatchState(database, receipt.id, 'orphan', null);
    logger.debug('Receipt marked as orphan', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId,
      amountCents: receipt.amountCents,
      transDt: receipt.transDt
    });
    return { matched: false, state: 'orphan' };
  }
  if (candidates.length > 1) {
    updateReceiptMatchState(database, receipt.id, 'ambiguous', null);
    logger.warn('Receipt marked as ambiguous', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId,
      candidateCount: candidates.length
    });
    return { matched: false, state: 'ambiguous' };
  }

  const order = getOrderById(database, candidates[0].id);
  if (!order) {
    updateReceiptMatchState(database, receipt.id, 'orphan', null);
    logger.debug('Receipt marked as orphan: order missing', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId
    });
    return { matched: false, state: 'orphan' };
  }
  const paidAt = receiptIso ?? nowIso();
  const result = runInTransaction(database, () => {
    const updated = markOrderPaid(database, order.id, receipt.id, paidAt);
    if (!updated) {
      updateReceiptMatchState(database, receipt.id, 'already_paid', null);
      return { matched: false, state: 'already_paid' };
    }
    updateReceiptMatchState(database, receipt.id, 'matched', order.id);
    createOrderPaidEvent(database, order, paidAt);
    return { matched: true, state: 'matched', orderId: order.id };
  });
  if (result.matched) {
    logger.info('Receipt matched to order', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId,
      orderNo: order.orderNo,
      outTradeNo: order.outTradeNo,
      appId: order.appId,
      amountCents: receipt.amountCents,
      paidAt
    });
  } else {
    logger.debug('Receipt match skipped', {
      receiptId: receipt.id,
      accountLogId: receipt.accountLogId,
      state: result.state
    });
  }
  return result;
}

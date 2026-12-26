import type { DatabaseSync } from 'node:sqlite';
import { createLogger } from '@/src/lib/logger';
import { runInTransaction } from '@/src/lib/sqlite-transaction';
import { nowIso } from '@/src/lib/time';
import { getOrderByOrderNo } from '@/src/services/order-service';

export type ArchiveOrderFailureReason =
  | 'ORDER_NOT_FOUND'
  | 'ORDER_NOT_TERMINAL'
  | 'INFLIGHT_DELIVERIES'
  | 'ALREADY_ARCHIVED'
  | 'UNAUTHORIZED'
  | 'UNEXPECTED_ERROR';

export type ArchiveOrderResult =
  | {
      ok: true;
      archivedAt: string;
      archivedEvents: number;
      archivedDeliveries: number;
      archivedReceipts: number;
    }
  | { ok: false; reason: ArchiveOrderFailureReason; inflightDeliveryCount?: number };

export type RestoreOrderFailureReason =
  | 'ORDER_NOT_FOUND'
  | 'ALREADY_ACTIVE'
  | 'UNAUTHORIZED'
  | 'UNEXPECTED_ERROR';

export type RestoreOrderResult =
  | { ok: true; restoredEvents: number; restoredDeliveries: number; restoredReceipts: number }
  | { ok: false; reason: RestoreOrderFailureReason };

// Only terminal statuses may be archived; 'cancelled' is the legacy spelling.
const ARCHIVABLE_ORDER_STATUSES = new Set(['paid', 'expired', 'canceled', 'cancelled']);

export function archiveOrder(database: DatabaseSync, orderNo: string): ArchiveOrderResult {
  const result = runInTransaction<ArchiveOrderResult>(database, () => {
    const order = getOrderByOrderNo(database, orderNo);
    if (!order) return { ok: false, reason: 'ORDER_NOT_FOUND' };
    if (order.archivedAt !== null) return { ok: false, reason: 'ALREADY_ARCHIVED' };
    if (!ARCHIVABLE_ORDER_STATUSES.has(order.status)) {
      return { ok: false, reason: 'ORDER_NOT_TERMINAL' };
    }
    const inflightRow = database
      .prepare(
        `SELECT COUNT(*) AS total FROM webhook_deliveries d
         JOIN events e ON e.event_id = d.event_id
         WHERE e.order_id = ? AND d.status IN ('pending', 'retrying')`
      )
      .get(order.id) as { total: number } | undefined;
    const inflightDeliveryCount = Number(inflightRow?.total ?? 0);
    if (inflightDeliveryCount > 0) {
      return { ok: false, reason: 'INFLIGHT_DELIVERIES', inflightDeliveryCount };
    }
    const archivedAt = nowIso();
    database.prepare('UPDATE orders SET archived_at = ? WHERE id = ?').run(archivedAt, order.id);
    const eventsResult = database
      .prepare('UPDATE events SET archived_at = ? WHERE order_id = ? AND archived_at IS NULL')
      .run(archivedAt, order.id);
    const deliveriesResult = database
      .prepare(
        `UPDATE webhook_deliveries SET archived_at = ?
         WHERE event_id IN (SELECT event_id FROM events WHERE order_id = ?) AND archived_at IS NULL`
      )
      .run(archivedAt, order.id);
    const receiptsResult = database
      .prepare(
        `UPDATE receipts SET archived_at = ?
         WHERE archived_at IS NULL AND (id = ? OR matched_order_id = ?)`
      )
      .run(archivedAt, order.matchedReceiptId, order.id);
    return {
      ok: true,
      archivedAt,
      archivedEvents: Number(eventsResult.changes),
      archivedDeliveries: Number(deliveriesResult.changes),
      archivedReceipts: Number(receiptsResult.changes)
    };
  });
  if (result.ok) {
    createLogger('AdminOrderArchive').info('Order archived', {
      orderNo,
      archivedAt: result.archivedAt,
      archivedEvents: result.archivedEvents,
      archivedDeliveries: result.archivedDeliveries,
      archivedReceipts: result.archivedReceipts
    });
  }
  return result;
}

export function restoreOrder(database: DatabaseSync, orderNo: string): RestoreOrderResult {
  const result = runInTransaction<RestoreOrderResult>(database, () => {
    const order = getOrderByOrderNo(database, orderNo);
    if (!order) return { ok: false, reason: 'ORDER_NOT_FOUND' };
    if (order.archivedAt === null) return { ok: false, reason: 'ALREADY_ACTIVE' };
    const batchTimestamp = order.archivedAt;
    database.prepare('UPDATE orders SET archived_at = NULL WHERE id = ?').run(order.id);
    const eventsResult = database
      .prepare('UPDATE events SET archived_at = NULL WHERE order_id = ? AND archived_at = ?')
      .run(order.id, batchTimestamp);
    const deliveriesResult = database
      .prepare(
        `UPDATE webhook_deliveries SET archived_at = NULL
         WHERE event_id IN (SELECT event_id FROM events WHERE order_id = ?) AND archived_at = ?`
      )
      .run(order.id, batchTimestamp);
    const receiptsResult = database
      .prepare(
        `UPDATE receipts SET archived_at = NULL
         WHERE archived_at = ? AND (id = ? OR matched_order_id = ?)`
      )
      .run(batchTimestamp, order.matchedReceiptId, order.id);
    return {
      ok: true,
      restoredEvents: Number(eventsResult.changes),
      restoredDeliveries: Number(deliveriesResult.changes),
      restoredReceipts: Number(receiptsResult.changes)
    };
  });
  if (result.ok) {
    createLogger('AdminOrderArchive').info('Order restored', {
      orderNo,
      restoredEvents: result.restoredEvents,
      restoredDeliveries: result.restoredDeliveries,
      restoredReceipts: result.restoredReceipts
    });
  }
  return result;
}

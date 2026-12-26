'use server';

import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import {
  archiveOrder,
  restoreOrder,
  type ArchiveOrderResult,
  type RestoreOrderResult
} from '@/src/services/order-archive-service';

export async function archiveOrderAction(formData: FormData): Promise<ArchiveOrderResult> {
  const orderNo = String(formData.get('orderNo') ?? '').trim();
  const database = getDatabase();
  const result = archiveOrder(database, orderNo);
  const logger = createLogger('AdminOrderAction');
  if (result.ok) {
    logger.info('Order archived from admin', {
      orderNo,
      archivedAt: result.archivedAt,
      archivedEvents: result.archivedEvents,
      archivedDeliveries: result.archivedDeliveries,
      archivedReceipts: result.archivedReceipts
    });
  } else {
    logger.warn('Order archive ignored', {
      orderNo,
      reason: result.reason,
      inflightDeliveryCount: result.inflightDeliveryCount
    });
  }
  return result;
}

export async function restoreOrderAction(formData: FormData): Promise<RestoreOrderResult> {
  const orderNo = String(formData.get('orderNo') ?? '').trim();
  const database = getDatabase();
  const result = restoreOrder(database, orderNo);
  const logger = createLogger('AdminOrderAction');
  if (result.ok) {
    logger.info('Order restored from admin', {
      orderNo,
      restoredEvents: result.restoredEvents,
      restoredDeliveries: result.restoredDeliveries,
      restoredReceipts: result.restoredReceipts
    });
  } else {
    logger.warn('Order restore ignored', { orderNo, reason: result.reason });
  }
  return result;
}

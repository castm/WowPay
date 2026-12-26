'use server';

import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { requireAdminSession } from '@/src/services/admin-session';
import {
  archiveOrder,
  restoreOrder,
  type ArchiveOrderResult,
  type RestoreOrderResult
} from '@/src/services/order-archive-service';

function serializeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function archiveOrderAction(formData: FormData): Promise<ArchiveOrderResult> {
  const orderNo = String(formData.get('orderNo') ?? '').trim();
  const logger = createLogger('AdminOrderAction');
  const authenticated = await requireAdminSession();
  if (!authenticated) {
    logger.warn('Order archive rejected: unauthenticated', { orderNo });
    return { ok: false, reason: 'UNAUTHORIZED' };
  }
  try {
    const database = getDatabase();
    const result = archiveOrder(database, orderNo);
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
  } catch (error) {
    logger.error('Order archive failed unexpectedly', { orderNo, error: serializeError(error) });
    return { ok: false, reason: 'UNEXPECTED_ERROR' };
  }
}

export async function restoreOrderAction(formData: FormData): Promise<RestoreOrderResult> {
  const orderNo = String(formData.get('orderNo') ?? '').trim();
  const logger = createLogger('AdminOrderAction');
  const authenticated = await requireAdminSession();
  if (!authenticated) {
    logger.warn('Order restore rejected: unauthenticated', { orderNo });
    return { ok: false, reason: 'UNAUTHORIZED' };
  }
  try {
    const database = getDatabase();
    const result = restoreOrder(database, orderNo);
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
  } catch (error) {
    logger.error('Order restore failed unexpectedly', { orderNo, error: serializeError(error) });
    return { ok: false, reason: 'UNEXPECTED_ERROR' };
  }
}

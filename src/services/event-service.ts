import type { DatabaseSync } from 'node:sqlite';
import { createId, randomUUID } from '@/src/lib/ids';
import { formatCentsToAmount } from '@/src/lib/money';
import { nowIso } from '@/src/lib/time';
import type { OrderRecord, WebhookDeliveryRecord, WebhookEventRecord } from '@/src/lib/types';
import { getAppById } from '@/src/services/app-service';

type OrderEventType = 'order.paid' | 'order.expired' | 'order.canceled';
type OrderEventTimeField = 'paid_at' | 'expired_at' | 'canceled_at';

function mapEventRow(row: any): WebhookEventRecord {
  return {
    id: row.id,
    eventId: row.event_id,
    type: row.type,
    orderId: row.order_id,
    appId: row.app_id,
    payloadJson: row.payload_json,
    createdAt: row.created_at
  };
}

function mapDeliveryRow(row: any): WebhookDeliveryRecord {
  return {
    id: row.id,
    eventId: row.event_id,
    appId: row.app_id,
    url: row.url,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastStatusCode: row.last_status_code,
    lastResponse: row.last_response,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function createOrderEvent(
  database: DatabaseSync,
  order: OrderRecord,
  type: OrderEventType,
  timeField: OrderEventTimeField,
  eventTime: string
): WebhookEventRecord {
  const eventId = randomUUID();
  const id = createId('evt');
  const createdAt = nowIso();
  const payload = {
    id: eventId,
    type,
    created_at: createdAt,
    data: {
      order_no: order.orderNo,
      out_trade_no: order.outTradeNo,
      amount: formatCentsToAmount(order.amountCents),
      [timeField]: eventTime
    }
  };
  const payloadJson = JSON.stringify(payload);
  database
    .prepare(
      `INSERT INTO events (id, event_id, type, order_id, app_id, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, eventId, type, order.id, order.appId, payloadJson, createdAt);
  const app = getAppById(database, order.appId);
  if (app?.callbackUrl) {
    const deliveryId = createId('dlv');
    database
      .prepare(
        `INSERT INTO webhook_deliveries
         (id, event_id, app_id, url, status, attempts, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?)`
      )
      .run(deliveryId, eventId, order.appId, app.callbackUrl, createdAt, createdAt, createdAt);
  }
  return {
    id,
    eventId,
    type,
    orderId: order.id,
    appId: order.appId,
    payloadJson,
    createdAt
  };
}

export function createOrderPaidEvent(
  database: DatabaseSync,
  order: OrderRecord,
  paidAt: string
): WebhookEventRecord {
  return createOrderEvent(database, order, 'order.paid', 'paid_at', paidAt);
}

export function createOrderExpiredEvent(
  database: DatabaseSync,
  order: OrderRecord,
  expiredAt: string
): WebhookEventRecord {
  return createOrderEvent(database, order, 'order.expired', 'expired_at', expiredAt);
}

export function createOrderCanceledEvent(
  database: DatabaseSync,
  order: OrderRecord,
  canceledAt: string
): WebhookEventRecord {
  return createOrderEvent(database, order, 'order.canceled', 'canceled_at', canceledAt);
}

export function listEvents(database: DatabaseSync): WebhookEventRecord[] {
  const rows = database
    .prepare('SELECT * FROM events ORDER BY created_at DESC LIMIT 200')
    .all() as any[];
  return rows.map(mapEventRow);
}

export function listEventsByOrderId(database: DatabaseSync, orderId: string): WebhookEventRecord[] {
  const rows = database
    .prepare('SELECT * FROM events WHERE order_id = ? ORDER BY created_at DESC')
    .all(orderId) as any[];
  return rows.map(mapEventRow);
}

export function listDeliveries(database: DatabaseSync): WebhookDeliveryRecord[] {
  const rows = database
    .prepare('SELECT * FROM webhook_deliveries ORDER BY created_at DESC LIMIT 200')
    .all() as any[];
  return rows.map(mapDeliveryRow);
}

export function listDeliveriesByEventIds(
  database: DatabaseSync,
  eventIds: string[]
): WebhookDeliveryRecord[] {
  if (eventIds.length === 0) return [];
  const placeholders = eventIds.map(() => '?').join(', ');
  const rows = database
    .prepare(
      `SELECT * FROM webhook_deliveries WHERE event_id IN (${placeholders}) ORDER BY created_at DESC`
    )
    .all(...eventIds) as any[];
  return rows.map(mapDeliveryRow);
}

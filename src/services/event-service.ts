import type { DatabaseSync } from 'node:sqlite';
import {
  DELIVERY_STATUS_DESCRIPTORS,
  descriptorLabels,
  EVENT_TYPE_LABELS
} from '@/src/lib/admin-display-formatters';
import { createId, randomUUID } from '@/src/lib/ids';
import {
  archivedFilterDefinition,
  enumSearchExpression,
  queryPaginated,
  type ListFilterDefinition,
  type ListPage,
  type ListQuery
} from '@/src/lib/list-query';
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
    createdAt: row.created_at,
    archivedAt: row.archived_at ?? null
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
    updatedAt: row.updated_at,
    archivedAt: row.archived_at ?? null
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
    createdAt,
    archivedAt: null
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
    .prepare('SELECT * FROM events WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 200')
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
    .prepare(
      'SELECT * FROM webhook_deliveries WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 200'
    )
    .all() as any[];
  return rows.map(mapDeliveryRow);
}

const DELIVERY_STATUS_SEARCH_LABELS = descriptorLabels(DELIVERY_STATUS_DESCRIPTORS);

export const EVENT_LIST_FILTERS: ListFilterDefinition[] = [
  {
    key: 'type',
    label: '事件类型',
    options: Object.entries(EVENT_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    columnSql: 'e.type = ?'
  },
  archivedFilterDefinition('e.archived_at')
];

export const DELIVERY_LIST_FILTERS: ListFilterDefinition[] = [
  {
    key: 'status',
    label: '投递状态',
    options: Object.entries(DELIVERY_STATUS_DESCRIPTORS).map(([value, descriptor]) => ({
      value,
      label: descriptor.label
    })),
    columnSql: 'd.status = ?'
  },
  archivedFilterDefinition('d.archived_at')
];

export function searchEvents(
  database: DatabaseSync,
  query: ListQuery,
  filters: ListFilterDefinition[] = EVENT_LIST_FILTERS
): ListPage<WebhookEventRecord> {
  return queryPaginated<any, WebhookEventRecord>(
    database,
    {
      selectSql: 'SELECT e.*',
      fromSql: 'FROM events e',
      orderBySql: 'e.created_at DESC, e.id DESC',
      searchColumns: [
        'e.event_id',
        enumSearchExpression('e.type', EVENT_TYPE_LABELS),
        'e.app_id',
        'e.order_id',
        '(SELECT o.order_no FROM orders o WHERE o.id = e.order_id)',
        '(SELECT a.name FROM apps a WHERE a.id = e.app_id)'
      ],
      filters
    },
    query,
    mapEventRow
  );
}

export function searchDeliveries(
  database: DatabaseSync,
  query: ListQuery,
  filters: ListFilterDefinition[] = DELIVERY_LIST_FILTERS
): ListPage<WebhookDeliveryRecord> {
  return queryPaginated<any, WebhookDeliveryRecord>(
    database,
    {
      selectSql: 'SELECT d.*',
      fromSql: 'FROM webhook_deliveries d',
      orderBySql: 'd.created_at DESC, d.id DESC',
      searchColumns: [
        'd.event_id',
        'd.url',
        enumSearchExpression('d.status', DELIVERY_STATUS_SEARCH_LABELS),
        'd.app_id',
        'CAST(d.last_status_code AS TEXT)',
        '(SELECT a.name FROM apps a WHERE a.id = d.app_id)'
      ],
      filters
    },
    query,
    mapDeliveryRow
  );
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

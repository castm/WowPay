import { describe, expect, it } from 'vitest';
import { migrateDatabase, openDatabase } from '@/src/lib/db';
import { listDeliveries, listEvents } from '@/src/services/event-service';
import {
  archiveOrder,
  restoreOrder,
  type ArchiveOrderResult
} from '@/src/services/order-archive-service';
import { listOrders } from '@/src/services/order-service';
import { listReceipts } from '@/src/services/receipt-service';
import { attachReceiptToOrderManually } from '@/src/services/admin-order-action-service';
import { redeliverWebhookManually } from '@/src/worker/notifier';
import { getEarliestRelevantOrderCreatedAt } from '@/src/worker/poller';

type TestDatabase = ReturnType<typeof openDatabase>;

function setup(): TestDatabase {
  const database = openDatabase(':memory:');
  migrateDatabase(database);
  return database;
}

function insertOrder(
  database: TestDatabase,
  input: {
    id: string;
    orderNo: string;
    status: string;
    createdAt?: string;
    matchedReceiptId?: string | null;
  }
) {
  const createdAt = input.createdAt ?? '2026-01-01T00:00:00.000Z';
  database
    .prepare(
      `INSERT INTO orders
       (id, order_no, app_id, out_trade_no, amount_cents, status, alipay_account_id, qr_code_url,
        pay_deadline, lock_expires_at, closed_at, paid_at, matched_receipt_id, created_at, updated_at)
       VALUES (?, ?, 'app_1', ?, 100, ?, 'acct_1', 'http://localhost:3100/qr', ?, ?, NULL, ?, ?, ?, ?)`
    )
    .run(
      input.id,
      input.orderNo,
      `EXT_${input.id}`,
      input.status,
      createdAt,
      createdAt,
      input.status === 'paid' ? createdAt : null,
      input.matchedReceiptId ?? null,
      createdAt,
      createdAt
    );
}

function insertReceipt(
  database: TestDatabase,
  input: { id: string; accountLogId: string; matchState: string; matchedOrderId?: string | null }
) {
  database
    .prepare(
      `INSERT INTO receipts
       (id, alipay_account_id, account_log_id, alipay_order_no, merchant_order_no, direction, amount_cents,
        trans_dt, other_account, receipt_type, trans_memo, biz_desc, biz_nos, raw_json, matched_order_id,
        match_state, created_at)
       VALUES (?, 'acct_1', ?, NULL, NULL, '收入', 100, '2026-01-01 00:00:00', NULL, '转账', NULL, NULL, NULL, '{}', ?,
        ?, '2026-01-01T00:01:00.000Z')`
    )
    .run(input.id, input.accountLogId, input.matchedOrderId ?? null, input.matchState);
}

function insertEvent(
  database: TestDatabase,
  input: { id: string; orderId: string; type?: string; eventId?: string }
) {
  database
    .prepare(
      `INSERT INTO events (id, event_id, type, order_id, app_id, payload_json, created_at)
       VALUES (?, ?, ?, ?, 'app_1', '{}', '2026-01-01T00:02:00.000Z')`
    )
    .run(input.id, input.eventId ?? `uuid_${input.id}`, input.type ?? 'order.paid', input.orderId);
}

function insertDelivery(
  database: TestDatabase,
  input: { id: string; eventId: string; status: string; attempts?: number }
) {
  const now = '2026-01-01T00:03:00.000Z';
  database
    .prepare(
      `INSERT INTO webhook_deliveries
       (id, event_id, app_id, url, status, attempts, next_attempt_at, last_status_code, last_response,
        last_error, created_at, updated_at)
       VALUES (?, ?, 'app_1', 'https://example.com/hook', ?, ?, NULL, NULL, NULL, NULL, ?, ?)`
    )
    .run(input.id, input.eventId, input.status, input.attempts ?? 0, now, now);
}

function archivedAtOf(
  database: TestDatabase,
  table: 'orders' | 'receipts' | 'events' | 'webhook_deliveries',
  id: string
): string | null {
  const row = database.prepare(`SELECT archived_at FROM ${table} WHERE id = ?`).get(id) as
    | { archived_at: string | null }
    | undefined;
  return row?.archived_at ?? null;
}

function seedPaidOrderWithRelations(database: TestDatabase) {
  insertOrder(database, {
    id: 'ord_paid',
    orderNo: 'WP_PAID',
    status: 'paid',
    matchedReceiptId: 'rcp_matched'
  });
  insertReceipt(database, {
    id: 'rcp_matched',
    accountLogId: 'LOG_MATCHED',
    matchState: 'matched',
    matchedOrderId: 'ord_paid'
  });
  insertReceipt(database, {
    id: 'rcp_other',
    accountLogId: 'LOG_OTHER',
    matchState: 'orphan'
  });
  insertEvent(database, { id: 'evt_paid_1', orderId: 'ord_paid' });
  insertEvent(database, { id: 'evt_paid_2', orderId: 'ord_paid', type: 'order.expired' });
  insertDelivery(database, {
    id: 'dlv_paid_1',
    eventId: 'uuid_evt_paid_1',
    status: 'success',
    attempts: 1
  });
  insertDelivery(database, {
    id: 'dlv_paid_2',
    eventId: 'uuid_evt_paid_2',
    status: 'abandoned',
    attempts: 8
  });
  insertOrder(database, { id: 'ord_other', orderNo: 'WP_OTHER', status: 'expired' });
  insertEvent(database, { id: 'evt_other', orderId: 'ord_other', type: 'order.expired' });
  insertDelivery(database, {
    id: 'dlv_other',
    eventId: 'uuid_evt_other',
    status: 'success',
    attempts: 1
  });
}

function expectArchiveOk(result: ArchiveOrderResult) {
  if (!result.ok) throw new Error(`expected archive to succeed, got ${result.reason}`);
  return result;
}

describe('order archive service', () => {
  it('rejects pending orders without writing any archive timestamp', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_pending', orderNo: 'WP_PENDING', status: 'pending' });
    insertEvent(database, { id: 'evt_pending', orderId: 'ord_pending', type: 'order.expired' });

    expect(archiveOrder(database, 'WP_PENDING')).toEqual({
      ok: false,
      reason: 'ORDER_NOT_TERMINAL'
    });
    expect(archivedAtOf(database, 'orders', 'ord_pending')).toBeNull();
    expect(archivedAtOf(database, 'events', 'evt_pending')).toBeNull();
  });

  it('archives a paid order with its events, deliveries and matched receipt under one timestamp', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);

    const archived = expectArchiveOk(archiveOrder(database, 'WP_PAID'));
    expect(archived.archivedEvents).toBe(2);
    expect(archived.archivedDeliveries).toBe(2);
    expect(archived.archivedReceipts).toBe(1);
    expect(Number.isNaN(Date.parse(archived.archivedAt))).toBe(false);
    for (const [table, id] of [
      ['orders', 'ord_paid'],
      ['events', 'evt_paid_1'],
      ['events', 'evt_paid_2'],
      ['webhook_deliveries', 'dlv_paid_1'],
      ['webhook_deliveries', 'dlv_paid_2'],
      ['receipts', 'rcp_matched']
    ] as const) {
      expect(archivedAtOf(database, table, id)).toBe(archived.archivedAt);
    }
    expect(archivedAtOf(database, 'orders', 'ord_other')).toBeNull();
    expect(archivedAtOf(database, 'events', 'evt_other')).toBeNull();
    expect(archivedAtOf(database, 'webhook_deliveries', 'dlv_other')).toBeNull();
    expect(archivedAtOf(database, 'receipts', 'rcp_other')).toBeNull();
  });

  it('archives a receipt linked only through receipts.matched_order_id', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_manual', orderNo: 'WP_MANUAL', status: 'paid' });
    insertReceipt(database, {
      id: 'rcp_manual',
      accountLogId: 'LOG_MANUAL',
      matchState: 'matched',
      matchedOrderId: 'ord_manual'
    });

    const archived = expectArchiveOk(archiveOrder(database, 'WP_MANUAL'));

    expect(archived.archivedReceipts).toBe(1);
    expect(archivedAtOf(database, 'receipts', 'rcp_manual')).toBe(archived.archivedAt);
  });

  it('rejects archive when any delivery is pending or retrying and reports the count', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);
    database
      .prepare("UPDATE webhook_deliveries SET status = 'pending' WHERE id = 'dlv_paid_1'")
      .run();

    expect(archiveOrder(database, 'WP_PAID')).toEqual({
      ok: false,
      reason: 'INFLIGHT_DELIVERIES',
      inflightDeliveryCount: 1
    });
    database
      .prepare("UPDATE webhook_deliveries SET status = 'retrying' WHERE id = 'dlv_paid_2'")
      .run();

    expect(archiveOrder(database, 'WP_PAID')).toEqual({
      ok: false,
      reason: 'INFLIGHT_DELIVERIES',
      inflightDeliveryCount: 2
    });
    for (const [table, id] of [
      ['orders', 'ord_paid'],
      ['events', 'evt_paid_1'],
      ['events', 'evt_paid_2'],
      ['webhook_deliveries', 'dlv_paid_1'],
      ['webhook_deliveries', 'dlv_paid_2'],
      ['receipts', 'rcp_matched']
    ] as const) {
      expect(archivedAtOf(database, table, id)).toBeNull();
    }
  });

  it('returns ALREADY_ARCHIVED on a repeated archive and keeps the original timestamp', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);
    const archived = expectArchiveOk(archiveOrder(database, 'WP_PAID'));

    expect(archiveOrder(database, 'WP_PAID')).toEqual({ ok: false, reason: 'ALREADY_ARCHIVED' });
    expect(archivedAtOf(database, 'orders', 'ord_paid')).toBe(archived.archivedAt);
  });

  it('allows archiving expired and canceled orders', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_expired', orderNo: 'WP_EXPIRED', status: 'expired' });
    insertOrder(database, { id: 'ord_canceled', orderNo: 'WP_CANCELED', status: 'canceled' });

    for (const [orderNo, id] of [
      ['WP_EXPIRED', 'ord_expired'],
      ['WP_CANCELED', 'ord_canceled']
    ] as const) {
      const archived = expectArchiveOk(archiveOrder(database, orderNo));
      expect(archived.archivedEvents).toBe(0);
      expect(archived.archivedDeliveries).toBe(0);
      expect(archived.archivedReceipts).toBe(0);
      expect(archivedAtOf(database, 'orders', id)).toBe(archived.archivedAt);
    }
  });

  it('allows archiving a legacy cancelled order', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_cancelled', orderNo: 'WP_CANCELLED', status: 'cancelled' });

    const archived = expectArchiveOk(archiveOrder(database, 'WP_CANCELLED'));

    expect(archived.archivedEvents).toBe(0);
    expect(archivedAtOf(database, 'orders', 'ord_cancelled')).toBe(archived.archivedAt);
  });

  it('rejects archiving an order with an unknown status', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_unknown', orderNo: 'WP_UNKNOWN', status: 'mystery' });

    expect(archiveOrder(database, 'WP_UNKNOWN')).toEqual({
      ok: false,
      reason: 'ORDER_NOT_TERMINAL'
    });
    expect(archivedAtOf(database, 'orders', 'ord_unknown')).toBeNull();
  });

  it('rolls back the whole archive batch when archiving events fails', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);
    database.exec(`
      CREATE TRIGGER fail_event_archive
      BEFORE UPDATE ON events
      WHEN NEW.archived_at IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'boom');
      END;
    `);
    try {
      expect(() => archiveOrder(database, 'WP_PAID')).toThrow();
      for (const [table, id] of [
        ['orders', 'ord_paid'],
        ['events', 'evt_paid_1'],
        ['events', 'evt_paid_2'],
        ['webhook_deliveries', 'dlv_paid_1'],
        ['webhook_deliveries', 'dlv_paid_2'],
        ['receipts', 'rcp_matched']
      ] as const) {
        expect(archivedAtOf(database, table, id)).toBeNull();
      }
    } finally {
      database.exec('DROP TRIGGER IF EXISTS fail_event_archive');
    }
    expectArchiveOk(archiveOrder(database, 'WP_PAID'));
  });

  it('restores an archived batch, clears archived_at on all batch rows, and rejects a repeated restore', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);
    expectArchiveOk(archiveOrder(database, 'WP_PAID'));

    expect(restoreOrder(database, 'WP_PAID')).toEqual({
      ok: true,
      restoredEvents: 2,
      restoredDeliveries: 2,
      restoredReceipts: 1
    });
    for (const [table, id] of [
      ['orders', 'ord_paid'],
      ['events', 'evt_paid_1'],
      ['events', 'evt_paid_2'],
      ['webhook_deliveries', 'dlv_paid_1'],
      ['webhook_deliveries', 'dlv_paid_2'],
      ['receipts', 'rcp_matched']
    ] as const) {
      expect(archivedAtOf(database, table, id)).toBeNull();
    }
    expect(restoreOrder(database, 'WP_PAID')).toEqual({ ok: false, reason: 'ALREADY_ACTIVE' });
  });

  it('restores only rows archived in the same batch for the same order', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);
    const archived = expectArchiveOk(archiveOrder(database, 'WP_PAID'));
    database
      .prepare('UPDATE receipts SET archived_at = ? WHERE id = ?')
      .run(archived.archivedAt, 'rcp_other');
    database
      .prepare('UPDATE receipts SET archived_at = ? WHERE id = ?')
      .run('2026-02-01T00:00:00.000Z', 'rcp_matched');
    insertOrder(database, { id: 'ord_same_batch', orderNo: 'WP_SAME', status: 'expired' });
    insertEvent(database, { id: 'evt_same_batch', orderId: 'ord_same_batch', type: 'order.expired' });
    database.prepare('UPDATE orders SET archived_at = ? WHERE id = ?').run(archived.archivedAt, 'ord_same_batch');
    database.prepare('UPDATE events SET archived_at = ? WHERE id = ?').run(archived.archivedAt, 'evt_same_batch');

    expect(restoreOrder(database, 'WP_PAID')).toEqual({
      ok: true,
      restoredEvents: 2,
      restoredDeliveries: 2,
      restoredReceipts: 0
    });
    expect(archivedAtOf(database, 'orders', 'ord_paid')).toBeNull();
    expect(archivedAtOf(database, 'events', 'evt_paid_1')).toBeNull();
    expect(archivedAtOf(database, 'events', 'evt_paid_2')).toBeNull();
    expect(archivedAtOf(database, 'webhook_deliveries', 'dlv_paid_1')).toBeNull();
    expect(archivedAtOf(database, 'webhook_deliveries', 'dlv_paid_2')).toBeNull();
    expect(archivedAtOf(database, 'receipts', 'rcp_matched')).toBe('2026-02-01T00:00:00.000Z');
    expect(archivedAtOf(database, 'receipts', 'rcp_other')).toBe(archived.archivedAt);
    expect(archivedAtOf(database, 'orders', 'ord_same_batch')).toBe(archived.archivedAt);
    expect(archivedAtOf(database, 'events', 'evt_same_batch')).toBe(archived.archivedAt);
  });

  it('returns ALREADY_ACTIVE when restoring an order that was never archived', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_active', orderNo: 'WP_ACTIVE', status: 'paid' });

    expect(restoreOrder(database, 'WP_ACTIVE')).toEqual({ ok: false, reason: 'ALREADY_ACTIVE' });
  });

  it('returns ORDER_NOT_FOUND for unknown order numbers', () => {
    const database = setup();

    expect(archiveOrder(database, 'WP_MISSING')).toEqual({ ok: false, reason: 'ORDER_NOT_FOUND' });
    expect(restoreOrder(database, 'WP_MISSING')).toEqual({ ok: false, reason: 'ORDER_NOT_FOUND' });
  });

  it('hides archived rows from the overview list helpers', () => {
    const database = setup();
    seedPaidOrderWithRelations(database);

    expect(listOrders(database).map((order) => order.id)).toContain('ord_paid');
    expect(listReceipts(database).map((receipt) => receipt.id)).toContain('rcp_matched');
    expect(listEvents(database).map((event) => event.id)).toContain('evt_paid_1');
    expect(listDeliveries(database).map((delivery) => delivery.id)).toContain('dlv_paid_1');

    expectArchiveOk(archiveOrder(database, 'WP_PAID'));

    expect(listOrders(database).map((order) => order.id)).not.toContain('ord_paid');
    expect(listReceipts(database).map((receipt) => receipt.id)).not.toContain('rcp_matched');
    const listedEvents = listEvents(database).map((event) => event.id);
    expect(listedEvents).not.toContain('evt_paid_1');
    expect(listedEvents).not.toContain('evt_paid_2');
    const listedDeliveries = listDeliveries(database).map((delivery) => delivery.id);
    expect(listedDeliveries).not.toContain('dlv_paid_1');
    expect(listedDeliveries).not.toContain('dlv_paid_2');
    expect(listOrders(database).map((order) => order.id)).toContain('ord_other');
    expect(listReceipts(database).map((receipt) => receipt.id)).toContain('rcp_other');
    expect(listEvents(database).map((event) => event.id)).toContain('evt_other');
    expect(listDeliveries(database).map((delivery) => delivery.id)).toContain('dlv_other');
  });
});

describe('archive guards and poll relevance', () => {
  it('rejects manual redelivery for an archived delivery and leaves its status unchanged', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_g1', orderNo: 'WP_G1', status: 'paid' });
    insertEvent(database, { id: 'evt_g1', orderId: 'ord_g1' });
    insertDelivery(database, {
      id: 'dlv_g1',
      eventId: 'uuid_evt_g1',
      status: 'abandoned',
      attempts: 8
    });
    database.prepare("UPDATE webhook_deliveries SET archived_at = '2026-01-05T00:00:00.000Z' WHERE id = 'dlv_g1'").run();

    expect(redeliverWebhookManually(database, 'dlv_g1')).toBe(false);
    const row = database.prepare("SELECT status, archived_at FROM webhook_deliveries WHERE id = 'dlv_g1'").get() as {
      status: string;
      archived_at: string | null;
    };
    expect(row.status).toBe('abandoned');
    expect(row.archived_at).toBe('2026-01-05T00:00:00.000Z');
  });

  it('rejects manual redelivery when only the event is archived', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_g2', orderNo: 'WP_G2', status: 'paid' });
    insertEvent(database, { id: 'evt_g2', orderId: 'ord_g2' });
    insertDelivery(database, {
      id: 'dlv_g2',
      eventId: 'uuid_evt_g2',
      status: 'abandoned',
      attempts: 8
    });
    database.prepare("UPDATE events SET archived_at = '2026-01-05T00:00:00.000Z' WHERE id = 'evt_g2'").run();

    expect(redeliverWebhookManually(database, 'dlv_g2')).toBe(false);
    const row = database.prepare("SELECT status FROM webhook_deliveries WHERE id = 'dlv_g2'").get() as {
      status: string;
    };
    expect(row.status).toBe('abandoned');
  });

  it('allows manual redelivery for an active delivery and resets it to pending', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_g3', orderNo: 'WP_G3', status: 'paid' });
    insertEvent(database, { id: 'evt_g3', orderId: 'ord_g3' });
    insertDelivery(database, {
      id: 'dlv_g3',
      eventId: 'uuid_evt_g3',
      status: 'abandoned',
      attempts: 8
    });

    expect(redeliverWebhookManually(database, 'dlv_g3')).toBe(true);
    const row = database.prepare("SELECT status, attempts FROM webhook_deliveries WHERE id = 'dlv_g3'").get() as {
      status: string;
      attempts: number;
    };
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(8);
  });

  it('rejects manual attach when the order is archived', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_g4', orderNo: 'WP_G4', status: 'paid' });
    insertReceipt(database, {
      id: 'rcp_g4',
      accountLogId: 'LOG_G4',
      matchState: 'orphan'
    });
    expectArchiveOk(archiveOrder(database, 'WP_G4'));

    expect(attachReceiptToOrderManually(database, 'rcp_g4', 'ord_g4')).toBe(false);
    const receipt = database
      .prepare("SELECT match_state, matched_order_id FROM receipts WHERE id = 'rcp_g4'")
      .get() as { match_state: string; matched_order_id: string | null };
    expect(receipt.match_state).toBe('orphan');
    expect(receipt.matched_order_id).toBeNull();
    const eventCount = database
      .prepare("SELECT COUNT(*) AS total FROM events WHERE order_id = 'ord_g4'")
      .get() as { total: number };
    expect(Number(eventCount.total)).toBe(0);
    const order = database
      .prepare("SELECT status, paid_at, matched_receipt_id FROM orders WHERE id = 'ord_g4'")
      .get() as { status: string; paid_at: string | null; matched_receipt_id: string | null };
    expect(order.status).toBe('paid');
    expect(order.paid_at).toBe('2026-01-01T00:00:00.000Z');
    expect(order.matched_receipt_id).toBeNull();
  });

  it('rejects manual attach when the receipt is archived', () => {
    const database = setup();
    insertOrder(database, { id: 'ord_g5', orderNo: 'WP_G5', status: 'pending' });
    insertReceipt(database, {
      id: 'rcp_g5',
      accountLogId: 'LOG_G5',
      matchState: 'orphan'
    });
    database
      .prepare("UPDATE receipts SET archived_at = '2026-01-05T00:00:00.000Z' WHERE id = 'rcp_g5'")
      .run();

    expect(attachReceiptToOrderManually(database, 'rcp_g5', 'ord_g5')).toBe(false);
    const order = database
      .prepare("SELECT status, matched_receipt_id FROM orders WHERE id = 'ord_g5'")
      .get() as { status: string; matched_receipt_id: string | null };
    expect(order.status).toBe('pending');
    expect(order.matched_receipt_id).toBeNull();
    const receipt = database
      .prepare("SELECT match_state, matched_order_id FROM receipts WHERE id = 'rcp_g5'")
      .get() as { match_state: string; matched_order_id: string | null };
    expect(receipt.match_state).toBe('orphan');
    expect(receipt.matched_order_id).toBeNull();
  });

  it('ignores archived orders when computing poll relevance', () => {
    const database = setup();
    insertOrder(database, {
      id: 'ord_poll_1',
      orderNo: 'WP_POLL_1',
      status: 'expired',
      createdAt: '2026-01-01T00:00:01.000Z'
    });
    database
      .prepare("UPDATE orders SET closed_at = '2026-01-01T00:05:00.000Z' WHERE id = 'ord_poll_1'")
      .run();
    database
      .prepare(
        `UPDATE orders SET alipay_account_id = 'acct_poll' WHERE id = 'ord_poll_1'`
      )
      .run();
    const now = new Date('2026-01-01T00:06:00.000Z');
    expect(getEarliestRelevantOrderCreatedAt(database, 'acct_poll', now, 600)).toBe(
      '2026-01-01T00:00:01.000Z'
    );

    database
      .prepare("UPDATE orders SET archived_at = '2026-01-01T00:06:30.000Z' WHERE id = 'ord_poll_1'")
      .run();
    expect(getEarliestRelevantOrderCreatedAt(database, 'acct_poll', now, 600)).toBeNull();
  });

  it('keeps unarchived pending and within-grace expired orders relevant to polling', () => {
    const database = setup();
    insertOrder(database, {
      id: 'ord_poll_pending',
      orderNo: 'WP_POLL_PENDING',
      status: 'pending',
      createdAt: '2026-01-01T00:00:05.000Z'
    });
    insertOrder(database, {
      id: 'ord_poll_expired_recent',
      orderNo: 'WP_POLL_EXPIRED_RECENT',
      status: 'expired',
      createdAt: '2026-01-01T00:00:02.000Z'
    });
    insertOrder(database, {
      id: 'ord_poll_expired_old',
      orderNo: 'WP_POLL_EXPIRED_OLD',
      status: 'expired',
      createdAt: '2026-01-01T00:00:01.000Z'
    });
    database
      .prepare("UPDATE orders SET alipay_account_id = 'acct_poll', closed_at = '2026-01-01T00:05:30.000Z' WHERE id = 'ord_poll_expired_recent'")
      .run();
    database
      .prepare("UPDATE orders SET alipay_account_id = 'acct_poll', closed_at = '2026-01-01T00:00:00.500Z' WHERE id = 'ord_poll_expired_old'")
      .run();
    database
      .prepare("UPDATE orders SET alipay_account_id = 'acct_poll' WHERE id = 'ord_poll_pending'")
      .run();
    const now = new Date('2026-01-01T00:06:00.000Z');

    expect(getEarliestRelevantOrderCreatedAt(database, 'acct_poll', now, 300)).toBe(
      '2026-01-01T00:00:02.000Z'
    );

    database
      .prepare("UPDATE orders SET archived_at = '2026-01-01T00:06:30.000Z' WHERE id = 'ord_poll_expired_recent'")
      .run();
    expect(getEarliestRelevantOrderCreatedAt(database, 'acct_poll', now, 300)).toBe(
      '2026-01-01T00:00:05.000Z'
    );
  });
});
import type { DatabaseSync } from 'node:sqlite';
import { createLogger } from '@/src/lib/logger';
import { withWopayBasePath } from '@/src/lib/base-path';
import {
  descriptorLabels,
  ORDER_STATUS_DESCRIPTORS
} from '@/src/lib/admin-display-formatters';
import {
  archivedFilterDefinition,
  enumSearchExpression,
  queryPaginated,
  type ListFilterDefinition,
  type ListPage,
  type ListQuery
} from '@/src/lib/list-query';
import { createId, createOrderNo } from '@/src/lib/ids';
import { parseAmountToCents } from '@/src/lib/money';
import { runInTransaction } from '@/src/lib/sqlite-transaction';
import { addSeconds, nowIso } from '@/src/lib/time';
import type { AlipayAccountRecord, OrderRecord } from '@/src/lib/types';
import { listEnabledAccountsByBusinessAppId } from '@/src/services/account-service';
import { listApps } from '@/src/services/app-service';
import { createOrderCanceledEvent, createOrderExpiredEvent } from '@/src/services/event-service';
import { getPollCoverage } from '@/src/services/poll-coverage-service';
import { getSettings } from '@/src/services/settings-service';

interface OrderRow {
  id: string;
  order_no: string;
  app_id: string;
  out_trade_no: string;
  amount_cents: number;
  status: string;
  alipay_account_id: string;
  qr_code_url: string;
  pay_deadline: string;
  lock_expires_at: string;
  closed_at: string | null;
  paid_at: string | null;
  matched_receipt_id: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

function mapOrderRow(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    orderNo: row.order_no,
    appId: row.app_id,
    outTradeNo: row.out_trade_no,
    amountCents: row.amount_cents,
    status: row.status as OrderRecord['status'],
    alipayAccountId: row.alipay_account_id,
    qrCodeUrl: row.qr_code_url,
    payDeadline: row.pay_deadline,
    lockExpiresAt: row.lock_expires_at,
    closedAt: row.closed_at,
    paidAt: row.paid_at,
    matchedReceiptId: row.matched_receipt_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at ?? null
  };
}

export class AccountBusyError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super('ACCOUNT_BUSY');
    this.name = 'AccountBusyError';
  }
}

export function getOrderByOutTradeNo(
  database: DatabaseSync,
  appId: string,
  outTradeNo: string
): OrderRecord | null {
  const row = database
    .prepare('SELECT * FROM orders WHERE app_id = ? AND out_trade_no = ?')
    .get(appId, outTradeNo) as OrderRow | undefined;
  return row ? mapOrderRow(row) : null;
}

export function getOrderByOrderNo(database: DatabaseSync, orderNo: string): OrderRecord | null {
  const row = database.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo) as
    | OrderRow
    | undefined;
  return row ? mapOrderRow(row) : null;
}

export function getOrderById(database: DatabaseSync, id: string): OrderRecord | null {
  const row = database.prepare('SELECT * FROM orders WHERE id = ?').get(id) as OrderRow | undefined;
  return row ? mapOrderRow(row) : null;
}

export function listOrders(database: DatabaseSync): OrderRecord[] {
  const rows = database
    .prepare('SELECT * FROM orders WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 200')
    .all() as unknown as OrderRow[];
  return rows.map(mapOrderRow);
}

const ORDER_STATUS_SEARCH_LABELS = descriptorLabels(ORDER_STATUS_DESCRIPTORS);

export function buildOrderListFilters(database: DatabaseSync): ListFilterDefinition[] {
  return [
    {
      key: 'status',
      label: '状态',
      options: Object.entries(ORDER_STATUS_DESCRIPTORS)
        .filter(([value]) => value !== 'cancelled')
        .map(([value, descriptor]) => ({ value, label: descriptor.label })),
      columnSql: 'o.status = ?'
    },
    {
      key: 'app',
      label: '业务应用',
      options: listApps(database).map((app) => ({ value: app.id, label: app.name })),
      columnSql: 'o.app_id = ?'
    },
    archivedFilterDefinition('o.archived_at')
  ];
}

export function searchOrders(
  database: DatabaseSync,
  query: ListQuery,
  filters: ListFilterDefinition[] = buildOrderListFilters(database)
): ListPage<OrderRecord> {
  return queryPaginated<OrderRow, OrderRecord>(
    database,
    {
      selectSql: 'SELECT o.*',
      fromSql: 'FROM orders o LEFT JOIN apps a ON a.id = o.app_id',
      orderBySql: 'o.created_at DESC, o.id DESC',
      searchColumns: [
        'o.order_no',
        'o.out_trade_no',
        "printf('%.2f', o.amount_cents / 100.0)",
        enumSearchExpression('o.status', ORDER_STATUS_SEARCH_LABELS),
        'o.app_id',
        'a.app_id',
        'a.name'
      ],
      filters
    },
    query,
    mapOrderRow
  );
}

function getPendingOrderForAccount(database: DatabaseSync, accountId: string): OrderRecord | null {
  const row = database
    .prepare("SELECT * FROM orders WHERE alipay_account_id = ? AND status = 'pending' LIMIT 1")
    .get(accountId) as OrderRow | undefined;
  return row ? mapOrderRow(row) : null;
}

function getLastOrderCreatedAtForAccount(database: DatabaseSync, accountId: string): string | null {
  const row = database
    .prepare('SELECT MAX(created_at) AS last_created_at FROM orders WHERE alipay_account_id = ?')
    .get(accountId) as { last_created_at: string | null } | undefined;
  return row?.last_created_at ?? null;
}

function isAccountPendingConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('idx_orders_account_pending') || message.includes('orders.alipay_account_id');
}

function computeBusyRetryAfterSeconds(busyOrders: OrderRecord[]): number {
  if (busyOrders.length === 0) return 5;
  const nowMs = Date.now();
  const releaseTimesMs = busyOrders
    .map((order) => new Date(order.lockExpiresAt).getTime())
    .filter((value) => Number.isFinite(value));
  if (releaseTimesMs.length === 0) return 5;
  const earliestReleaseMs = Math.min(...releaseTimesMs);
  const seconds = Math.ceil((earliestReleaseMs - nowMs) / 1000);
  return Number.isFinite(seconds) ? Math.max(1, seconds) : 5;
}

function expireAccountOrdersCoveredByPoll(database: DatabaseSync, account: AlipayAccountRecord): void {
  const coverage = getPollCoverage(database, account.id);
  if (coverage.lastCoveredUntil) {
    expireOrdersCoveredByPoll(database, account.id, coverage.lastCoveredUntil);
  }
}

function selectCandidateAccounts(
  database: DatabaseSync,
  appId: string
): {
  freeAccounts: AlipayAccountRecord[];
  busyOrders: OrderRecord[];
  missingQrCodeAccounts: AlipayAccountRecord[];
} {
  const accounts = listEnabledAccountsByBusinessAppId(database, appId);
  const freeAccounts: AlipayAccountRecord[] = [];
  const busyOrders: OrderRecord[] = [];
  const missingQrCodeAccounts: AlipayAccountRecord[] = [];
  for (const account of accounts) {
    expireAccountOrdersCoveredByPoll(database, account);
    const pendingOrder = getPendingOrderForAccount(database, account.id);
    if (pendingOrder) {
      busyOrders.push(pendingOrder);
    } else if (!account.qrCodePath) {
      missingQrCodeAccounts.push(account);
    } else {
      freeAccounts.push(account);
    }
  }
  freeAccounts.sort((left, right) => {
    const leftLast = getLastOrderCreatedAtForAccount(database, left.id) ?? '';
    const rightLast = getLastOrderCreatedAtForAccount(database, right.id) ?? '';
    if (leftLast !== rightLast) return leftLast < rightLast ? -1 : 1;
    return left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0;
  });
  return { freeAccounts, busyOrders, missingQrCodeAccounts };
}

export interface CreateOrderInput {
  appId: string;
  outTradeNo: string;
  amount: string;
}

export interface CreateOrderResult {
  order: OrderRecord;
  created: boolean;
}

export function createOrder(
  database: DatabaseSync,
  input: CreateOrderInput,
  publicBaseUrl = ''
): CreateOrderResult {
  const logger = createLogger('OrderService');
  const existing = getOrderByOutTradeNo(database, input.appId, input.outTradeNo);
  if (existing) return { order: existing, created: false };
  const amountCents = parseAmountToCents(input.amount);
  const settings = getSettings(database);
  const { freeAccounts, busyOrders, missingQrCodeAccounts } = selectCandidateAccounts(
    database,
    input.appId
  );
  if (freeAccounts.length === 0) {
    if (busyOrders.length > 0) {
      throw new AccountBusyError(computeBusyRetryAfterSeconds(busyOrders));
    }
    if (missingQrCodeAccounts.length > 0) {
      throw new Error('ACCOUNT_QR_CODE_MISSING');
    }
    throw new Error('NO_BOUND_ALIPAY_ACCOUNT');
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const payDeadline = addSeconds(createdAt, settings.payWindowSeconds);
  const lockExpiresAt = addSeconds(payDeadline, settings.settlementGraceSeconds);

  for (const account of freeAccounts) {
    const orderNo = createOrderNo();
    const id = createId('ord');
    const qrCodeUrl = `${publicBaseUrl}${withWopayBasePath(`/api/public/qr/account/${account.id}`)}`;
    try {
      database
        .prepare(
          `INSERT INTO orders
           (id, order_no, app_id, out_trade_no, amount_cents, status, alipay_account_id, qr_code_url,
            pay_deadline, lock_expires_at, closed_at, paid_at, matched_receipt_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`
        )
        .run(
          id,
          orderNo,
          input.appId,
          input.outTradeNo,
          amountCents,
          account.id,
          qrCodeUrl,
          payDeadline,
          lockExpiresAt,
          createdAt,
          createdAt
        );
      return { order: getOrderByOutTradeNo(database, input.appId, input.outTradeNo)!, created: true };
    } catch (error) {
      const racedExisting = getOrderByOutTradeNo(database, input.appId, input.outTradeNo);
      if (racedExisting) {
        return { order: racedExisting, created: false };
      }
      if (isAccountPendingConflict(error)) {
        continue;
      }
      throw error;
    }
  }
  throw new AccountBusyError(computeBusyRetryAfterSeconds(busyOrders));
}

export function expireOrdersCoveredByPoll(
  database: DatabaseSync,
  accountId: string,
  coveredUntilIso: string
): number {
  const rows = database
    .prepare(
      "SELECT * FROM orders WHERE alipay_account_id = ? AND status = 'pending' AND lock_expires_at < ?"
    )
    .all(accountId, coveredUntilIso) as unknown as OrderRow[];
  let expiredCount = 0;
  for (const row of rows) {
    const expiredAt = nowIso();
    const expiredOrder: OrderRecord = {
      ...mapOrderRow(row),
      status: 'expired',
      closedAt: expiredAt,
      updatedAt: expiredAt
    };
    const changed = runInTransaction(database, () => {
      const result = database
        .prepare(
          "UPDATE orders SET status = 'expired', closed_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'"
        )
        .run(expiredAt, expiredAt, row.id);
      if (Number(result.changes) !== 1) return false;
      createOrderExpiredEvent(database, expiredOrder, expiredAt);
      return true;
    });
    if (changed) {
      expiredCount += 1;
      createLogger('OrderService').info('Order expired after covered poll', {
        orderNo: row.order_no,
        outTradeNo: row.out_trade_no,
        appId: row.app_id,
        alipayAccountId: accountId,
        lockExpiresAt: row.lock_expires_at,
        expiredAt
      });
    }
  }
  return expiredCount;
}

export function markOrderPaid(
  database: DatabaseSync,
  orderId: string,
  receiptId: string | null,
  paidAt: string
): boolean {
  const now = nowIso();
  const result = database
    .prepare(
      "UPDATE orders SET status = 'paid', paid_at = ?, matched_receipt_id = ?, closed_at = NULL, updated_at = ? WHERE id = ? AND status = 'pending'"
    )
    .run(paidAt, receiptId, now, orderId);
  return Number(result.changes) === 1;
}

export function markExpiredOrderPaidManually(
  database: DatabaseSync,
  orderId: string,
  receiptId: string | null,
  paidAt: string
): boolean {
  const now = nowIso();
  const result = database
    .prepare(
      "UPDATE orders SET status = 'paid', paid_at = ?, matched_receipt_id = ?, closed_at = NULL, updated_at = ? WHERE id = ? AND status = 'expired'"
    )
    .run(paidAt, receiptId, now, orderId);
  return Number(result.changes) === 1;
}

export function countPendingOrdersForAccount(database: DatabaseSync, accountId: string): number {
  const row = database
    .prepare("SELECT COUNT(*) AS count FROM orders WHERE alipay_account_id = ? AND status = 'pending'")
    .get(accountId) as { count: number };
  return Number(row.count);
}

export function transitionPendingOrderToCanceled(
  database: DatabaseSync,
  order: OrderRecord,
  closedAt: string
): boolean {
  const canceledOrder: OrderRecord = {
    ...order,
    status: 'canceled',
    closedAt,
    updatedAt: closedAt
  };
  return runInTransaction(database, () => {
    const result = database
      .prepare(
        "UPDATE orders SET status = 'canceled', closed_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'"
      )
      .run(closedAt, closedAt, order.id);
    if (Number(result.changes) !== 1) return false;
    createOrderCanceledEvent(database, canceledOrder, closedAt);
    return true;
  });
}

export function cancelPendingOrder(database: DatabaseSync, orderId: string): boolean {
  const order = getOrderById(database, orderId);
  if (!order || order.status !== 'pending') return false;
  return transitionPendingOrderToCanceled(database, order, nowIso());
}

export type CancelOrderByBusinessApiResult =
  | { ok: true; order: OrderRecord }
  | { ok: false; code: 'ORDER_NOT_FOUND' | 'ORDER_SETTLING' | 'ORDER_ALREADY_PAID' | 'ORDER_EXPIRED' };

export function cancelOrderByBusinessApi(
  database: DatabaseSync,
  appId: string,
  outTradeNo: string
): CancelOrderByBusinessApiResult {
  const order = getOrderByOutTradeNo(database, appId, outTradeNo);
  if (!order) return { ok: false, code: 'ORDER_NOT_FOUND' };
  if (order.status === 'canceled') return { ok: true, order };
  if (order.status === 'paid') return { ok: false, code: 'ORDER_ALREADY_PAID' };
  if (order.status === 'expired') return { ok: false, code: 'ORDER_EXPIRED' };
  if (Date.now() >= new Date(order.payDeadline).getTime()) {
    return { ok: false, code: 'ORDER_SETTLING' };
  }
  const canceled = transitionPendingOrderToCanceled(database, order, nowIso());
  if (!canceled) {
    const current = getOrderById(database, order.id);
    if (current?.status === 'canceled') return { ok: true, order: current };
    if (current?.status === 'paid') return { ok: false, code: 'ORDER_ALREADY_PAID' };
    if (current?.status === 'expired') return { ok: false, code: 'ORDER_EXPIRED' };
    return { ok: false, code: 'ORDER_SETTLING' };
  }
  return { ok: true, order: getOrderById(database, order.id)! };
}

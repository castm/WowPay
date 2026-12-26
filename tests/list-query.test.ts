import { describe, expect, it } from 'vitest';
import { migrateDatabase, openDatabase } from '@/src/lib/db';
import {
  ARCHIVED_FILTER_KEY,
  archivedFilterDefinition,
  buildFilterWhere,
  buildPageItems,
  buildSearchWhere,
  effectiveFilters,
  escapeLikePattern,
  normalizeListQuery,
  readListQuery,
  type ListFilterDefinition
} from '@/src/lib/list-query';
import { ACCOUNT_LIST_FILTERS, searchAccounts } from '@/src/services/account-service';
import { APP_LIST_FILTERS, searchApps } from '@/src/services/app-service';
import {
  DELIVERY_LIST_FILTERS,
  EVENT_LIST_FILTERS,
  listDeliveries,
  listEvents,
  searchDeliveries,
  searchEvents
} from '@/src/services/event-service';
import { buildOrderListFilters, listOrders, searchOrders } from '@/src/services/order-service';
import { RECEIPT_LIST_FILTERS, listReceipts, searchReceipts } from '@/src/services/receipt-service';

type TestDatabase = ReturnType<typeof openDatabase>;

function createDatabase(): TestDatabase {
  const database = openDatabase(':memory:');
  migrateDatabase(database);
  return database;
}

function query(
  overrides: Partial<{
    page: number;
    pageSize: number;
    search: string;
    filters: Record<string, string>;
  }> = {}
) {
  return normalizeListQuery({
    page: overrides.page ?? 1,
    pageSize: overrides.pageSize ?? 10,
    search: overrides.search ?? '',
    filters: overrides.filters
  });
}

function insertApp(
  database: TestDatabase,
  input: { id: string; appId: string; name: string; callbackUrl?: string; enabled?: number; secret?: string }
) {
  database
    .prepare(
      `INSERT INTO apps (id, app_id, app_secret, name, callback_url, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.id,
      input.appId,
      input.secret ?? 'secret-value-should-not-be-searchable',
      input.name,
      input.callbackUrl ?? null,
      input.enabled ?? 1,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
}

function insertAccount(
  database: TestDatabase,
  input: {
    id: string;
    name: string;
    appId: string;
    billUserId?: string | null;
    openId?: string | null;
    businessAppId?: string | null;
    enabled?: number;
  }
) {
  database
    .prepare(
      `INSERT INTO alipay_accounts
       (id, name, bill_user_id, open_id, app_id, app_private_key_enc, alipay_public_key, qr_code_path,
        qr_code_content, business_app_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'enc', 'pub', NULL, NULL, ?, ?, ?, ?)`
    )
    .run(
      input.id,
      input.name,
      input.billUserId ?? null,
      input.openId ?? null,
      input.appId,
      input.businessAppId ?? null,
      input.enabled ?? 1,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
}

function insertOrder(
  database: TestDatabase,
  input: {
    id: string;
    orderNo: string;
    outTradeNo: string;
    amountCents: number;
    status: string;
    appId: string;
    accountId: string;
    createdAt: string;
  }
) {
  database
    .prepare(
      `INSERT INTO orders
       (id, order_no, app_id, out_trade_no, amount_cents, status, alipay_account_id, qr_code_url,
        pay_deadline, lock_expires_at, closed_at, paid_at, matched_receipt_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'http://localhost:3100/qr', ?, ?, NULL, NULL, NULL, ?, ?)`
    )
    .run(
      input.id,
      input.orderNo,
      input.appId,
      input.outTradeNo,
      input.amountCents,
      input.status,
      input.accountId,
      input.createdAt,
      input.createdAt,
      input.createdAt,
      input.createdAt
    );
}

function insertReceipt(
  database: TestDatabase,
  input: {
    id: string;
    accountLogId: string;
    accountId: string;
    amountCents?: number;
    transMemo?: string | null;
    matchState: string;
    matchedOrderId?: string | null;
    alipayOrderNo?: string | null;
    merchantOrderNo?: string | null;
    createdAt: string;
  }
) {
  database
    .prepare(
      `INSERT INTO receipts
       (id, alipay_account_id, account_log_id, alipay_order_no, merchant_order_no, direction, amount_cents,
        trans_dt, other_account, receipt_type, trans_memo, biz_desc, biz_nos, raw_json, matched_order_id,
        match_state, created_at)
       VALUES (?, ?, ?, ?, ?, '收入', ?, '2026-01-01 00:00:00', NULL, '转账', ?, NULL, NULL, '{}', ?, ?, ?)`
    )
    .run(
      input.id,
      input.accountId,
      input.accountLogId,
      input.alipayOrderNo ?? null,
      input.merchantOrderNo ?? null,
      input.amountCents ?? 100,
      input.transMemo ?? null,
      input.matchedOrderId ?? null,
      input.matchState,
      input.createdAt
    );
}

function insertEvent(
  database: TestDatabase,
  input: { id: string; eventId: string; type: string; orderId: string; appId: string; createdAt: string }
) {
  database
    .prepare(
      `INSERT INTO events (id, event_id, type, order_id, app_id, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, '{}', ?)`
    )
    .run(input.id, input.eventId, input.type, input.orderId, input.appId, input.createdAt);
}

function insertDelivery(
  database: TestDatabase,
  input: {
    id: string;
    eventId: string;
    appId: string;
    url: string;
    status: string;
    attempts: number;
    lastStatusCode: number | null;
    createdAt: string;
  }
) {
  database
    .prepare(
      `INSERT INTO webhook_deliveries
       (id, event_id, app_id, url, status, attempts, next_attempt_at, last_status_code, last_response,
        last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)`
    )
    .run(
      input.id,
      input.eventId,
      input.appId,
      input.url,
      input.status,
      input.attempts,
      input.lastStatusCode,
      input.createdAt,
      input.createdAt
    );
}

function seedOrders(database: TestDatabase, count: number) {
  for (let index = 1; index <= count; index += 1) {
    insertOrder(database, {
      id: `ord_${index}`,
      orderNo: `WP${String(index).padStart(4, '0')}`,
      outTradeNo: `EXT_${index}`,
      amountCents: index * 100,
      status: index % 2 === 0 ? 'paid' : 'expired',
      appId: 'app_rec_1',
      accountId: 'acct_1',
      createdAt: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`
    });
  }
}

describe('list query normalization', () => {
  it('applies defaults and rejects invalid page or page size values', () => {
    expect(normalizeListQuery({})).toEqual({
      page: 1,
      pageSize: 10,
      search: '',
      filters: {}
    });
    expect(normalizeListQuery({ page: '0', pageSize: '7', search: '  hello  ' })).toEqual({
      page: 1,
      pageSize: 10,
      search: 'hello',
      filters: {}
    });
    expect(normalizeListQuery({ page: 'abc', pageSize: '100' })).toEqual({
      page: 1,
      pageSize: 100,
      search: '',
      filters: {}
    });
    expect(normalizeListQuery({ page: '3', pageSize: '50' })).toEqual({
      page: 3,
      pageSize: 50,
      search: '',
      filters: {}
    });
  });

  it('truncates overly long search terms', () => {
    const longTerm = 'x'.repeat(150);
    expect(normalizeListQuery({ search: longTerm }).search).toHaveLength(100);
  });

  it('reads namespaced params so multiple lists can share one page', () => {
    const searchParams = {
      events_q: 'paid',
      events_page: '2',
      events_size: '50',
      deliveries_q: 'failed',
      page: '9'
    };
    expect(readListQuery(searchParams, 'events')).toEqual({
      page: 2,
      pageSize: 50,
      search: 'paid',
      filters: {}
    });
    expect(readListQuery(searchParams, 'deliveries')).toEqual({
      page: 1,
      pageSize: 10,
      search: 'failed',
      filters: {}
    });
    expect(readListQuery(searchParams)).toEqual({
      page: 9,
      pageSize: 10,
      search: '',
      filters: {}
    });
  });

  it('escapes LIKE wildcards and builds parameterized OR conditions', () => {
    expect(escapeLikePattern('a_b%c\\d')).toBe('a\\_b\\%c\\\\d');
    expect(buildSearchWhere('   ', ['a'])).toEqual({ whereSql: '', params: [] });
    const built = buildSearchWhere('50%', ['a.name', 'b.url']);
    expect(built.whereSql).toBe("WHERE (a.name LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\')");
    expect(built.params).toEqual(['%50\\%%', '%50\\%%']);
  });

  it('normalizes filters by trimming and dropping empty values', () => {
    const normalized = normalizeListQuery({
      filters: { status: '  paid  ', app: '', archived: 'archived', unused: '   ' }
    });
    expect(normalized.filters).toEqual({ status: 'paid', archived: 'archived' });
  });

  it('reads only declared filter keys with the list namespace', () => {
    const searchParams = {
      events_f_type: 'order.paid',
      events_f_archived: 'archived',
      deliveries_f_status: 'abandoned',
      f_status: 'paid',
      events_page: '2'
    };
    expect(readListQuery(searchParams, 'events', ['type', 'archived'])).toEqual({
      page: 2,
      pageSize: 10,
      search: '',
      filters: { type: 'order.paid', archived: 'archived' }
    });
    expect(readListQuery(searchParams, 'deliveries', ['status']).filters).toEqual({
      status: 'abandoned'
    });
    // Non-namespaced lists read the un-prefixed `f_<key>` params; declared keys not present are omitted.
    expect(readListQuery(searchParams, undefined, ['status']).filters).toEqual({ status: 'paid' });
    expect(readListQuery(searchParams, undefined, ['missing']).filters).toEqual({});
  });
});

describe('filter evaluation', () => {
  const statusFilter: ListFilterDefinition = {
    key: 'status',
    label: '状态',
    options: [
      { value: 'paid', label: '已支付' },
      { value: 'expired', label: '已过期' }
    ],
    columnSql: 'o.status = ?'
  };
  const archivedFilter = archivedFilterDefinition('o.archived_at');

  it('applies defaults and drops values outside the option list', () => {
    expect(effectiveFilters(query(), [statusFilter, archivedFilter])).toEqual({
      archived: 'active'
    });
    expect(
      effectiveFilters(query({ filters: { status: 'paid', archived: 'archived' } }), [
        statusFilter,
        archivedFilter
      ])
    ).toEqual({ status: 'paid', archived: 'archived' });
    expect(
      effectiveFilters(query({ filters: { status: 'bogus', archived: '' } }), [
        statusFilter,
        archivedFilter
      ])
    ).toEqual({ archived: 'active' });
  });

  it('builds equality conditions only for active filters', () => {
    expect(buildFilterWhere(query(), [statusFilter])).toEqual({ whereSql: '', params: [] });
    expect(
      buildFilterWhere(query({ filters: { status: 'paid', archived: 'archived' } }), [
        statusFilter,
        archivedFilter
      ])
    ).toEqual({
      whereSql: "(o.status = ?) AND (CASE WHEN o.archived_at IS NULL THEN 'active' ELSE 'archived' END = ?)",
      params: ['paid', 'archived']
    });
    expect(ARCHIVED_FILTER_KEY).toBe('archived');
    expect(archivedFilter.defaultValue).toBe('active');
  });
});

describe('page item window', () => {
  it('lists every page when the total fits', () => {
    expect(buildPageItems(1, 1)).toEqual([1]);
    expect(buildPageItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(buildPageItems(2, 0)).toEqual([]);
  });

  it('collapses gaps with ellipsis near the start, middle and end', () => {
    expect(buildPageItems(1, 12)).toEqual([1, 2, 3, 4, 5, 'ellipsis', 12]);
    expect(buildPageItems(4, 8)).toEqual([1, 2, 3, 4, 5, 'ellipsis', 8]);
    expect(buildPageItems(6, 12)).toEqual([1, 'ellipsis', 5, 6, 7, 'ellipsis', 12]);
    expect(buildPageItems(12, 12)).toEqual([1, 'ellipsis', 8, 9, 10, 11, 12]);
  });
});

describe('orders list search and pagination', () => {
  it('paginates newest first, clamps out-of-range pages and returns totals', () => {
    const database = createDatabase();
    insertApp(database, { id: 'app_rec_1', appId: 'app_biz_1', name: 'Demo App' });
    insertAccount(database, { id: 'acct_1', name: 'Main Account', appId: '2021007134679784' });
    seedOrders(database, 25);

    const firstPage = searchOrders(database, query({ pageSize: 10 }));
    expect(firstPage.total).toBe(25);
    expect(firstPage.totalPages).toBe(3);
    expect(firstPage.page).toBe(1);
    expect(firstPage.items).toHaveLength(10);
    expect(firstPage.items[0].orderNo).toBe('WP0025');
    expect(firstPage.items[9].orderNo).toBe('WP0016');

    const defaultPage = searchOrders(database, query());
    expect(defaultPage.items).toHaveLength(10);
    expect(defaultPage.totalPages).toBe(3);

    const lastPage = searchOrders(database, query({ page: 3, pageSize: 10 }));
    expect(lastPage.page).toBe(3);
    expect(lastPage.items.map((order) => order.orderNo)).toEqual([
      'WP0005',
      'WP0004',
      'WP0003',
      'WP0002',
      'WP0001'
    ]);

    const clamped = searchOrders(database, query({ page: 99, pageSize: 10 }));
    expect(clamped.page).toBe(3);
    expect(clamped.items).toHaveLength(5);
  });

  it('covers every row exactly once across pages', () => {
    const database = createDatabase();
    insertApp(database, { id: 'app_rec_1', appId: 'app_biz_1', name: 'Demo App' });
    insertAccount(database, { id: 'acct_1', name: 'Main Account', appId: '2021007134679784' });
    seedOrders(database, 25);

    const seen = new Set<string>();
    for (let page = 1; page <= 3; page += 1) {
      for (const order of searchOrders(database, query({ page, pageSize: 10 })).items) {
        seen.add(order.id);
      }
    }
    expect(seen.size).toBe(25);
  });

  it('searches order number, merchant order number, amount, status label and app name', () => {
    const database = createDatabase();
    insertApp(database, { id: 'app_rec_1', appId: 'app_biz_1', name: 'Demo App' });
    insertAccount(database, { id: 'acct_1', name: 'Main Account', appId: '2021007134679784' });
    seedOrders(database, 25);

    expect(searchOrders(database, query({ search: 'EXT_17' })).items.map((o) => o.orderNo)).toEqual([
      'WP0017'
    ]);
    expect(searchOrders(database, query({ search: 'WP0023' })).items[0].orderNo).toBe('WP0023');

    const paid = searchOrders(database, query({ search: '已支付', pageSize: 50 }));
    expect(paid.total).toBe(12);
    expect(paid.items.every((order) => order.status === 'paid')).toBe(true);
    expect(searchOrders(database, query({ search: 'paid', pageSize: 50 })).total).toBe(12);

    expect(searchOrders(database, query({ search: '25.00' })).items.map((o) => o.orderNo)).toEqual([
      'WP0025'
    ]);
    expect(searchOrders(database, query({ search: 'Demo App' })).total).toBe(25);
    expect(searchOrders(database, query({ search: 'app_biz_1' })).total).toBe(25);
  });

  it('treats LIKE wildcards in the search term literally', () => {
    const database = createDatabase();
    insertApp(database, { id: 'app_rec_1', appId: 'app_biz_1', name: 'Demo App' });
    insertAccount(database, { id: 'acct_1', name: 'Main Account', appId: '2021007134679784' });
    insertOrder(database, {
      id: 'ord_esc_1',
      orderNo: 'WP_ESC_1',
      outTradeNo: 'A_B',
      amountCents: 100,
      status: 'expired',
      appId: 'app_rec_1',
      accountId: 'acct_1',
      createdAt: '2026-01-02T00:00:00.000Z'
    });
    insertOrder(database, {
      id: 'ord_esc_2',
      orderNo: 'WP_ESC_2',
      outTradeNo: 'AXB',
      amountCents: 100,
      status: 'expired',
      appId: 'app_rec_1',
      accountId: 'acct_1',
      createdAt: '2026-01-02T00:00:01.000Z'
    });

    expect(searchOrders(database, query({ search: 'A_B' })).items.map((o) => o.outTradeNo)).toEqual([
      'A_B'
    ]);
    expect(searchOrders(database, query({ search: '%' })).total).toBe(0);
  });
});

describe('receipts, events, deliveries, accounts and apps search', () => {
  function seedShared(database: TestDatabase) {
    insertApp(database, {
      id: 'app_rec_1',
      appId: 'app_biz_1',
      name: 'Demo App',
      callbackUrl: 'http://localhost:3000/api/orders/wopay/notify'
    });
    insertAccount(database, {
      id: 'acct_1',
      name: 'Main Account',
      appId: '2021007134679784',
      billUserId: '2088702337947192',
      businessAppId: 'app_rec_1',
      enabled: 1
    });
    insertAccount(database, {
      id: 'acct_2',
      name: '备用账号',
      appId: '2021000000000001',
      enabled: 0
    });
    seedOrders(database, 2);
  }

  it('searches receipts by memo, match state label, matched order number and account name', () => {
    const database = createDatabase();
    seedShared(database);
    insertReceipt(database, {
      id: 'rcp_1',
      accountLogId: 'LOG_A1',
      accountId: 'acct_1',
      transMemo: '午餐',
      matchState: 'orphan',
      alipayOrderNo: 'ALI1',
      createdAt: '2026-01-01T01:00:00.000Z'
    });
    insertReceipt(database, {
      id: 'rcp_2',
      accountLogId: 'LOG_B2',
      accountId: 'acct_1',
      transMemo: '咖啡',
      matchState: 'matched',
      matchedOrderId: 'ord_1',
      merchantOrderNo: 'M_2',
      createdAt: '2026-01-01T01:00:01.000Z'
    });
    insertReceipt(database, {
      id: 'rcp_3',
      accountLogId: 'LOG_C3',
      accountId: 'acct_2',
      matchState: 'ignored_not_income',
      createdAt: '2026-01-01T01:00:02.000Z'
    });

    expect(searchReceipts(database, query({ search: '咖啡' })).items.map((r) => r.id)).toEqual([
      'rcp_2'
    ]);
    expect(searchReceipts(database, query({ search: '孤立流水' })).items.map((r) => r.id)).toEqual([
      'rcp_1'
    ]);
    expect(searchReceipts(database, query({ search: 'WP0001' })).items.map((r) => r.id)).toEqual([
      'rcp_2'
    ]);
    expect(searchReceipts(database, query({ search: 'Main Account' })).total).toBe(2);
    expect(searchReceipts(database, query({ search: '备用' })).items.map((r) => r.id)).toEqual([
      'rcp_3'
    ]);
  });

  it('searches events by type label, order number and app name', () => {
    const database = createDatabase();
    seedShared(database);
    insertEvent(database, {
      id: 'evt_1',
      eventId: 'evt-uuid-1',
      type: 'order.paid',
      orderId: 'ord_1',
      appId: 'app_rec_1',
      createdAt: '2026-01-01T02:00:00.000Z'
    });
    insertEvent(database, {
      id: 'evt_2',
      eventId: 'evt-uuid-2',
      type: 'order.expired',
      orderId: 'ord_2',
      appId: 'app_rec_1',
      createdAt: '2026-01-01T02:00:01.000Z'
    });

    expect(searchEvents(database, query({ search: '订单支付成功' })).items.map((e) => e.id)).toEqual([
      'evt_1'
    ]);
    expect(searchEvents(database, query({ search: 'WP0002' })).items.map((e) => e.id)).toEqual([
      'evt_2'
    ]);
    expect(searchEvents(database, query({ search: 'Demo App' })).total).toBe(2);
    expect(searchEvents(database, query({ search: 'evt-uuid-1' })).total).toBe(1);
  });

  it('searches deliveries by status label, response code, url and app name', () => {
    const database = createDatabase();
    seedShared(database);
    insertDelivery(database, {
      id: 'dlv_1',
      eventId: 'evt-uuid-1',
      appId: 'app_rec_1',
      url: 'http://localhost:3000/api/orders/wopay/notify',
      status: 'success',
      attempts: 1,
      lastStatusCode: 200,
      createdAt: '2026-01-01T03:00:00.000Z'
    });
    insertDelivery(database, {
      id: 'dlv_2',
      eventId: 'evt-uuid-2',
      appId: 'app_rec_1',
      url: 'https://foo.test/hook',
      status: 'abandoned',
      attempts: 5,
      lastStatusCode: 500,
      createdAt: '2026-01-01T03:00:01.000Z'
    });

    expect(searchDeliveries(database, query({ search: '已放弃' })).items.map((d) => d.id)).toEqual([
      'dlv_2'
    ]);
    expect(searchDeliveries(database, query({ search: '500' })).items.map((d) => d.id)).toEqual([
      'dlv_2'
    ]);
    expect(searchDeliveries(database, query({ search: 'wopay/notify' })).items.map((d) => d.id)).toEqual([
      'dlv_1'
    ]);
    expect(searchDeliveries(database, query({ search: 'Demo App' })).total).toBe(2);
  });

  it('searches accounts and apps without exposing secrets', () => {
    const database = createDatabase();
    seedShared(database);

    expect(searchAccounts(database, query({ search: 'Main' })).items.map((a) => a.id)).toEqual([
      'acct_1'
    ]);
    expect(searchAccounts(database, query({ search: '2088702337947192' })).items[0].id).toBe('acct_1');
    expect(searchAccounts(database, query({ search: 'Demo App' })).items.map((a) => a.id)).toEqual([
      'acct_1'
    ]);
    expect(searchAccounts(database, query({ search: '已停用' })).items.map((a) => a.id)).toEqual([
      'acct_2'
    ]);

    expect(searchApps(database, query({ search: 'Demo' })).total).toBe(1);
    expect(searchApps(database, query({ search: 'app_biz_1' })).total).toBe(1);
    expect(searchApps(database, query({ search: '已启用' })).total).toBe(1);
    expect(searchApps(database, query({ search: 'secret-value-should-not-be-searchable' })).total).toBe(0);
  });
});

describe('list filters on services', () => {
  function seedFilters(database: TestDatabase) {
    insertApp(database, { id: 'app_rec_1', appId: 'app_biz_1', name: 'Demo App' });
    insertApp(database, { id: 'app_rec_2', appId: 'app_biz_2', name: 'Other App', enabled: 0 });
    insertAccount(database, {
      id: 'acct_1',
      name: 'Main Account',
      appId: '2021007134679784',
      businessAppId: 'app_rec_1',
      enabled: 1
    });
    insertAccount(database, { id: 'acct_2', name: '备用账号', appId: '2021000000000001', enabled: 0 });
    insertOrder(database, {
      id: 'ord_1',
      orderNo: 'WP0001',
      outTradeNo: 'EXT_1',
      amountCents: 100,
      status: 'pending',
      appId: 'app_rec_1',
      accountId: 'acct_1',
      createdAt: '2026-01-01T00:00:01.000Z'
    });
    insertOrder(database, {
      id: 'ord_2',
      orderNo: 'WP0002',
      outTradeNo: 'EXT_2',
      amountCents: 200,
      status: 'paid',
      appId: 'app_rec_1',
      accountId: 'acct_1',
      createdAt: '2026-01-01T00:00:02.000Z'
    });
    insertOrder(database, {
      id: 'ord_3',
      orderNo: 'WP0003',
      outTradeNo: 'EXT_3',
      amountCents: 300,
      status: 'expired',
      appId: 'app_rec_2',
      accountId: 'acct_1',
      createdAt: '2026-01-01T00:00:03.000Z'
    });
    insertOrder(database, {
      id: 'ord_4',
      orderNo: 'WP0004',
      outTradeNo: 'EXT_4',
      amountCents: 400,
      status: 'canceled',
      appId: 'app_rec_2',
      accountId: 'acct_1',
      createdAt: '2026-01-01T00:00:04.000Z'
    });
    insertReceipt(database, {
      id: 'rcp_1',
      accountLogId: 'LOG_1',
      accountId: 'acct_1',
      matchState: 'orphan',
      createdAt: '2026-01-01T01:00:00.000Z'
    });
    insertReceipt(database, {
      id: 'rcp_2',
      accountLogId: 'LOG_2',
      accountId: 'acct_1',
      matchState: 'matched',
      matchedOrderId: 'ord_2',
      createdAt: '2026-01-01T01:00:01.000Z'
    });
    insertReceipt(database, {
      id: 'rcp_3',
      accountLogId: 'LOG_3',
      accountId: 'acct_2',
      matchState: 'ignored_not_income',
      createdAt: '2026-01-01T01:00:02.000Z'
    });
    insertEvent(database, {
      id: 'evt_1',
      eventId: 'evt-uuid-1',
      type: 'order.paid',
      orderId: 'ord_2',
      appId: 'app_rec_1',
      createdAt: '2026-01-01T02:00:00.000Z'
    });
    insertEvent(database, {
      id: 'evt_2',
      eventId: 'evt-uuid-2',
      type: 'order.expired',
      orderId: 'ord_3',
      appId: 'app_rec_2',
      createdAt: '2026-01-01T02:00:01.000Z'
    });
    insertDelivery(database, {
      id: 'dlv_1',
      eventId: 'evt-uuid-1',
      appId: 'app_rec_1',
      url: 'http://localhost:3000/api/orders/wopay/notify',
      status: 'success',
      attempts: 1,
      lastStatusCode: 200,
      createdAt: '2026-01-01T03:00:00.000Z'
    });
    insertDelivery(database, {
      id: 'dlv_2',
      eventId: 'evt-uuid-2',
      appId: 'app_rec_2',
      url: 'https://foo.test/hook',
      status: 'abandoned',
      attempts: 8,
      lastStatusCode: 500,
      createdAt: '2026-01-01T03:00:01.000Z'
    });
  }

  it('filters orders by status, app and archive state', () => {
    const database = createDatabase();
    seedFilters(database);
    database
      .prepare('UPDATE orders SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'ord_3');

    const definitions = buildOrderListFilters(database);
    expect(definitions.map((definition) => definition.key)).toEqual(['status', 'app', 'archived']);
    expect(definitions[0].options.map((option) => option.value)).toEqual([
      'pending',
      'paid',
      'expired',
      'canceled'
    ]);
    expect(definitions[0].options.find((option) => option.value === 'paid')?.label).toBe('已支付');
    expect(
      [...definitions[1].options].sort((a, b) => a.value.localeCompare(b.value))
    ).toEqual([
      { value: 'app_rec_1', label: 'Demo App' },
      { value: 'app_rec_2', label: 'Other App' }
    ]);

    const defaultList = searchOrders(database, query(), definitions);
    expect(defaultList.items.map((order) => order.id)).toEqual(['ord_4', 'ord_2', 'ord_1']);
    expect(defaultList.filters).toEqual({ archived: 'active' });

    expect(
      searchOrders(database, query({ filters: { status: 'paid' } }), definitions).items.map(
        (order) => order.id
      )
    ).toEqual(['ord_2']);
    expect(
      searchOrders(database, query({ filters: { app: 'app_rec_2' } }), definitions).items.map(
        (order) => order.id
      )
    ).toEqual(['ord_4']);
    expect(
      searchOrders(
        database,
        query({ filters: { status: 'expired', archived: 'archived' } }),
        definitions
      ).items.map((order) => order.id)
    ).toEqual(['ord_3']);
    expect(
      searchOrders(database, query({ filters: { archived: 'archived' } }), definitions).items.map(
        (order) => order.id
      )
    ).toEqual(['ord_3']);
  });

  it('falls back to defaults for invalid filter values and honours options for other filters', () => {
    const database = createDatabase();
    seedFilters(database);
    database
      .prepare('UPDATE orders SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'ord_3');
    const definitions = buildOrderListFilters(database);

    const invalidArchive = searchOrders(
      database,
      query({ filters: { archived: 'bogus' } }),
      definitions
    );
    expect(invalidArchive.filters).toEqual({ archived: 'active' });
    expect(invalidArchive.items.map((order) => order.id)).toEqual(['ord_4', 'ord_2', 'ord_1']);

    const invalidStatus = searchOrders(
      database,
      query({ filters: { status: 'nonexistent' } }),
      definitions
    );
    expect(invalidStatus.filters).toEqual({ archived: 'active' });
    expect(invalidStatus.items.map((order) => order.id)).toEqual(['ord_4', 'ord_2', 'ord_1']);

    const invalidApp = searchOrders(
      database,
      query({ filters: { app: 'app_missing' } }),
      definitions
    );
    expect(invalidApp.items.map((order) => order.id)).toEqual(['ord_4', 'ord_2', 'ord_1']);
  });

  it('intersects search with filters and clamps the page against the filtered total', () => {
    const database = createDatabase();
    seedFilters(database);

    const combined = searchOrders(
      database,
      query({ search: 'Demo App', filters: { status: 'paid' } }),
      buildOrderListFilters(database)
    );
    expect(combined.items.map((order) => order.id)).toEqual(['ord_2']);

    const empty = searchOrders(
      database,
      query({ search: 'WP0004', filters: { status: 'paid' } }),
      buildOrderListFilters(database)
    );
    expect(empty.total).toBe(0);
    expect(empty.items).toEqual([]);

    for (let index = 1; index <= 15; index += 1) {
      insertOrder(database, {
        id: `ord_paid_${index}`,
        orderNo: `WPP${String(index).padStart(2, '0')}`,
        outTradeNo: `EXTP_${index}`,
        amountCents: 100,
        status: 'paid',
        appId: 'app_rec_1',
        accountId: 'acct_1',
        createdAt: `2026-01-03T00:00:${String(index).padStart(2, '0')}.000Z`
      });
    }
    const filteredPage = searchOrders(
      database,
      query({ page: 9, pageSize: 10, filters: { status: 'paid' } }),
      buildOrderListFilters(database)
    );
    expect(filteredPage.total).toBe(16);
    expect(filteredPage.totalPages).toBe(2);
    expect(filteredPage.page).toBe(2);
    expect(filteredPage.items).toHaveLength(6);
  });

  it('filters receipts, events and deliveries with archive state', () => {
    const database = createDatabase();
    seedFilters(database);
    database
      .prepare('UPDATE receipts SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'rcp_2');
    database
      .prepare('UPDATE events SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'evt_2');
    database
      .prepare('UPDATE webhook_deliveries SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'dlv_2');

    expect(RECEIPT_LIST_FILTERS.map((definition) => definition.key)).toEqual([
      'match_state',
      'archived'
    ]);
    expect(
      searchReceipts(database, query(), RECEIPT_LIST_FILTERS).items.map((receipt) => receipt.id)
    ).toEqual(['rcp_3', 'rcp_1']);
    expect(
      searchReceipts(database, query({ filters: { match_state: 'orphan' } }), RECEIPT_LIST_FILTERS)
        .items.map((receipt) => receipt.id)
    ).toEqual(['rcp_1']);
    expect(
      searchReceipts(
        database,
        query({ filters: { match_state: 'matched', archived: 'archived' } }),
        RECEIPT_LIST_FILTERS
      ).items.map((receipt) => receipt.id)
    ).toEqual(['rcp_2']);

    expect(EVENT_LIST_FILTERS.map((definition) => definition.key)).toEqual(['type', 'archived']);
    expect(searchEvents(database, query(), EVENT_LIST_FILTERS).items.map((event) => event.id)).toEqual([
      'evt_1'
    ]);
    expect(
      searchEvents(database, query({ filters: { type: 'order.expired' } }), EVENT_LIST_FILTERS).total
    ).toBe(0);
    expect(
      searchEvents(
        database,
        query({ filters: { type: 'order.expired', archived: 'archived' } }),
        EVENT_LIST_FILTERS
      ).items.map((event) => event.id)
    ).toEqual(['evt_2']);

    expect(DELIVERY_LIST_FILTERS.map((definition) => definition.key)).toEqual([
      'status',
      'archived'
    ]);
    expect(
      searchDeliveries(database, query(), DELIVERY_LIST_FILTERS).items.map((delivery) => delivery.id)
    ).toEqual(['dlv_1']);
    expect(
      searchDeliveries(database, query({ filters: { status: 'abandoned' } }), DELIVERY_LIST_FILTERS)
        .total
    ).toBe(0);
    expect(
      searchDeliveries(
        database,
        query({ filters: { status: 'abandoned', archived: 'archived' } }),
        DELIVERY_LIST_FILTERS
      ).items.map((delivery) => delivery.id)
    ).toEqual(['dlv_2']);
  });

  it('filters accounts and apps by enabled state', () => {
    const database = createDatabase();
    seedFilters(database);

    expect(ACCOUNT_LIST_FILTERS).toEqual([
      {
        key: 'enabled',
        label: '启用状态',
        options: [
          { value: '1', label: '已启用' },
          { value: '0', label: '已停用' }
        ],
        columnSql: 'CAST(ac.enabled AS TEXT) = ?'
      }
    ]);
    expect(
      searchAccounts(database, query({ filters: { enabled: '1' } }), ACCOUNT_LIST_FILTERS).items.map(
        (account) => account.id
      )
    ).toEqual(['acct_1']);
    expect(
      searchAccounts(database, query({ filters: { enabled: '0' } }), ACCOUNT_LIST_FILTERS).items.map(
        (account) => account.id
      )
    ).toEqual(['acct_2']);
    expect(
      searchAccounts(database, query({ filters: { enabled: 'yes' } }), ACCOUNT_LIST_FILTERS).items.map(
        (account) => account.id
      )
    ).toEqual(['acct_2', 'acct_1']);

    expect(APP_LIST_FILTERS).toEqual([
      {
        key: 'enabled',
        label: '启用状态',
        options: [
          { value: '1', label: '已启用' },
          { value: '0', label: '已停用' }
        ],
        columnSql: 'CAST(a.enabled AS TEXT) = ?'
      }
    ]);
    expect(
      searchApps(database, query({ filters: { enabled: '1' } }), APP_LIST_FILTERS).items.map(
        (app) => app.id
      )
    ).toEqual(['app_rec_1']);
    expect(
      searchApps(database, query({ filters: { enabled: '0' } }), APP_LIST_FILTERS).items.map(
        (app) => app.id
      )
    ).toEqual(['app_rec_2']);
  });

  it('hides archived rows from overview list helpers while keeping search opt-in', () => {
    const database = createDatabase();
    seedFilters(database);
    database
      .prepare('UPDATE orders SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'ord_2');
    database
      .prepare('UPDATE receipts SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'rcp_2');
    database
      .prepare('UPDATE events SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'evt_1');
    database
      .prepare('UPDATE webhook_deliveries SET archived_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', 'dlv_1');

    expect(listOrders(database).map((order) => order.id)).toEqual(['ord_4', 'ord_3', 'ord_1']);
    expect(listReceipts(database).map((receipt) => receipt.id)).toEqual(['rcp_3', 'rcp_1']);
    expect(listEvents(database).map((event) => event.id)).toEqual(['evt_2']);
    expect(listDeliveries(database).map((delivery) => delivery.id)).toEqual(['dlv_2']);

    expect(
      searchOrders(database, query({ filters: { archived: 'archived' } })).items.map(
        (order) => order.id
      )
    ).toEqual(['ord_2']);
    expect(
      searchReceipts(database, query({ filters: { archived: 'archived' } })).items.map(
        (receipt) => receipt.id
      )
    ).toEqual(['rcp_2']);
    expect(
      searchEvents(database, query({ filters: { archived: 'archived' } })).items.map(
        (event) => event.id
      )
    ).toEqual(['evt_1']);
    expect(
      searchDeliveries(database, query({ filters: { archived: 'archived' } })).items.map(
        (delivery) => delivery.id
      )
    ).toEqual(['dlv_1']);
  });
});

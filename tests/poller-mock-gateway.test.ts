import { createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openDatabase, migrateDatabase } from '@/src/lib/db';
import { loadConfig } from '@/src/lib/config';
import { formatShanghaiDateTime } from '@/src/lib/time';
import { createAccount } from '@/src/services/account-service';
import { createApp } from '@/src/services/app-service';
import {
  createOrder,
  expireOrdersCoveredByPoll,
  getOrderByOutTradeNo
} from '@/src/services/order-service';
import { listDeliveries, listEvents } from '@/src/services/event-service';
import { getPollCoverage } from '@/src/services/poll-coverage-service';
import { pollAccountOnce } from '@/src/worker/poller';

function generateRsaKeyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
}

function buildSignedAccountLogResponse(alipayPrivateKeyPem: string, detailList: unknown[]) {
  const payload = {
    code: '10000',
    msg: 'Success',
    page_no: '1',
    page_size: '1000',
    total_size: String(detailList.length),
    detail_list: detailList
  };
  const content = JSON.stringify(payload);
  const signer = createSign('RSA-SHA256');
  signer.update(content, 'utf8');
  signer.end();
  const sign = signer.sign(alipayPrivateKeyPem, 'base64');
  return JSON.stringify({ alipay_data_bill_accountlog_query_response: payload, sign });
}

function setupAccountWithApp(database: ReturnType<typeof openDatabase>) {
  const appKeys = generateRsaKeyPair();
  const alipayKeys = generateRsaKeyPair();
  const config = { ...loadConfig(), alipayGateway: 'https://mock.alipay.local/gateway.do' };
  const app = createApp(database, {
    name: 'demo-app',
    callbackUrl: 'https://business.example.com/webhook'
  });
  const account = createAccount(
    database,
    {
      name: 'mock-account',
      billUserId: '2088123456789012',
      appId: '2021000000000000',
      appPrivateKey: appKeys.privateKey,
      alipayPublicKey: alipayKeys.publicKey,
      qrCodePath: 'qr.png',
      businessAppId: app.id,
      enabled: true
    },
    config
  );
  return { config, app, account, alipayKeys };
}

describe('worker poller with mock alipay gateway', () => {
  it('polls accountlog, matches serial receipt once, and creates event + delivery', async () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    const { config, app, account, alipayKeys } = setupAccountWithApp(database);
    const created = createOrder(database, {
      appId: app.id,
      outTradeNo: 'EXT-001',
      amount: '10.00'
    });
    const detailEntry = {
      account_log_id: 'ALOG-001',
      alipay_order_no: '2026122400001',
      direction: '收入',
      trans_amount: '10.00',
      trans_dt: formatShanghaiDateTime(new Date()),
      other_account: '张*(a*@example.com)',
      type: '交易'
    };
    const signedResponse = buildSignedAccountLogResponse(alipayKeys.privateKey, [detailEntry]);
    let gatewayRequests = 0;
    const mockFetch = (async () => {
      gatewayRequests += 1;
      return new Response(signedResponse, { status: 200 });
    }) as unknown as typeof fetch;

    const firstPoll = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(gatewayRequests).toBe(1);
    expect(firstPoll.queried).toBe(true);
    expect(firstPoll.newReceipts).toBe(1);
    expect(firstPoll.matched).toBe(1);
    expect(firstPoll.expired).toBe(0);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT-001')!.status).toBe('paid');
    expect(listEvents(database)).toHaveLength(1);
    const [event] = listEvents(database);
    const eventPayload = JSON.parse(event.payloadJson);
    expect(eventPayload.type).toBe('order.paid');
    expect(eventPayload.data.order_no).toBe(created.order.orderNo);
    expect(eventPayload.data.out_trade_no).toBe('EXT-001');
    expect(eventPayload.data.amount).toBe('10.00');
    expect(eventPayload.data.paid_at).toBeTruthy();
    expect(listDeliveries(database)).toHaveLength(1);
    expect(getPollCoverage(database, account.id).lastCoveredUntil).toBeTruthy();

    const secondPoll = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(secondPoll.queried).toBe(false);
    expect(gatewayRequests).toBe(1);
    expect(listEvents(database)).toHaveLength(1);
  });

  it('clamps query start_time to the 31-day window limit for very old pending orders', async () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    const { config, app, account, alipayKeys } = setupAccountWithApp(database);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT-OLD', amount: '15.00' });
    const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
    const farFuture = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    database
      .prepare(
        'UPDATE orders SET created_at = ?, pay_deadline = ?, lock_expires_at = ? WHERE id = ?'
      )
      .run(sixtyDaysAgo, farFuture, farFuture, created.order.id);
    const signedResponse = buildSignedAccountLogResponse(alipayKeys.privateKey, []);
    let capturedStartTime = '';
    let capturedEndTime = '';
    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ''));
      const bizContent = JSON.parse(body.get('biz_content') ?? '{}');
      capturedStartTime = bizContent.start_time;
      capturedEndTime = bizContent.end_time;
      return new Response(signedResponse, { status: 200 });
    }) as unknown as typeof fetch;

    const result = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(result.error).toBeUndefined();
    const spanMs =
      new Date(capturedEndTime.replace(' ', 'T') + '+08:00').getTime() -
      new Date(capturedStartTime.replace(' ', 'T') + '+08:00').getTime();
    expect(spanMs).toBeLessThanOrEqual(31 * 24 * 3600 * 1000);
    expect(spanMs).toBeGreaterThan(30 * 24 * 3600 * 1000);
  });

  it('ignores duplicated account_log_id across polls while order still pending', async () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    const { config, app, account, alipayKeys } = setupAccountWithApp(database);
    createOrder(database, { appId: app.id, outTradeNo: 'EXT-002', amount: '12.00' });
    const unrelatedEntry = {
      account_log_id: 'ALOG-002',
      direction: '收入',
      trans_amount: '99.00',
      trans_dt: formatShanghaiDateTime(new Date()),
      type: '交易'
    };
    const signedResponse = buildSignedAccountLogResponse(alipayKeys.privateKey, [unrelatedEntry]);
    const mockFetch = (async () => new Response(signedResponse, { status: 200 })) as unknown as typeof fetch;

    const firstPoll = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(firstPoll.newReceipts).toBe(1);
    expect(firstPoll.matched).toBe(0);
    const secondPoll = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(secondPoll.queried).toBe(true);
    expect(secondPoll.newReceipts).toBe(0);
    const receiptCount = (
      database.prepare('SELECT COUNT(*) AS count FROM receipts').get() as { count: number }
    ).count;
    expect(receiptCount).toBe(1);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT-002')!.status).toBe('pending');
  });

  it('expires order after successful poll coverage passes lock_expires_at and emits order.expired', async () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    const { config, app, account, alipayKeys } = setupAccountWithApp(database);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT-EXP', amount: '10.00' });
    const past = new Date(Date.now() - 20_000).toISOString();
    database
      .prepare('UPDATE orders SET pay_deadline = ?, lock_expires_at = ? WHERE id = ?')
      .run(past, past, created.order.id);
    const signedResponse = buildSignedAccountLogResponse(alipayKeys.privateKey, []);
    const mockFetch = (async () => new Response(signedResponse, { status: 200 })) as unknown as typeof fetch;

    const result = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(result.queried).toBe(true);
    expect(result.expired).toBe(1);
    const expired = getOrderByOutTradeNo(database, app.id, 'EXT-EXP')!;
    expect(expired.status).toBe('expired');
    expect(expired.closedAt).toBeTruthy();
    expect(listEvents(database).some((event) => event.type === 'order.expired')).toBe(true);
    expect(listDeliveries(database)).toHaveLength(1);
  });

  it('captures late receipts as orphan during the late receipt grace window after expiry', async () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    const { config, app, account, alipayKeys } = setupAccountWithApp(database);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT-LATE', amount: '10.00' });
    const createdAt = new Date(Date.now() - 200_000).toISOString();
    const payDeadline = new Date(Date.now() - 110_000).toISOString();
    const lockExpiresAt = new Date(Date.now() - 90_000).toISOString();
    database
      .prepare(
        'UPDATE orders SET created_at = ?, pay_deadline = ?, lock_expires_at = ? WHERE id = ?'
      )
      .run(createdAt, payDeadline, lockExpiresAt, created.order.id);
    expireOrdersCoveredByPoll(
      database,
      account.id,
      new Date(Date.now() - 80_000).toISOString()
    );
    expect(getOrderByOutTradeNo(database, app.id, 'EXT-LATE')!.status).toBe('expired');

    const lateEntry = {
      account_log_id: 'ALOG-LATE',
      direction: '收入',
      trans_amount: '10.00',
      trans_dt: formatShanghaiDateTime(new Date(Date.now() - 100_000)),
      type: '交易'
    };
    const signedResponse = buildSignedAccountLogResponse(alipayKeys.privateKey, [lateEntry]);
    const mockFetch = (async () => new Response(signedResponse, { status: 200 })) as unknown as typeof fetch;

    const result = await pollAccountOnce({ database, config, account, fetchImpl: mockFetch });
    expect(result.queried).toBe(true);
    expect(result.newReceipts).toBe(1);
    expect(result.matched).toBe(0);
    const receipt = database
      .prepare('SELECT match_state FROM receipts WHERE account_log_id = ?')
      .get('ALOG-LATE') as { match_state: string } | undefined;
    expect(receipt?.match_state).toBe('orphan');
    expect(getOrderByOutTradeNo(database, app.id, 'EXT-LATE')!.status).toBe('expired');
  });

  it('does not expire a pending order or advance coverage when polling fails', async () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    const { config, app, account } = setupAccountWithApp(database);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT-FAIL', amount: '10.00' });
    const past = new Date(Date.now() - 20_000).toISOString();
    database
      .prepare('UPDATE orders SET pay_deadline = ?, lock_expires_at = ? WHERE id = ?')
      .run(past, past, created.order.id);
    const failingFetch = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const result = await pollAccountOnce({ database, config, account, fetchImpl: failingFetch });
    expect(result.error).toBeTruthy();
    expect(result.expired).toBe(0);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT-FAIL')!.status).toBe('pending');
    expect(listEvents(database)).toHaveLength(0);
    const runtime = database
      .prepare(
        'SELECT last_error, last_success_at, last_covered_until FROM operation_runtime_state WHERE key = ?'
      )
      .get(`poll:${account.id}`) as {
      last_error: string | null;
      last_success_at: string | null;
      last_covered_until: string | null;
    };
    expect(runtime.last_error).toContain('network down');
    expect(runtime.last_success_at).toBeNull();
    expect(runtime.last_covered_until).toBeNull();
  });
});

import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@/src/lib/config';
import { migrateDatabase, openDatabase } from '@/src/lib/db';
import { formatShanghaiDateTime } from '@/src/lib/time';
import { createAccount } from '@/src/services/account-service';
import { createApp } from '@/src/services/app-service';
import { listDeliveries, listEvents } from '@/src/services/event-service';
import { matchReceiptToOrder } from '@/src/services/matcher-service';
import {
  AccountBusyError,
  cancelOrderByBusinessApi,
  createOrder,
  expireOrdersCoveredByPoll,
  getOrderByOrderNo,
  getOrderByOutTradeNo
} from '@/src/services/order-service';
import { recordPollSuccess } from '@/src/services/poll-coverage-service';
import { insertReceiptIfNew } from '@/src/services/receipt-service';

function setup() {
  const database = openDatabase(':memory:');
  migrateDatabase(database);
  return database;
}

function generateRsaKeyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
}

function createBoundAccount(
  database: ReturnType<typeof setup>,
  appId: string,
  options: { qrCodePath?: string | null; enabled?: boolean } = {}
) {
  const keys = generateRsaKeyPair();
  return createAccount(
    database,
    {
      name: 'test-account',
      billUserId: '2088123456789012',
      appId: '2021000000000000',
      appPrivateKey: keys.privateKey,
      alipayPublicKey: keys.publicKey,
      qrCodePath: options.qrCodePath === undefined ? 'qr.png' : options.qrCodePath,
      businessAppId: appId,
      enabled: options.enabled ?? true
    },
    loadConfig()
  );
}

describe('orders and matching', () => {
  it('creates order with pay_deadline/lock_expires_at and is idempotent by out_trade_no', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo' });
    const account = createBoundAccount(database, app.id);
    const result = createOrder(
      database,
      { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' },
      'http://localhost:3100'
    );
    expect(result.created).toBe(true);
    expect(result.order.amountCents).toBe(1000);
    expect(result.order.qrCodeUrl).toBe(
      `http://localhost:3100/wopay/api/public/qr/account/${account.id}`
    );
    expect(
      new Date(result.order.payDeadline).getTime() - new Date(result.order.createdAt).getTime()
    ).toBe(90_000);
    expect(
      new Date(result.order.lockExpiresAt).getTime() - new Date(result.order.payDeadline).getTime()
    ).toBe(20_000);
    const duplicate = createOrder(database, {
      appId: app.id,
      outTradeNo: 'EXT1',
      amount: '10.00'
    });
    expect(duplicate.created).toBe(false);
    expect(duplicate.order.id).toBe(result.order.id);
  });

  it('selects free bound accounts and throws ACCOUNT_BUSY when all accounts are occupied', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo' });
    const firstAccount = createBoundAccount(database, app.id);
    const secondAccount = createBoundAccount(database, app.id);
    const firstOrder = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const secondOrder = createOrder(database, { appId: app.id, outTradeNo: 'EXT2', amount: '20.00' });
    expect(firstOrder.order.alipayAccountId).toBe(firstAccount.id);
    expect(secondOrder.order.alipayAccountId).toBe(secondAccount.id);
    let busyError: unknown = null;
    try {
      createOrder(database, { appId: app.id, outTradeNo: 'EXT3', amount: '30.00' });
    } catch (error) {
      busyError = error;
    }
    expect(busyError).toBeInstanceOf(AccountBusyError);
    expect((busyError as AccountBusyError).retryAfterSeconds).toBeGreaterThan(0);
  });

  it('throws NO_BOUND_ALIPAY_ACCOUNT without bound account and ACCOUNT_QR_CODE_MISSING without QR', () => {
    const database = setup();
    const appWithoutAccount = createApp(database, { name: 'empty' });
    expect(() =>
      createOrder(database, { appId: appWithoutAccount.id, outTradeNo: 'EXT1', amount: '10.00' })
    ).toThrow('NO_BOUND_ALIPAY_ACCOUNT');
    const appWithoutQr = createApp(database, { name: 'no-qr' });
    createBoundAccount(database, appWithoutQr.id, { qrCodePath: null });
    expect(() =>
      createOrder(database, { appId: appWithoutQr.id, outTradeNo: 'EXT1', amount: '10.00' })
    ).toThrow('ACCOUNT_QR_CODE_MISSING');
  });

  it('matches serial receipt by amount within window and emits order.paid', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
    const account = createBoundAccount(database, app.id);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const inserted = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-1',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      raw: { account_log_id: 'log-1' }
    });
    expect(inserted.inserted).toBe(true);
    const matched = matchReceiptToOrder(database, inserted.receipt!);
    expect(matched.matched).toBe(true);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('paid');
    expect(getOrderByOrderNo(database, created.order.orderNo)!.paidAt).toBeTruthy();
    expect(listEvents(database)).toHaveLength(1);
    expect(listDeliveries(database)).toHaveLength(1);
  });

  it('marks receipt orphan when amount or time window does not match', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo' });
    const account = createBoundAccount(database, app.id);
    createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const underpaid = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-underpaid',
      direction: '收入',
      amountCents: 999,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    const underpaidResult = matchReceiptToOrder(database, underpaid.receipt!);
    expect(underpaidResult.matched).toBe(false);
    expect(underpaidResult.state).toBe('orphan');
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('pending');
    expect(listEvents(database)).toHaveLength(0);

    const lateReceipt = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-late',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date(Date.now() + 10 * 60 * 1000)),
      raw: {}
    });
    const lateResult = matchReceiptToOrder(database, lateReceipt.receipt!);
    expect(lateResult.matched).toBe(false);
    expect(lateResult.state).toBe('orphan');
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('pending');
  });

  it('marks receipts orphan when trans_dt falls outside the order window', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo' });
    const account = createBoundAccount(database, app.id);
    const order = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });

    const early = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-too-early',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date(new Date(order.order.createdAt).getTime() - 5_000)),
      raw: {}
    });
    const earlyResult = matchReceiptToOrder(database, early.receipt!);
    expect(earlyResult.matched).toBe(false);
    expect(earlyResult.state).toBe('orphan');

    const late = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-too-late',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date(new Date(order.order.lockExpiresAt).getTime() + 5_000)),
      raw: {}
    });
    const lateResult = matchReceiptToOrder(database, late.receipt!);
    expect(lateResult.matched).toBe(false);
    expect(lateResult.state).toBe('orphan');
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('pending');
  });

  it('ignores refund receipts', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo' });
    const account = createBoundAccount(database, app.id);
    createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const refund = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-refund',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      type: '交易退款',
      raw: {}
    });
    const refundResult = matchReceiptToOrder(database, refund.receipt!);
    expect(refundResult.matched).toBe(false);
    expect(refundResult.state).toBe('ignored_not_income');
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('pending');
  });

  it('cancels order before pay_deadline and rejects cancel in confirmation window or terminal states', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
    createBoundAccount(database, app.id);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const canceled = cancelOrderByBusinessApi(database, app.id, 'EXT1');
    expect(canceled.ok).toBe(true);
    const canceledOrder = getOrderByOutTradeNo(database, app.id, 'EXT1')!;
    expect(canceledOrder.status).toBe('canceled');
    expect(canceledOrder.closedAt).toBeTruthy();
    expect(listEvents(database).some((event) => event.type === 'order.canceled')).toBe(true);
    const repeated = cancelOrderByBusinessApi(database, app.id, 'EXT1');
    expect(repeated.ok).toBe(true);

    const settlingOrder = createOrder(database, { appId: app.id, outTradeNo: 'EXT2', amount: '20.00' });
    const pastDeadline = new Date(Date.now() - 10_000).toISOString();
    database
      .prepare('UPDATE orders SET pay_deadline = ?, lock_expires_at = ? WHERE id = ?')
      .run(pastDeadline, new Date(Date.now() + 10_000).toISOString(), settlingOrder.order.id);
    const settling = cancelOrderByBusinessApi(database, app.id, 'EXT2');
    expect(settling.ok).toBe(false);
    if (!settling.ok) expect(settling.code).toBe('ORDER_SETTLING');

    database
      .prepare("UPDATE orders SET status = 'expired' WHERE id = ?")
      .run(settlingOrder.order.id);
    const expired = cancelOrderByBusinessApi(database, app.id, 'EXT2');
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe('ORDER_EXPIRED');

    const paidOrder = createOrder(database, { appId: app.id, outTradeNo: 'EXT3', amount: '30.00' });
    database.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(paidOrder.order.id);
    const paid = cancelOrderByBusinessApi(database, app.id, 'EXT3');
    expect(paid.ok).toBe(false);
    if (!paid.ok) expect(paid.code).toBe('ORDER_ALREADY_PAID');

    const missing = cancelOrderByBusinessApi(database, app.id, 'MISSING');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('ORDER_NOT_FOUND');
    expect(created.order.status).toBe('pending');
  });

  it('expires order only after poll coverage passes lock_expires_at and emits order.expired', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
    const account = createBoundAccount(database, app.id);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const beforeLockCoverage = new Date(
      new Date(created.order.lockExpiresAt).getTime() - 1000
    ).toISOString();
    expect(expireOrdersCoveredByPoll(database, account.id, beforeLockCoverage)).toBe(0);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('pending');

    const afterLockCoverage = new Date(
      new Date(created.order.lockExpiresAt).getTime() + 1000
    ).toISOString();
    expect(expireOrdersCoveredByPoll(database, account.id, afterLockCoverage)).toBe(1);
    const expiredOrder = getOrderByOutTradeNo(database, app.id, 'EXT1')!;
    expect(expiredOrder.status).toBe('expired');
    expect(expiredOrder.closedAt).toBeTruthy();
    expect(listEvents(database).some((event) => event.type === 'order.expired')).toBe(true);
    expect(listDeliveries(database)).toHaveLength(1);
  });

  it('compensates covered pending orders to expired before creating the next order', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
    const account = createBoundAccount(database, app.id);
    const first = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    recordPollSuccess(
      database,
      account.id,
      new Date(new Date(first.order.lockExpiresAt).getTime() + 1_000).toISOString()
    );
    const second = createOrder(database, { appId: app.id, outTradeNo: 'EXT2', amount: '20.00' });
    expect(second.created).toBe(true);
    expect(second.order.alipayAccountId).toBe(account.id);
    const expired = getOrderByOutTradeNo(database, app.id, 'EXT1')!;
    expect(expired.status).toBe('expired');
    expect(expired.closedAt).toBeTruthy();
    expect(listEvents(database).filter((event) => event.type === 'order.expired')).toHaveLength(1);
  });
});

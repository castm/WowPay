import { createHmac, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openDatabase, migrateDatabase } from '@/src/lib/db';
import { loadConfig } from '@/src/lib/config';
import { formatShanghaiDateTime } from '@/src/lib/time';
import { createAccount } from '@/src/services/account-service';
import { createApp } from '@/src/services/app-service';
import { createOrder } from '@/src/services/order-service';
import { insertReceiptIfNew } from '@/src/services/receipt-service';
import { matchReceiptToOrder } from '@/src/services/matcher-service';
import {
  buildWebhookSignatureHeaders,
  deliverPendingWebhooks,
  WEBHOOK_REQUEST_TIMEOUT_MS
} from '@/src/worker/notifier';
import { pollAccountOnce } from '@/src/worker/poller';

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

describe('worker poller and notifier', () => {
  it('skips polling account without pending orders', async () => {
    const database = setup();
    const keys = generateRsaKeyPair();
    const app = createApp(database, { name: 'demo' });
    const account = createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: keys.privateKey,
        alipayPublicKey: keys.publicKey,
        qrCodePath: 'qr.png',
        businessAppId: app.id,
        enabled: true
      },
      loadConfig()
    );
    const result = await pollAccountOnce({ database, config: loadConfig(), account });
    expect(result.queried).toBe(false);
  });

  it('builds consistent webhook signature headers', () => {
    const headers = buildWebhookSignatureHeaders({
      appSecret: 'secret',
      eventId: 'evt-1',
      timestamp: '1700000000',
      rawBody: '{"id":"evt-1"}'
    });
    const expected = createHmac('sha256', 'secret')
      .update('evt-1.1700000000.{"id":"evt-1"}')
      .digest('hex');
    expect(headers.signature).toBe(expected);
    expect(headers.eventId).toBe('evt-1');
  });

  it('marks delivery success on 2xx and retry on 500', async () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
    const keys = generateRsaKeyPair();
    const account = createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: keys.privateKey,
        alipayPublicKey: keys.publicKey,
        qrCodePath: 'qr.png',
        businessAppId: app.id,
        enabled: true
      },
      loadConfig()
    );
    createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const receipt = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-1',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    matchReceiptToOrder(database, receipt.receipt!);
    let called = 0;
    const fakeFetch = (async () => {
      called += 1;
      return new Response(called === 1 ? 'fail' : 'ok', { status: called === 1 ? 500 : 200 });
    }) as unknown as typeof fetch;
    const first = await deliverPendingWebhooks({ database, fetchImpl: fakeFetch, now: new Date() });
    expect(first.failed).toBe(1);
    const second = await deliverPendingWebhooks({
      database,
      fetchImpl: fakeFetch,
      now: new Date(Date.now() + 10_000)
    });
    expect(second.succeeded).toBe(1);
  });

  it('aborts a hanging webhook request after the configured timeout and marks it retrying', async () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
    const keys = generateRsaKeyPair();
    const account = createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: keys.privateKey,
        alipayPublicKey: keys.publicKey,
        qrCodePath: 'qr.png',
        businessAppId: app.id,
        enabled: true
      },
      loadConfig()
    );
    createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const receipt = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-timeout',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    matchReceiptToOrder(database, receipt.receipt!);
    let receivedSignal: AbortSignal | undefined;
    const hangingFetch = (async (_url: string, init?: RequestInit) => {
      receivedSignal = init?.signal ?? undefined;
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }) as unknown as typeof fetch;

    const result = await deliverPendingWebhooks({
      database,
      fetchImpl: hangingFetch,
      now: new Date(),
      requestTimeoutMs: 20
    });
    expect(result.failed).toBe(1);
    expect(receivedSignal).toBeInstanceOf(AbortSignal);
    expect(receivedSignal?.aborted).toBe(true);
    expect(WEBHOOK_REQUEST_TIMEOUT_MS).toBe(10_000);
    const delivery = database
      .prepare('SELECT status, attempts, last_error FROM webhook_deliveries')
      .get() as { status: string; attempts: number; last_error: string | null };
    expect(delivery.status).toBe('retrying');
    expect(delivery.attempts).toBe(1);
    expect(delivery.last_error).toBeTruthy();
  });
});

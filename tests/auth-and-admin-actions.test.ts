import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@/src/lib/config';
import { migrateDatabase, openDatabase } from '@/src/lib/db';
import { formatShanghaiDateTime } from '@/src/lib/time';
import { hashAdminPassword, loginAdmin, verifyAdminSession } from '@/src/services/admin-auth-service';
import { createAccount } from '@/src/services/account-service';
import {
  attachReceiptToOrderManually,
  cancelOrderManually,
  markOrderPaidManually
} from '@/src/services/admin-order-action-service';
import { createApp, rotateAppSecret } from '@/src/services/app-service';
import { revealAppSecretForAdmin } from '@/src/services/app-secret-reveal-service';
import { maskAppSecret } from '@/src/lib/admin-display-formatters';
import {
  buildBusinessSignatureCanonical,
  authenticateBusinessRequest,
  signBusinessRequest
} from '@/src/services/business-api-auth-service';
import { listEvents } from '@/src/services/event-service';
import { createOrder, getOrderByOrderNo, getOrderByOutTradeNo } from '@/src/services/order-service';
import { insertReceiptIfNew } from '@/src/services/receipt-service';

function setupDatabase() {
  const database = openDatabase(':memory:');
  migrateDatabase(database);
  return database;
}

describe('admin authentication', () => {
  it('logs in with correct password and verifies session', () => {
    const database = setupDatabase();
    const config = {
      ...loadConfig(),
      adminUsername: 'admin',
      adminPasswordHash: hashAdminPassword('s3cret')
    };
    expect(loginAdmin(database, config, 'admin', 'wrong')).toBeNull();
    const token = loginAdmin(database, config, 'admin', 's3cret');
    expect(token).toBeTruthy();
    expect(verifyAdminSession(database, token)).toBe(true);
    expect(verifyAdminSession(database, 'not-a-token')).toBe(false);
  });
});

describe('business api auth', () => {
  it('accepts valid signature and rejects replay and tampered signature', () => {
    const database = setupDatabase();
    const app = createApp(database, { name: 'demo' });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({ out_trade_no: 'EXT1', amount: '10.00' });
    const canonical = buildBusinessSignatureCanonical('POST', '/api/v1/orders', timestamp, 'n1', rawBody);
    const signature = signBusinessRequest(app.appSecret, canonical);
    const first = authenticateBusinessRequest(database, {
      method: 'POST',
      path: '/api/v1/orders',
      rawBody,
      headers: { appId: app.appId, timestamp, nonce: 'n1', signature }
    });
    expect(first.ok).toBe(true);
    const replay = authenticateBusinessRequest(database, {
      method: 'POST',
      path: '/api/v1/orders',
      rawBody,
      headers: { appId: app.appId, timestamp, nonce: 'n1', signature }
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.code).toBe('NONCE_REPLAYED');
    const badSignature = authenticateBusinessRequest(database, {
      method: 'POST',
      path: '/api/v1/orders',
      rawBody,
      headers: { appId: app.appId, timestamp, nonce: 'n2', signature: 'bad' }
    });
    expect(badSignature.ok).toBe(false);
    if (!badSignature.ok) expect(badSignature.code).toBe('SIGN_INVALID');
  });

  it('accepts signatures over the public /wopay path and the app-relative path', () => {
    const database = setupDatabase();
    const app = createApp(database, { name: 'demo' });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({ out_trade_no: 'EXT1', amount: '10.00' });

    const publicCanonical = buildBusinessSignatureCanonical(
      'POST',
      '/wopay/api/v1/orders',
      timestamp,
      'n-base-1',
      rawBody
    );
    const publicSignature = signBusinessRequest(app.appSecret, publicCanonical);
    // Next.js strips basePath before route handlers run, so the incoming path
    // seen by the auth service is the app-relative one.
    const authWithPublicSignature = authenticateBusinessRequest(database, {
      method: 'POST',
      path: '/api/v1/orders',
      rawBody,
      headers: { appId: app.appId, timestamp, nonce: 'n-base-1', signature: publicSignature }
    });
    expect(authWithPublicSignature.ok).toBe(true);

    const relativeCanonical = buildBusinessSignatureCanonical(
      'POST',
      '/api/v1/orders',
      timestamp,
      'n-base-2',
      rawBody
    );
    const relativeSignature = signBusinessRequest(app.appSecret, relativeCanonical);
    const authWithRelativeSignature = authenticateBusinessRequest(database, {
      method: 'POST',
      path: '/wopay/api/v1/orders',
      rawBody,
      headers: { appId: app.appId, timestamp, nonce: 'n-base-2', signature: relativeSignature }
    });
    expect(authWithRelativeSignature.ok).toBe(true);
  });

  it('rejects expired timestamp', () => {
    const database = setupDatabase();
    const app = createApp(database, { name: 'demo' });
    const canonical = buildBusinessSignatureCanonical('POST', '/api/v1/orders', '1700000000', 'nonce1', '{}');
    const signature = signBusinessRequest(app.appSecret, canonical);
    const auth = authenticateBusinessRequest(database, {
      method: 'POST',
      path: '/api/v1/orders',
      rawBody: '{}',
      headers: { appId: app.appId, timestamp: '1700000000', nonce: 'nonce1', signature }
    });
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.code).toBe('TIMESTAMP_EXPIRED');
  });
});

describe('admin order actions', () => {
  function seedOrder(database: ReturnType<typeof setupDatabase>) {
    const keys = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/webhook' });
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
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    return { account, app, order: created.order };
  }

  it('manually marks order paid and emits event', () => {
    const database = setupDatabase();
    const { app, order } = seedOrder(database);
    expect(markOrderPaidManually(database, order.orderNo)).toBe(true);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('paid');
    expect(listEvents(database)).toHaveLength(1);
    expect(listEvents(database)[0].type).toBe('order.paid');
  });

  it('manually cancels pending order and emits order.canceled', () => {
    const database = setupDatabase();
    const { order } = seedOrder(database);
    expect(cancelOrderManually(database, order.orderNo)).toBe(true);
    const canceled = getOrderByOrderNo(database, order.orderNo)!;
    expect(canceled.status).toBe('canceled');
    expect(canceled.closedAt).toBeTruthy();
    expect(listEvents(database).some((event) => event.type === 'order.canceled')).toBe(true);
  });

  it('manually attaches orphan receipt to pending order', () => {
    const database = setupDatabase();
    const { account, app, order } = seedOrder(database);
    const inserted = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-manual-1',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    expect(attachReceiptToOrderManually(database, inserted.receipt!.id, order.id)).toBe(true);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('paid');
    expect(listEvents(database)).toHaveLength(1);
  });

  it('manually attaches orphan receipt to expired order and re-emits order.paid', () => {
    const database = setupDatabase();
    const { account, app, order } = seedOrder(database);
    const closedAt = new Date().toISOString();
    database
      .prepare("UPDATE orders SET status = 'expired', closed_at = ? WHERE id = ?")
      .run(closedAt, order.id);
    const inserted = insertReceiptIfNew(database, account.id, {
      accountLogId: 'log-manual-expired',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    expect(attachReceiptToOrderManually(database, inserted.receipt!.id, order.id)).toBe(true);
    const paidOrder = getOrderByOutTradeNo(database, app.id, 'EXT1')!;
    expect(paidOrder.status).toBe('paid');
    expect(paidOrder.closedAt).toBeNull();
    expect(paidOrder.paidAt).toBeTruthy();
    expect(listEvents(database).some((event) => event.type === 'order.paid')).toBe(true);
  });
});

describe('app secret reveal', () => {
  function setupAdminSession() {
    const database = setupDatabase();
    const config = {
      ...loadConfig(),
      adminUsername: 'admin',
      adminPasswordHash: hashAdminPassword('s3cret')
    };
    const token = loginAdmin(database, config, 'admin', 's3cret')!;
    return { database, token };
  }

  it('masks app secret keeping a short head and tail', () => {
    const masked = maskAppSecret('0123456789abcdef0123456789abcdef');
    expect(masked).toBe('012345…cdef');
    expect(masked).not.toContain('6789abcdef01234567');
  });

  it('reveals plaintext app secret for an authenticated admin session', () => {
    const { database, token } = setupAdminSession();
    const app = createApp(database, { name: 'demo' });
    const result = revealAppSecretForAdmin(database, token, app.id);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.appSecret).toBe(app.appSecret);
      expect(result.app.appId).toBe(app.appId);
    }
  });

  it('rejects reveal without a valid admin session', () => {
    const { database } = setupAdminSession();
    const app = createApp(database, { name: 'demo' });
    expect(revealAppSecretForAdmin(database, null, app.id)).toMatchObject({
      ok: false,
      code: 'ADMIN_UNAUTHORIZED'
    });
    expect(revealAppSecretForAdmin(database, 'not-a-token', app.id)).toMatchObject({
      ok: false,
      code: 'ADMIN_UNAUTHORIZED'
    });
  });

  it('reports missing app after authentication', () => {
    const { database, token } = setupAdminSession();
    expect(revealAppSecretForAdmin(database, token, 'app_missing')).toMatchObject({
      ok: false,
      code: 'APP_NOT_FOUND'
    });
  });

  it('reveals the rotated plaintext secret after rotation', () => {
    const { database, token } = setupAdminSession();
    const app = createApp(database, { name: 'demo' });
    const rotated = rotateAppSecret(database, app.id);
    expect(rotated.appSecret).not.toBe(app.appSecret);
    const result = revealAppSecretForAdmin(database, token, app.id);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.appSecret).toBe(rotated.appSecret);
  });
});

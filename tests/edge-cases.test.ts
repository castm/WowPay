import { createSign, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@/src/lib/config';
import { decryptSecret, encryptSecret } from '@/src/lib/crypto';
import { migrateDatabase, openDatabase } from '@/src/lib/db';
import { formatShanghaiDateTime } from '@/src/lib/time';
import {
  createAccount,
  getAccountById,
  updateAccount
} from '@/src/services/account-service';
import {
  applyAccountCreate,
  applyAccountEdit
} from '@/src/services/account-admin-edit-service';
import {
  deleteAccountQrCodeImage,
  readAccountQrCodeImage,
  saveAccountQrCodeImage
} from '@/src/services/account-qr-storage-service';
import { runAlipayTestQuery } from '@/src/services/alipay-test-query-service';
import {
  createApp,
  getAppById,
  rotateAppSecret,
  updateApp
} from '@/src/services/app-service';
import { insertReceiptIfNew } from '@/src/services/receipt-service';
import { matchReceiptToOrder } from '@/src/services/matcher-service';
import {
  createOrder,
  expireOrdersCoveredByPoll,
  getOrderByOutTradeNo
} from '@/src/services/order-service';
import { getSettings, updateSettings } from '@/src/services/settings-service';
import { createOrderPaidEvent, listDeliveries, listEvents } from '@/src/services/event-service';
import {
  deliverPendingWebhooks,
  redeliverWebhookManually
} from '@/src/worker/notifier';
import { computePollRetryDelaySeconds } from '@/src/worker/poll-backoff-policy';
import { pollAllEnabledAccounts, resetAccountPollBackoffStates } from '@/src/worker/poller';
import type { OrderRecord } from '@/src/lib/types';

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

function signAlipayResponse(alipayPrivateKeyPem: string, payload: Record<string, unknown>) {
  const content = JSON.stringify(payload);
  const signer = createSign('RSA-SHA256');
  signer.update(content, 'utf8');
  signer.end();
  return JSON.stringify({
    alipay_data_bill_accountlog_query_response: payload,
    sign: signer.sign(alipayPrivateKeyPem, 'base64')
  });
}

function createBoundAccountForTests(
  database: ReturnType<typeof setup>,
  appId: string,
  options: { enabled?: boolean; qrCodePath?: string | null } = {}
) {
  const keys = generateRsaKeyPair();
  return createAccount(
    database,
    {
      name: 'bound-account',
      billUserId: '2088123456789012',
      appId: 'app',
      appPrivateKey: keys.privateKey,
      alipayPublicKey: keys.publicKey,
      qrCodePath: options.qrCodePath === undefined ? 'qr.png' : options.qrCodePath,
      businessAppId: appId,
      enabled: options.enabled ?? true
    },
    loadConfig()
  );
}

describe('infra and libraries', () => {
  it('migrations are idempotent and config parsing normalizes values', () => {
    const database = openDatabase(':memory:');
    migrateDatabase(database);
    expect(() => migrateDatabase(database)).not.toThrow();
    const previous = { ...process.env };
    process.env.POLL_INTERVAL_SECONDS = '7';
    process.env.WOPAY_SECRET_KEY = 'short';
    const config = loadConfig();
    expect(config.pollIntervalSeconds).toBe(7);
    expect(config.secretKey).toHaveLength(32);
    process.env = previous;
  });

  it('migrates schema v2 with account-level pending index and without memo columns', () => {
    const database = setup();
    const orderColumns = (
      database.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(orderColumns).toContain('pay_deadline');
    expect(orderColumns).toContain('lock_expires_at');
    expect(orderColumns).toContain('closed_at');
    expect(orderColumns).not.toContain('match_mode');
    expect(orderColumns).not.toContain('memo_code');
    expect(orderColumns).not.toContain('qr_content');
    expect(orderColumns).not.toContain('expires_at');
    const indexNames = (
      database.prepare('PRAGMA index_list(orders)').all() as Array<{ name: string }>
    ).map((index) => index.name);
    expect(indexNames).toContain('idx_orders_account_pending');
    const accountColumns = (
      database.prepare('PRAGMA table_info(alipay_accounts)').all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(accountColumns).toContain('business_app_id');
    expect(accountColumns).not.toContain('match_mode');
    const runtimeColumns = (
      database.prepare('PRAGMA table_info(operation_runtime_state)').all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(runtimeColumns).toContain('last_covered_until');
  });

  it('migrates schema v4 with archived_at columns and indexes on archive tables', () => {
    const database = setup();
    const archiveTables = ['orders', 'receipts', 'events', 'webhook_deliveries'];
    for (const table of archiveTables) {
      const columns = (
        database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
      ).map((column) => column.name);
      expect(columns).toContain('archived_at');
    }
    const indexNames = (
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%_archived_at'")
        .all() as Array<{ name: string }>
    )
      .map((index) => index.name)
      .sort();
    expect(indexNames).toEqual([
      'idx_events_archived_at',
      'idx_orders_archived_at',
      'idx_receipts_archived_at',
      'idx_webhook_deliveries_archived_at'
    ]);
    const versions = (
      database.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{
        version: number;
      }>
    ).map((row) => row.version);
    expect(versions).toEqual([1, 2, 3, 4]);
    expect(() => migrateDatabase(database)).not.toThrow();
  });

  it('detects tampered ciphertext', () => {
    const secret = '0123456789abcdef0123456789abcdef';
    const encrypted = encryptSecret('private-key', secret);
    const parsed = JSON.parse(Buffer.from(encrypted, 'base64').toString('utf8'));
    parsed.ciphertext = Buffer.from('tampered').toString('base64');
    const tampered = Buffer.from(JSON.stringify(parsed), 'utf8').toString('base64');
    expect(() => decryptSecret(tampered, secret)).toThrow();
  });
});

describe('account secrets and QR upload storage', () => {
  it('stores private key encrypted and decryptable', () => {
    const database = setup();
    const config = loadConfig();
    const keys = generateRsaKeyPair();
    const account = createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: keys.privateKey,
        alipayPublicKey: keys.publicKey,
        enabled: true
      },
      config
    );
    expect(account.appPrivateKeyEnc).not.toContain('PRIVATE KEY');
    expect(decryptSecret(account.appPrivateKeyEnc, config.secretKey)).toBe(keys.privateKey);
    expect(getAccountById(database, account.id)!.appPrivateKeyEnc).toBe(account.appPrivateKeyEnc);
  });

  it('validates QR upload type/size and reads stored file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wopay-qr-'));
    const stored = saveAccountQrCodeImage({
      accountId: 'acct_1',
      mimeType: 'image/png',
      bytes: Buffer.from([1, 2, 3]),
      uploadRoot: root
    });
    expect(readAccountQrCodeImage(stored.relativePath, root)?.equals(Buffer.from([1, 2, 3]))).toBe(true);
    expect(() =>
      saveAccountQrCodeImage({
        accountId: 'acct_1',
        mimeType: 'text/plain',
        bytes: Buffer.from('x'),
        uploadRoot: root
      })
    ).toThrow('INVALID_QR_IMAGE_TYPE');
    expect(() =>
      saveAccountQrCodeImage({
        accountId: 'acct_1',
        mimeType: 'image/png',
        bytes: Buffer.alloc(2 * 1024 * 1024 + 1),
        uploadRoot: root
      })
    ).toThrow('INVALID_QR_IMAGE_SIZE');
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('updates account fields while preserving private key and clearing QR code when asked', () => {
    const database = setup();
    const config = loadConfig();
    const keys = generateRsaKeyPair();
    const app = createApp(database, { name: 'demo' });
    const account = createAccount(
      database,
      {
        name: 'old-name',
        billUserId: '2088123456789012',
        appId: 'app-old',
        appPrivateKey: keys.privateKey,
        alipayPublicKey: keys.publicKey,
        qrCodePath: 'old.png',
        qrCodeContent: 'old-content',
        businessAppId: app.id,
        enabled: true
      },
      config
    );
    const updated = updateAccount(
      database,
      account.id,
      {
        name: 'new-name',
        billUserId: '2088123456789012',
        openId: null,
        appId: 'app-new',
        alipayPublicKey: keys.publicKey,
        qrCodePath: null,
        qrCodeContent: null,
        businessAppId: app.id,
        enabled: false
      },
      config
    );
    expect(updated.name).toBe('new-name');
    expect(updated.appId).toBe('app-new');
    expect(updated.enabled).toBe(false);
    expect(updated.appPrivateKeyEnc).toBe(account.appPrivateKeyEnc);
    expect(decryptSecret(updated.appPrivateKeyEnc, config.secretKey)).toBe(keys.privateKey);
    expect(updated.qrCodePath).toBeNull();
    expect(updated.qrCodeContent).toBeNull();

    const newKeys = generateRsaKeyPair();
    const rotated = updateAccount(
      database,
      account.id,
      {
        name: 'new-name',
        billUserId: null,
        openId: 'openid-1',
        appId: 'app-new',
        appPrivateKey: newKeys.privateKey,
        alipayPublicKey: newKeys.publicKey,
        businessAppId: app.id,
        enabled: true
      },
      config
    );
    expect(decryptSecret(rotated.appPrivateKeyEnc, config.secretKey)).toBe(newKeys.privateKey);

    expect(() =>
      updateAccount(
        database,
        account.id,
        {
          name: 'x',
          billUserId: null,
          openId: null,
          appId: 'app-new',
          alipayPublicKey: newKeys.publicKey,
          enabled: true
        },
        config
      )
    ).toThrow('ACCOUNT_IDENTIFIER_REQUIRED');

    expect(() =>
      updateAccount(
        database,
        'acct_missing',
        {
          name: 'x',
          billUserId: '2088123456789012',
          appId: 'app-new',
          alipayPublicKey: newKeys.publicKey,
          enabled: true
        },
        config
      )
    ).toThrow('ACCOUNT_NOT_FOUND');
  });

  it('keeps existing QR code path when update input omits it', () => {
    const database = setup();
    const config = loadConfig();
    const keys = generateRsaKeyPair();
    const account = createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: keys.privateKey,
        alipayPublicKey: keys.publicKey,
        qrCodePath: 'keep.png',
        enabled: true
      },
      config
    );
    const updated = updateAccount(
      database,
      account.id,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        alipayPublicKey: keys.publicKey,
        enabled: true
      },
      config
    );
    expect(updated.qrCodePath).toBe('keep.png');
  });

  it('deletes stored QR code image safely and refuses path traversal', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wopay-qr-delete-'));
    const stored = saveAccountQrCodeImage({
      accountId: 'acct_del',
      mimeType: 'image/png',
      bytes: Buffer.from([9, 9, 9]),
      uploadRoot: root
    });
    const outside = path.join(path.dirname(root), 'wopay-outside-marker.txt');
    fs.writeFileSync(outside, 'keep');
    expect(deleteAccountQrCodeImage('../wopay-outside-marker.txt', root)).toBe(false);
    expect(fs.existsSync(outside)).toBe(true);
    expect(deleteAccountQrCodeImage(stored.relativePath, root)).toBe(true);
    expect(readAccountQrCodeImage(stored.relativePath, root)).toBeNull();
    expect(deleteAccountQrCodeImage(stored.relativePath, root)).toBe(false);
    fs.rmSync(outside, { force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('creates account with business app binding and validates activation prerequisites', () => {
    const database = setup();
    const config = loadConfig();
    const keys = generateRsaKeyPair();
    const app = createApp(database, { name: 'demo' });
    const uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wopay-account-create-'));
    try {
      expect(() =>
        applyAccountCreate(
          database,
          config,
          {
            name: 'a',
            appId: 'app',
            billUserId: '2088123456789012',
            openId: null,
            businessAppId: app.id,
            alipayPublicKey: keys.publicKey,
            appPrivateKey: keys.privateKey,
            enabled: true
          },
          { uploadRoot }
        )
      ).toThrow('ACCOUNT_QR_CODE_REQUIRED_WHEN_ENABLED');
      expect(() =>
        applyAccountCreate(
          database,
          config,
          {
            name: 'a',
            appId: 'app',
            billUserId: '2088123456789012',
            openId: null,
            businessAppId: null,
            alipayPublicKey: keys.publicKey,
            appPrivateKey: keys.privateKey,
            enabled: true,
            qrCodeImage: { mimeType: 'image/png', bytes: Buffer.from([1]) }
          },
          { uploadRoot }
        )
      ).toThrow('ACCOUNT_BUSINESS_APP_REQUIRED_WHEN_ENABLED');
      expect(() =>
        applyAccountCreate(
          database,
          config,
          {
            name: 'a',
            appId: 'app',
            billUserId: '2088123456789012',
            openId: null,
            businessAppId: 'app_missing',
            alipayPublicKey: keys.publicKey,
            appPrivateKey: keys.privateKey,
            enabled: false
          },
          { uploadRoot }
        )
      ).toThrow('BUSINESS_APP_NOT_FOUND');
      const created = applyAccountCreate(
        database,
        config,
        {
          name: 'a',
          appId: 'app',
          billUserId: '2088123456789012',
          openId: null,
          businessAppId: app.id,
          alipayPublicKey: keys.publicKey,
          appPrivateKey: keys.privateKey,
          enabled: true,
          qrCodeImage: { mimeType: 'image/png', bytes: Buffer.from([1, 2, 3]) }
        },
        { uploadRoot }
      );
      expect(created.businessAppId).toBe(app.id);
      expect(created.qrCodePath).toBeTruthy();
      expect(readAccountQrCodeImage(created.qrCodePath!, uploadRoot)?.equals(Buffer.from([1, 2, 3]))).toBe(
        true
      );
    } finally {
      fs.rmSync(uploadRoot, { recursive: true, force: true });
    }
  });

  it('edits account with QR replacement/removal and blocks changes while pending orders exist', () => {
    const database = setup();
    const config = loadConfig();
    const uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wopay-account-edit-'));
    const editOptions = { uploadRoot };
    try {
      const keys = generateRsaKeyPair();
      const app = createApp(database, { name: 'demo' });
      const otherApp = createApp(database, { name: 'other' });
      const account = applyAccountCreate(
        database,
        config,
        {
          name: 'a',
          appId: 'app',
          billUserId: '2088123456789012',
          openId: null,
          businessAppId: app.id,
          alipayPublicKey: keys.publicKey,
          appPrivateKey: keys.privateKey,
          enabled: true,
          qrCodeImage: { mimeType: 'image/png', bytes: Buffer.from([1, 2, 3]) }
        },
        editOptions
      );
      const firstPath = account.qrCodePath!;
      const baseInput = {
        id: account.id,
        name: 'a2',
        appId: 'app2',
        billUserId: '2088123456789012',
        openId: null,
        businessAppId: app.id,
        enabled: true,
        alipayPublicKey: keys.publicKey
      };
      const replaced = applyAccountEdit(
        database,
        config,
        {
          ...baseInput,
          qrCodeImage: { mimeType: 'image/png', bytes: Buffer.from([4, 5, 6]) },
          removeExistingQrCode: false
        },
        editOptions
      );
      expect(replaced.qrCodePath).not.toBe(firstPath);
      expect(readAccountQrCodeImage(firstPath, uploadRoot)).toBeNull();
      expect(readAccountQrCodeImage(replaced.qrCodePath!, uploadRoot)?.equals(Buffer.from([4, 5, 6]))).toBe(
        true
      );

      expect(() =>
        applyAccountEdit(
          database,
          config,
          { ...baseInput, removeExistingQrCode: true },
          editOptions
        )
      ).toThrow('ACCOUNT_QR_CODE_REQUIRED_WHEN_ENABLED');

      const removed = applyAccountEdit(
        database,
        config,
        { ...baseInput, enabled: false, removeExistingQrCode: true },
        editOptions
      );
      expect(removed.qrCodePath).toBeNull();
      expect(readAccountQrCodeImage(replaced.qrCodePath!, uploadRoot)).toBeNull();

      const reactivated = applyAccountEdit(
        database,
        config,
        {
          ...baseInput,
          qrCodeImage: { mimeType: 'image/png', bytes: Buffer.from([7, 8, 9]) },
          removeExistingQrCode: false
        },
        editOptions
      );
      expect(reactivated.qrCodePath).toBeTruthy();

      createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
      expect(() =>
        applyAccountEdit(
          database,
          config,
          { ...baseInput, enabled: false, removeExistingQrCode: false },
          editOptions
        )
      ).toThrow('ACCOUNT_HAS_PENDING_ORDERS');
      expect(() =>
        applyAccountEdit(
          database,
          config,
          { ...baseInput, businessAppId: otherApp.id, removeExistingQrCode: false },
          editOptions
        )
      ).toThrow('ACCOUNT_HAS_PENDING_ORDERS');
      expect(() =>
        applyAccountEdit(
          database,
          config,
          { ...baseInput, removeExistingQrCode: true },
          editOptions
        )
      ).toThrow('ACCOUNT_HAS_PENDING_ORDERS');

      expect(() =>
        applyAccountEdit(
          database,
          config,
          { ...baseInput, name: '   ', removeExistingQrCode: false },
          editOptions
        )
      ).toThrow('ACCOUNT_REQUIRED_FIELDS_MISSING');
      expect(() =>
        applyAccountEdit(
          database,
          config,
          { ...baseInput, id: 'acct_missing', removeExistingQrCode: false },
          editOptions
        )
      ).toThrow('ACCOUNT_NOT_FOUND');
    } finally {
      fs.rmSync(uploadRoot, { recursive: true, force: true });
    }
  });

  it('updates app fields and clears callback url when passed an empty string', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/hook' });
    const renamed = updateApp(database, app.id, { name: 'renamed' });
    expect(renamed.name).toBe('renamed');
    expect(renamed.callbackUrl).toBe('https://example.com/hook');
    expect(renamed.enabled).toBe(true);

    const cleared = updateApp(database, app.id, { callbackUrl: '' });
    expect(cleared.callbackUrl).toBeNull();
    expect(cleared.name).toBe('renamed');

    const disabled = updateApp(database, app.id, { enabled: false });
    expect(disabled.enabled).toBe(false);
    expect(getAppById(database, app.id)!.enabled).toBe(false);

    expect(() => updateApp(database, 'app_missing', { name: 'x' })).toThrow('APP_NOT_FOUND');
  });

  it('returns alipay error details from test query', async () => {
    const database = setup();
    const config = { ...loadConfig(), alipayGateway: 'https://mock.local/gateway.do' };
    const appKeys = generateRsaKeyPair();
    const alipayKeys = generateRsaKeyPair();
    const account = createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: appKeys.privateKey,
        alipayPublicKey: alipayKeys.publicKey,
        enabled: true
      },
      config
    );
    const errorResponse = signAlipayResponse(alipayKeys.privateKey, {
      code: '40003',
      msg: 'Insufficient Conditions',
      sub_code: 'isv.not-online-app',
      sub_msg: '应用未上线'
    });
    const mockFetch = (async () => new Response(errorResponse, { status: 200 })) as unknown as typeof fetch;
    const result = await runAlipayTestQuery({ account, config, fetchImpl: mockFetch });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('isv.not-online-app');
  });
});

describe('orders, matching and settings edge cases', () => {
  it('rotates app secret and writes window settings', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/hook' });
    const rotated = rotateAppSecret(database, app.id);
    expect(rotated.appSecret).not.toBe(app.appSecret);
    expect(getAppById(database, app.id)!.appSecret).toBe(rotated.appSecret);

    updateSettings(database, {
      pollIntervalSeconds: 5,
      payWindowSeconds: 60,
      settlementGraceSeconds: 30,
      lateReceiptGraceSeconds: 90
    });
    const settings = getSettings(database);
    expect(settings.pollIntervalSeconds).toBe(5);
    expect(settings.payWindowSeconds).toBe(60);
    expect(settings.settlementGraceSeconds).toBe(30);
    expect(settings.lateReceiptGraceSeconds).toBe(90);
  });

  it('expires order only after poll coverage and emits order.expired', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/hook' });
    const account = createBoundAccountForTests(database, app.id);
    const created = createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const beforeCoverage = new Date(
      new Date(created.order.lockExpiresAt).getTime() - 1000
    ).toISOString();
    expect(expireOrdersCoveredByPoll(database, account.id, beforeCoverage)).toBe(0);
    expect(getOrderByOutTradeNo(database, app.id, 'EXT1')!.status).toBe('pending');
    const afterCoverage = new Date(
      new Date(created.order.lockExpiresAt).getTime() + 1000
    ).toISOString();
    expect(expireOrdersCoveredByPoll(database, account.id, afterCoverage)).toBe(1);
    const expired = getOrderByOutTradeNo(database, app.id, 'EXT1')!;
    expect(expired.status).toBe('expired');
    expect(expired.closedAt).toBeTruthy();
    expect(listEvents(database).some((event) => event.type === 'order.expired')).toBe(true);
    expect(listDeliveries(database)).toHaveLength(1);
  });

  it('matches serial receipt by amount and marks unmatched receipts orphan', () => {
    const database = setup();
    const app = createApp(database, { name: 'demo' });
    const account = createBoundAccountForTests(database, app.id);
    const order = createOrder(database, { appId: app.id, outTradeNo: 'S1', amount: '10.00' });
    const receipt = insertReceiptIfNew(database, account.id, {
      accountLogId: 'serial-log-1',
      direction: '收入',
      amountCents: 1000,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    expect(matchReceiptToOrder(database, receipt.receipt!).matched).toBe(true);
    expect(getOrderByOutTradeNo(database, app.id, 'S1')!.status).toBe('paid');

    const otherOrder = createOrder(database, { appId: app.id, outTradeNo: 'S2', amount: '20.00' });
    expect(otherOrder.created).toBe(true);
    const mismatched = insertReceiptIfNew(database, account.id, {
      accountLogId: 'serial-log-2',
      direction: '收入',
      amountCents: 1999,
      transDt: formatShanghaiDateTime(new Date()),
      raw: {}
    });
    const result = matchReceiptToOrder(database, mismatched.receipt!);
    expect(result.matched).toBe(false);
    expect(result.state).toBe('orphan');
    expect(getOrderByOutTradeNo(database, app.id, 'S2')!.status).toBe('pending');
    void order;
  });
});

describe('notifier exhaust and manual redeliver', () => {
  it('abandons after max attempts and manual redeliver resets status', async () => {
    const database = setup();
    const app = createApp(database, { name: 'demo', callbackUrl: 'https://example.com/hook' });
    const now = new Date().toISOString();
    const order: OrderRecord = {
      id: 'ord_1',
      orderNo: 'WP1',
      appId: app.id,
      outTradeNo: 'EXT1',
      amountCents: 1000,
      status: 'paid',
      alipayAccountId: 'acct_1',
      qrCodeUrl: '/qr',
      payDeadline: now,
      lockExpiresAt: now,
      closedAt: null,
      paidAt: now,
      matchedReceiptId: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null
    };
    createOrderPaidEvent(database, order, order.paidAt!);
    const failingFetch = (async () => new Response('fail', { status: 500 })) as unknown as typeof fetch;
    let clock = new Date(Date.now());
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await deliverPendingWebhooks({ database, fetchImpl: failingFetch, now: clock });
      clock = new Date(clock.getTime() + 3 * 3600 * 1000);
    }
    const delivery = listDeliveries(database)[0];
    expect(delivery.attempts).toBe(8);
    expect(delivery.status).toBe('abandoned');
    expect(redeliverWebhookManually(database, delivery.id)).toBe(true);
    const refreshed = listDeliveries(database)[0];
    expect(refreshed.status).toBe('pending');
  });
});

describe('poll backoff policy', () => {
  it('computes rate-limit and exponential delays', () => {
    expect(computePollRetryDelaySeconds(1, 'USER_RATE_LIMIT')).toBe(60);
    expect(computePollRetryDelaySeconds(1, null)).toBe(1);
    expect(computePollRetryDelaySeconds(3, null)).toBe(4);
    expect(computePollRetryDelaySeconds(10, null)).toBe(60);
  });

  it('skips account during backoff window after rate limit error', async () => {
    resetAccountPollBackoffStates();
    const database = setup();
    const config = { ...loadConfig(), alipayGateway: 'https://mock.local/gateway.do' };
    const appKeys = generateRsaKeyPair();
    const alipayKeys = generateRsaKeyPair();
    const app = createApp(database, { name: 'demo' });
    createAccount(
      database,
      {
        name: 'a',
        billUserId: '2088123456789012',
        appId: 'app',
        appPrivateKey: appKeys.privateKey,
        alipayPublicKey: alipayKeys.publicKey,
        qrCodePath: 'qr.png',
        businessAppId: app.id,
        enabled: true
      },
      config
    );
    createOrder(database, { appId: app.id, outTradeNo: 'EXT1', amount: '10.00' });
    const rateLimited = signAlipayResponse(alipayKeys.privateKey, {
      code: '40004',
      msg: 'Business Failed',
      sub_code: 'USER_RATE_LIMIT',
      sub_msg: '调用频率超限'
    });
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new Response(rateLimited, { status: 200 });
    }) as unknown as typeof fetch;
    const t0 = 1_700_000_000_000;
    const first = await pollAllEnabledAccounts({ database, config, fetchImpl: mockFetch, nowMs: t0 });
    expect(first).toHaveLength(1);
    expect(first[0].errorCode).toBe('USER_RATE_LIMIT');
    const skipped = await pollAllEnabledAccounts({
      database,
      config,
      fetchImpl: mockFetch,
      nowMs: t0 + 30_000
    });
    expect(skipped).toHaveLength(0);
    expect(fetchCalls).toBe(1);
  });
});

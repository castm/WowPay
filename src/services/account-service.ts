import type { DatabaseSync } from 'node:sqlite';
import { createLogger } from '@/src/lib/logger';
import { decryptSecret, encryptSecret } from '@/src/lib/crypto';
import { ENABLED_STATE_SEARCH_LABELS } from '@/src/lib/admin-display-formatters';
import { createId } from '@/src/lib/ids';
import {
  enumSearchExpression,
  queryPaginated,
  type ListFilterDefinition,
  type ListPage,
  type ListQuery
} from '@/src/lib/list-query';
import { nowIso } from '@/src/lib/time';
import type { AlipayAccountRecord } from '@/src/lib/types';
import type { AppConfig } from '@/src/lib/config';

interface AccountRow {
  id: string;
  name: string;
  bill_user_id: string | null;
  open_id: string | null;
  app_id: string;
  app_private_key_enc: string;
  alipay_public_key: string;
  qr_code_path: string | null;
  qr_code_content: string | null;
  business_app_id: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
}

function mapRow(row: AccountRow): AlipayAccountRecord {
  return {
    id: row.id,
    name: row.name,
    billUserId: row.bill_user_id,
    openId: row.open_id,
    appId: row.app_id,
    appPrivateKeyEnc: row.app_private_key_enc,
    alipayPublicKey: row.alipay_public_key,
    qrCodePath: row.qr_code_path,
    qrCodeContent: row.qr_code_content,
    businessAppId: row.business_app_id,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export interface AccountUpsertInput {
  id?: string;
  name: string;
  billUserId?: string | null;
  openId?: string | null;
  appId: string;
  appPrivateKey?: string;
  alipayPublicKey: string;
  qrCodePath?: string | null;
  qrCodeContent?: string | null;
  businessAppId?: string | null;
  enabled: boolean;
}

export function listAccounts(database: DatabaseSync): AlipayAccountRecord[] {
  const rows = database
    .prepare('SELECT * FROM alipay_accounts ORDER BY created_at DESC')
    .all() as unknown as AccountRow[];
  return rows.map(mapRow);
}

export function countAccounts(database: DatabaseSync): number {
  const row = database.prepare('SELECT COUNT(*) AS total FROM alipay_accounts').get() as
    | { total: number }
    | undefined;
  return Number(row?.total ?? 0);
}

export function listAccountsByBusinessAppIds(
  database: DatabaseSync,
  businessAppIds: string[]
): AlipayAccountRecord[] {
  if (businessAppIds.length === 0) return [];
  const placeholders = businessAppIds.map(() => '?').join(', ');
  const rows = database
    .prepare(
      `SELECT * FROM alipay_accounts WHERE business_app_id IN (${placeholders}) ORDER BY created_at ASC`
    )
    .all(...businessAppIds) as unknown as AccountRow[];
  return rows.map(mapRow);
}

export const ACCOUNT_LIST_FILTERS: ListFilterDefinition[] = [
  {
    key: 'enabled',
    label: '启用状态',
    options: [
      { value: '1', label: '已启用' },
      { value: '0', label: '已停用' }
    ],
    columnSql: 'CAST(ac.enabled AS TEXT) = ?'
  }
];

export function searchAccounts(
  database: DatabaseSync,
  query: ListQuery,
  filters: ListFilterDefinition[] = ACCOUNT_LIST_FILTERS
): ListPage<AlipayAccountRecord> {
  return queryPaginated<AccountRow, AlipayAccountRecord>(
    database,
    {
      selectSql: 'SELECT ac.*',
      fromSql: 'FROM alipay_accounts ac',
      orderBySql: 'ac.created_at DESC, ac.id DESC',
      searchColumns: [
        'ac.name',
        'ac.app_id',
        'ac.bill_user_id',
        'ac.open_id',
        enumSearchExpression('CAST(ac.enabled AS TEXT)', ENABLED_STATE_SEARCH_LABELS),
        '(SELECT a.name FROM apps a WHERE a.id = ac.business_app_id)',
        '(SELECT a.app_id FROM apps a WHERE a.id = ac.business_app_id)'
      ],
      filters
    },
    query,
    mapRow
  );
}

export function getAccountById(database: DatabaseSync, id: string): AlipayAccountRecord | null {
  const row = database.prepare('SELECT * FROM alipay_accounts WHERE id = ?').get(id) as
    | AccountRow
    | undefined;
  return row ? mapRow(row) : null;
}

export function getEnabledAccounts(database: DatabaseSync): AlipayAccountRecord[] {
  const rows = database
    .prepare('SELECT * FROM alipay_accounts WHERE enabled = 1 ORDER BY created_at ASC')
    .all() as unknown as AccountRow[];
  return rows.map(mapRow);
}

export function listEnabledAccountsByBusinessAppId(
  database: DatabaseSync,
  businessAppId: string
): AlipayAccountRecord[] {
  const rows = database
    .prepare(
      'SELECT * FROM alipay_accounts WHERE business_app_id = ? AND enabled = 1 ORDER BY created_at ASC'
    )
    .all(businessAppId) as unknown as AccountRow[];
  return rows.map(mapRow);
}

export function listAccountsByBusinessAppId(
  database: DatabaseSync,
  businessAppId: string
): AlipayAccountRecord[] {
  const rows = database
    .prepare('SELECT * FROM alipay_accounts WHERE business_app_id = ? ORDER BY created_at ASC')
    .all(businessAppId) as unknown as AccountRow[];
  return rows.map(mapRow);
}

export function createAccount(
  database: DatabaseSync,
  input: AccountUpsertInput,
  config: AppConfig
): AlipayAccountRecord {
  if (!input.billUserId && !input.openId) {
    throw new Error('ACCOUNT_IDENTIFIER_REQUIRED');
  }
  if (!input.appPrivateKey) {
    throw new Error('APP_PRIVATE_KEY_REQUIRED');
  }
  const now = nowIso();
  const id = input.id ?? createId('acct');
  const encrypted = encryptSecret(input.appPrivateKey, config.secretKey);
  database
    .prepare(
      `INSERT INTO alipay_accounts
       (id, name, bill_user_id, open_id, app_id, app_private_key_enc, alipay_public_key, qr_code_path, qr_code_content, business_app_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.name,
      input.billUserId || null,
      input.openId || null,
      input.appId,
      encrypted,
      input.alipayPublicKey,
      input.qrCodePath ?? null,
      input.qrCodeContent ?? null,
      input.businessAppId || null,
      input.enabled ? 1 : 0,
      now,
      now
    );
  createLogger('AccountService').info('Alipay account created', {
    accountId: id,
    name: input.name,
    appId: input.appId,
    businessAppId: input.businessAppId || null,
    enabled: input.enabled
  });
  return getAccountById(database, id)!;
}

export function updateAccount(
  database: DatabaseSync,
  id: string,
  input: AccountUpsertInput,
  config: AppConfig
): AlipayAccountRecord {
  const existing = getAccountById(database, id);
  if (!existing) throw new Error('ACCOUNT_NOT_FOUND');
  if (!input.billUserId && !input.openId) {
    throw new Error('ACCOUNT_IDENTIFIER_REQUIRED');
  }
  const now = nowIso();
  const encrypted = input.appPrivateKey
    ? encryptSecret(input.appPrivateKey, config.secretKey)
    : existing.appPrivateKeyEnc;
  database
    .prepare(
      `UPDATE alipay_accounts SET
         name = ?, bill_user_id = ?, open_id = ?, app_id = ?, app_private_key_enc = ?,
         alipay_public_key = ?, qr_code_path = ?, qr_code_content = ?, business_app_id = ?, enabled = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      input.name,
      input.billUserId || null,
      input.openId || null,
      input.appId,
      encrypted,
      input.alipayPublicKey,
      'qrCodePath' in input ? input.qrCodePath ?? null : existing.qrCodePath,
      'qrCodeContent' in input ? input.qrCodeContent ?? null : existing.qrCodeContent,
      'businessAppId' in input ? input.businessAppId || null : existing.businessAppId,
      input.enabled ? 1 : 0,
      now,
      id
    );
  createLogger('AccountService').info('Alipay account updated', {
    accountId: id,
    name: input.name,
    appId: input.appId,
    businessAppId: 'businessAppId' in input ? input.businessAppId || null : existing.businessAppId,
    enabled: input.enabled,
    privateKeyChanged: Boolean(input.appPrivateKey),
    qrCodeChanged: 'qrCodePath' in input
  });
  return getAccountById(database, id)!;
}

export function deleteAccount(database: DatabaseSync, id: string): void {
  const existing = getAccountById(database, id);
  database.prepare('DELETE FROM alipay_accounts WHERE id = ?').run(id);
  createLogger('AccountService').info('Alipay account deleted', {
    accountId: id,
    name: existing?.name
  });
}

export function updateAccountQrCodePath(
  database: DatabaseSync,
  id: string,
  qrCodePath: string
): void {
  database
    .prepare('UPDATE alipay_accounts SET qr_code_path = ?, updated_at = ? WHERE id = ?')
    .run(qrCodePath, nowIso(), id);
}

export function getDecryptedPrivateKey(account: AlipayAccountRecord, config: AppConfig): string {
  return decryptSecret(account.appPrivateKeyEnc, config.secretKey);
}

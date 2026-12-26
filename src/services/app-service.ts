import type { DatabaseSync } from 'node:sqlite';
import { createLogger } from '@/src/lib/logger';
import { ENABLED_STATE_SEARCH_LABELS } from '@/src/lib/admin-display-formatters';
import { createRandomHex } from '@/src/lib/ids';
import { createId } from '@/src/lib/ids';
import {
  enumSearchExpression,
  queryPaginated,
  type ListFilterDefinition,
  type ListPage,
  type ListQuery
} from '@/src/lib/list-query';
import { nowIso } from '@/src/lib/time';
import type { BusinessAppRecord } from '@/src/lib/types';

interface AppRow {
  id: string;
  app_id: string;
  app_secret: string;
  name: string;
  callback_url: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
}

function mapAppRow(row: AppRow): BusinessAppRecord {
  return {
    id: row.id,
    appId: row.app_id,
    appSecret: row.app_secret,
    name: row.name,
    callbackUrl: row.callback_url,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function listApps(database: DatabaseSync): BusinessAppRecord[] {
  const rows = database.prepare('SELECT * FROM apps ORDER BY created_at DESC').all() as unknown as AppRow[];
  return rows.map(mapAppRow);
}

export const APP_LIST_FILTERS: ListFilterDefinition[] = [
  {
    key: 'enabled',
    label: '启用状态',
    options: [
      { value: '1', label: '已启用' },
      { value: '0', label: '已停用' }
    ],
    columnSql: 'CAST(a.enabled AS TEXT) = ?'
  }
];

export function searchApps(
  database: DatabaseSync,
  query: ListQuery,
  filters: ListFilterDefinition[] = APP_LIST_FILTERS
): ListPage<BusinessAppRecord> {
  return queryPaginated<AppRow, BusinessAppRecord>(
    database,
    {
      selectSql: 'SELECT a.*',
      fromSql: 'FROM apps a',
      orderBySql: 'a.created_at DESC, a.id DESC',
      searchColumns: [
        'a.name',
        'a.app_id',
        'a.callback_url',
        enumSearchExpression('CAST(a.enabled AS TEXT)', ENABLED_STATE_SEARCH_LABELS)
      ],
      filters
    },
    query,
    mapAppRow
  );
}

export function getAppById(database: DatabaseSync, id: string): BusinessAppRecord | null {
  const row = database.prepare('SELECT * FROM apps WHERE id = ?').get(id) as AppRow | undefined;
  return row ? mapAppRow(row) : null;
}

export function getAppByAppId(database: DatabaseSync, appId: string): BusinessAppRecord | null {
  const row = database.prepare('SELECT * FROM apps WHERE app_id = ?').get(appId) as AppRow | undefined;
  return row ? mapAppRow(row) : null;
}

export function createApp(
  database: DatabaseSync,
  input: { name: string; callbackUrl?: string | null; enabled?: boolean }
): BusinessAppRecord {
  const now = nowIso();
  const id = createId('app');
  const appId = `app_${createRandomHex(8)}`;
  const appSecret = createRandomHex(32);
  database
    .prepare(
      `INSERT INTO apps (id, app_id, app_secret, name, callback_url, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      appId,
      appSecret,
      input.name,
      input.callbackUrl || null,
      input.enabled === false ? 0 : 1,
      now,
      now
    );
  createLogger('AppService').info('Business app created', {
    appRecordId: id,
    appId,
    name: input.name,
    hasCallbackUrl: Boolean(input.callbackUrl),
    enabled: input.enabled !== false
  });
  return getAppById(database, id)!;
}

export function updateApp(
  database: DatabaseSync,
  id: string,
  patch: { name?: string; callbackUrl?: string | null; enabled?: boolean }
): BusinessAppRecord {
  const existing = getAppById(database, id);
  if (!existing) throw new Error('APP_NOT_FOUND');
  database
    .prepare('UPDATE apps SET name = ?, callback_url = ?, enabled = ?, updated_at = ? WHERE id = ?')
    .run(
      patch.name ?? existing.name,
      patch.callbackUrl === undefined ? existing.callbackUrl : patch.callbackUrl || null,
      patch.enabled === undefined ? (existing.enabled ? 1 : 0) : patch.enabled ? 1 : 0,
      nowIso(),
      id
    );
  createLogger('AppService').info('Business app updated', {
    appRecordId: id,
    appId: existing.appId,
    enabled: patch.enabled === undefined ? existing.enabled : patch.enabled,
    hasCallbackUrl: (patch.callbackUrl === undefined ? existing.callbackUrl : patch.callbackUrl) !== null
  });
  return getAppById(database, id)!;
}

export function rotateAppSecret(database: DatabaseSync, id: string): BusinessAppRecord {
  const existing = getAppById(database, id);
  if (!existing) throw new Error('APP_NOT_FOUND');
  database
    .prepare('UPDATE apps SET app_secret = ?, updated_at = ? WHERE id = ?')
    .run(createRandomHex(32), nowIso(), id);
  createLogger('AppService').info('Business app secret rotated', {
    appRecordId: id,
    appId: existing.appId
  });
  return getAppById(database, id)!;
}

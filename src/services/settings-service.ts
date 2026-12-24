import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '@/src/lib/time';

export const WEBHOOK_RETRY_DELAYS_SECONDS = [5, 30, 120, 600, 1800, 7200];

export interface WoPaySettings {
  pollIntervalSeconds: number;
  payWindowSeconds: number;
  settlementGraceSeconds: number;
  lateReceiptGraceSeconds: number;
}

const DEFAULT_SETTINGS: WoPaySettings = {
  pollIntervalSeconds: 3,
  payWindowSeconds: 90,
  settlementGraceSeconds: 20,
  lateReceiptGraceSeconds: 120
};

function parseIntegerSetting(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function getSettings(database: DatabaseSync): WoPaySettings {
  const rows = database.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((row) => [row.key, row.value]));
  return {
    pollIntervalSeconds: parseIntegerSetting(
      map.get('poll_interval_seconds'),
      DEFAULT_SETTINGS.pollIntervalSeconds,
      1,
      3600
    ),
    payWindowSeconds: parseIntegerSetting(
      map.get('pay_window_seconds'),
      DEFAULT_SETTINGS.payWindowSeconds,
      30,
      300
    ),
    settlementGraceSeconds: parseIntegerSetting(
      map.get('settlement_grace_seconds'),
      DEFAULT_SETTINGS.settlementGraceSeconds,
      0,
      120
    ),
    lateReceiptGraceSeconds: parseIntegerSetting(
      map.get('late_receipt_grace_seconds'),
      DEFAULT_SETTINGS.lateReceiptGraceSeconds,
      0,
      600
    )
  };
}

export function updateSettings(
  database: DatabaseSync,
  patch: Partial<WoPaySettings>
): WoPaySettings {
  const now = nowIso();
  const entries: Array<[string, string]> = [];
  if (patch.pollIntervalSeconds !== undefined) {
    entries.push(['poll_interval_seconds', String(patch.pollIntervalSeconds)]);
  }
  if (patch.payWindowSeconds !== undefined) {
    entries.push(['pay_window_seconds', String(patch.payWindowSeconds)]);
  }
  if (patch.settlementGraceSeconds !== undefined) {
    entries.push(['settlement_grace_seconds', String(patch.settlementGraceSeconds)]);
  }
  if (patch.lateReceiptGraceSeconds !== undefined) {
    entries.push(['late_receipt_grace_seconds', String(patch.lateReceiptGraceSeconds)]);
  }
  const statement = database.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  for (const [key, value] of entries) {
    statement.run(key, value, now);
  }
  return getSettings(database);
}

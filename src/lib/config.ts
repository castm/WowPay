import { WOPAY_BASE_PATH } from '@/src/lib/base-path';

export interface AppConfig {
  databasePath: string;
  secretKey: string;
  adminUsername: string;
  adminPasswordHash: string;
  pollIntervalSeconds: number;
  baseUrl: string;
  alipayGateway: string;
}

const DEFAULT_SECRET_KEY = 'development-only-secret-key-change-me';

function parsePositiveInteger(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeSecretKey(raw: string | undefined): string {
  const value = raw?.trim() || DEFAULT_SECRET_KEY;
  return value.padEnd(32, '0').slice(0, 32);
}

function normalizeBaseUrl(raw: string | undefined): string {
  let value = (raw || 'http://localhost:3100').replace(/\/+$/, '');
  const basePath = WOPAY_BASE_PATH.replace(/\/+$/, '');
  if (basePath && basePath !== '/' && value.endsWith(basePath)) {
    value = value.slice(0, -basePath.length).replace(/\/+$/, '');
  }
  return value;
}

export function loadConfig(): AppConfig {
  return {
    databasePath: process.env.DATABASE_PATH || 'data/wopay.db',
    secretKey: normalizeSecretKey(process.env.WOPAY_SECRET_KEY),
    adminUsername: process.env.ADMIN_USERNAME || 'admin',
    adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
    pollIntervalSeconds: parsePositiveInteger(process.env.POLL_INTERVAL_SECONDS, 3),
    baseUrl: normalizeBaseUrl(process.env.WOPAY_BASE_URL),
    alipayGateway: process.env.ALIPAY_GATEWAY || 'https://openapi.alipay.com/gateway.do'
  };
}

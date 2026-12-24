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

export function loadConfig(): AppConfig {
  return {
    databasePath: process.env.DATABASE_PATH || 'data/wopay.db',
    secretKey: normalizeSecretKey(process.env.WOPAY_SECRET_KEY),
    adminUsername: process.env.ADMIN_USERNAME || 'admin',
    adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
    pollIntervalSeconds: parsePositiveInteger(process.env.POLL_INTERVAL_SECONDS, 3),
    baseUrl: (process.env.WOPAY_BASE_URL || 'http://localhost:3100').replace(/\/$/, ''),
    alipayGateway: process.env.ALIPAY_GATEWAY || 'https://openapi.alipay.com/gateway.do'
  };
}

import type { DatabaseSync } from 'node:sqlite';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createLogger } from '@/src/lib/logger';
import { createRandomHex } from '@/src/lib/ids';
import { addSeconds, nowIso } from '@/src/lib/time';
import type { AppConfig } from '@/src/lib/config';

function verifyPassword(inputPassword: string, configuredHash: string): boolean {
  if (!configuredHash) return false;
  const inputHash = createHash('sha256').update(inputPassword, 'utf8').digest('hex');
  const expectedBuffer = Buffer.from(configuredHash, 'utf8');
  const inputBuffer = Buffer.from(inputHash, 'utf8');
  if (expectedBuffer.length !== inputBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, inputBuffer);
}

export function hashAdminPassword(password: string): string {
  return createHash('sha256').update(password, 'utf8').digest('hex');
}

export function loginAdmin(
  database: DatabaseSync,
  config: AppConfig,
  username: string,
  password: string
): string | null {
  if (username !== config.adminUsername || !verifyPassword(password, config.adminPasswordHash)) {
    createLogger('AdminAuth').warn('Admin login failed', { username });
    return null;
  }
  const token = createRandomHex(32);
  const now = nowIso();
  database
    .prepare('INSERT INTO admin_sessions (token, expires_at, created_at) VALUES (?, ?, ?)')
    .run(token, addSeconds(now, 86400), now);
  createLogger('AdminAuth').info('Admin logged in', { username });
  return token;
}

export function verifyAdminSession(database: DatabaseSync, token: string | null): boolean {
  if (!token) return false;
  const row = database
    .prepare('SELECT token, expires_at FROM admin_sessions WHERE token = ?')
    .get(token) as { token: string; expires_at: string } | undefined;
  if (!row) return false;
  if (row.expires_at < nowIso()) {
    database.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
    return false;
  }
  return true;
}

export function logoutAdmin(database: DatabaseSync, token: string | null): void {
  if (!token) return;
  database.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
  createLogger('AdminAuth').info('Admin logged out');
}

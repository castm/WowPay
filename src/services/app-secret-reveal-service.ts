import type { DatabaseSync } from 'node:sqlite';
import type { BusinessAppRecord } from '@/src/lib/types';
import { verifyAdminSession } from '@/src/services/admin-auth-service';
import { getAppById } from '@/src/services/app-service';

export type RevealAppSecretResult =
  | { ok: true; app: BusinessAppRecord; appSecret: string }
  | { ok: false; code: 'ADMIN_UNAUTHORIZED' | 'APP_NOT_FOUND' };

export function revealAppSecretForAdmin(
  database: DatabaseSync,
  adminSessionToken: string | null,
  appRecordId: string
): RevealAppSecretResult {
  if (!verifyAdminSession(database, adminSessionToken)) {
    return { ok: false, code: 'ADMIN_UNAUTHORIZED' };
  }
  const app = getAppById(database, appRecordId);
  if (!app) return { ok: false, code: 'APP_NOT_FOUND' };
  return { ok: true, app, appSecret: app.appSecret };
}

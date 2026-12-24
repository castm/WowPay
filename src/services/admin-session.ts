import { cookies } from 'next/headers';
import { getDatabase } from '@/src/lib/db';
import { verifyAdminSession } from '@/src/services/admin-auth-service';

export const ADMIN_SESSION_COOKIE = 'wopay_admin_session';

export async function requireAdminSession(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(ADMIN_SESSION_COOKIE)?.value ?? null;
  const database = getDatabase();
  return verifyAdminSession(database, token);
}

export async function getAdminSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(ADMIN_SESSION_COOKIE)?.value ?? null;
}

'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { WOPAY_COOKIE_PATH } from '@/src/lib/base-path';
import { getDatabase } from '@/src/lib/db';
import { logoutAdmin } from '@/src/services/admin-auth-service';
import { ADMIN_SESSION_COOKIE, getAdminSessionToken } from '@/src/services/admin-session';

export async function signOutAdminAction(): Promise<void> {
  const database = getDatabase();
  const token = await getAdminSessionToken();
  logoutAdmin(database, token);
  const store = await cookies();
  store.set(ADMIN_SESSION_COOKIE, '', { maxAge: 0, path: WOPAY_COOKIE_PATH });
  redirect('/login');
}

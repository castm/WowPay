'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { logoutAdmin } from '@/src/services/admin-auth-service';
import { ADMIN_SESSION_COOKIE, getAdminSessionToken } from '@/src/services/admin-session';

export async function signOutAdminAction(): Promise<void> {
  const database = getDatabase();
  const token = await getAdminSessionToken();
  logoutAdmin(database, token);
  const store = await cookies();
  store.delete(ADMIN_SESSION_COOKIE);
  redirect('/login');
}

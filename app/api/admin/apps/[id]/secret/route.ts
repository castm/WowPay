import { NextResponse } from 'next/server';
import { getDatabase } from '@/src/lib/db';
import { ADMIN_SESSION_COOKIE } from '@/src/services/admin-session';
import { revealAppSecretForAdmin } from '@/src/services/app-secret-reveal-service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const database = getDatabase();
  const adminSessionToken = readAdminSessionCookie(request);
  const result = revealAppSecretForAdmin(database, adminSessionToken, id);
  if (!result.ok) {
    const status = result.code === 'ADMIN_UNAUTHORIZED' ? 401 : 404;
    const message = result.code === 'ADMIN_UNAUTHORIZED' ? '管理员登录已失效' : '应用不存在';
    return NextResponse.json({ code: result.code, message }, { status });
  }
  return NextResponse.json(
    { appId: result.app.appId, appSecret: result.appSecret },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

function readAdminSessionCookie(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const separatorIndex = part.indexOf('=');
    if (separatorIndex < 0) continue;
    const name = part.slice(0, separatorIndex).trim();
    if (name !== ADMIN_SESSION_COOKIE) continue;
    const rawValue = part.slice(separatorIndex + 1).trim();
    return decodeURIComponent(rawValue) || null;
  }
  return null;
}

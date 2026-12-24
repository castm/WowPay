import { NextResponse } from 'next/server';
import { getDatabase } from '@/src/lib/db';
import { getAccountById } from '@/src/services/account-service';
import { readAccountQrCodeImage } from '@/src/services/account-qr-storage-service';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  context: { params: Promise<{ accountId: string }> }
) {
  const { accountId } = await context.params;
  const database = getDatabase();
  const account = getAccountById(database, accountId);
  if (!account?.qrCodePath) {
    return NextResponse.json({ code: 'QR_NOT_FOUND', message: '收款码不存在' }, { status: 404 });
  }
  const bytes = readAccountQrCodeImage(account.qrCodePath);
  if (!bytes) {
    return NextResponse.json({ code: 'QR_NOT_FOUND', message: '收款码文件不存在' }, { status: 404 });
  }
  const extension = account.qrCodePath.toLowerCase();
  const contentType = extension.endsWith('.jpg') || extension.endsWith('.jpeg')
    ? 'image/jpeg'
    : extension.endsWith('.webp')
      ? 'image/webp'
      : 'image/png';
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300'
    }
  });
}

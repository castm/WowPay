import fs from 'node:fs';
import path from 'node:path';
import { createRandomHex } from '@/src/lib/ids';

const ALLOWED_MIME = new Map<string, string>([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp']
]);

export interface StoredQrCode {
  relativePath: string;
  absolutePath: string;
}

export function saveAccountQrCodeImage(options: {
  accountId: string;
  mimeType: string;
  bytes: Buffer;
  uploadRoot?: string;
}): StoredQrCode {
  if (options.bytes.length === 0 || options.bytes.length > 2 * 1024 * 1024) {
    throw new Error('INVALID_QR_IMAGE_SIZE');
  }
  const extension = ALLOWED_MIME.get(options.mimeType);
  if (!extension) {
    throw new Error('INVALID_QR_IMAGE_TYPE');
  }
  const root = options.uploadRoot || path.resolve('data/uploads');
  fs.mkdirSync(root, { recursive: true });
  const fileName = `${options.accountId}-${createRandomHex(6)}${extension}`;
  const absolutePath = path.join(root, fileName);
  fs.writeFileSync(absolutePath, options.bytes);
  return { relativePath: fileName, absolutePath };
}

export function readAccountQrCodeImage(relativePath: string, uploadRoot?: string): Buffer | null {
  const root = uploadRoot || path.resolve('data/uploads');
  const absolutePath = path.resolve(root, relativePath);
  if (!absolutePath.startsWith(path.resolve(root))) return null;
  if (!fs.existsSync(absolutePath)) return null;
  return fs.readFileSync(absolutePath);
}

export function deleteAccountQrCodeImage(relativePath: string, uploadRoot?: string): boolean {
  const root = uploadRoot || path.resolve('data/uploads');
  const absolutePath = path.resolve(root, relativePath);
  if (!absolutePath.startsWith(path.resolve(root))) return false;
  if (!fs.existsSync(absolutePath)) return false;
  fs.unlinkSync(absolutePath);
  return true;
}

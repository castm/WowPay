import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export function createId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

export function createRandomHex(byteLength: number): string {
  return randomBytes(byteLength).toString('hex');
}

export function createOrderNo(now: Date = new Date()): string {
  const compact = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `WP${compact}${randomBytes(3).toString('hex').toUpperCase()}`;
}

export function hmacSha256Hex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function safeEqualsHex(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export { randomUUID };

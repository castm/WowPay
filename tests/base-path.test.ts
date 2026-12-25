import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadBasePath(value: string | undefined) {
  vi.resetModules();
  if (value === undefined) delete process.env.NEXT_PUBLIC_WOPAY_BASE_PATH;
  else process.env.NEXT_PUBLIC_WOPAY_BASE_PATH = value;
  return import('@/src/lib/base-path');
}

describe('wopay base path', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_WOPAY_BASE_PATH;
  });

  it('serves from the root when no base path is configured (local default)', async () => {
    const basePath = await loadBasePath(undefined);
    expect(basePath.WOPAY_BASE_PATH).toBe('');
    expect(basePath.WOPAY_COOKIE_PATH).toBe('/');
    expect(basePath.withWopayBasePath('/api/public/qr/account/a1')).toBe('/api/public/qr/account/a1');
    expect(basePath.stripWopayBasePath('/api/v1/orders')).toBe('/api/v1/orders');
  });

  it('prefixes and strips the configured sub-path', async () => {
    const basePath = await loadBasePath('/wopay');
    expect(basePath.WOPAY_BASE_PATH).toBe('/wopay');
    expect(basePath.WOPAY_COOKIE_PATH).toBe('/wopay');
    expect(basePath.withWopayBasePath('/api/v1/orders')).toBe('/wopay/api/v1/orders');
    expect(basePath.withWopayBasePath('/wopay/api/v1/orders')).toBe('/wopay/api/v1/orders');
    expect(basePath.stripWopayBasePath('/wopay/api/v1/orders')).toBe('/api/v1/orders');
    expect(basePath.stripWopayBasePath('/wopay')).toBe('/');
  });
});

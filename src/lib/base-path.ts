/**
 * Optional public sub-path WoPay is mounted under (e.g. https://example.com/wopay).
 * Empty by default so local dev/start serves from the root (http://localhost:3100/);
 * production sets NEXT_PUBLIC_WOPAY_BASE_PATH=/wopay before `next build` because
 * Next.js `basePath` is fixed at build time.
 */
const rawBasePath = process.env.NEXT_PUBLIC_WOPAY_BASE_PATH ?? '';

export const WOPAY_BASE_PATH = rawBasePath === '/' ? '' : rawBasePath.replace(/\/+$/, '');

export const WOPAY_COOKIE_PATH = WOPAY_BASE_PATH || '/';

export function withWopayBasePath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (!WOPAY_BASE_PATH) return normalized;
  if (normalized === WOPAY_BASE_PATH || normalized.startsWith(`${WOPAY_BASE_PATH}/`)) return normalized;
  return `${WOPAY_BASE_PATH}${normalized}`;
}

export function stripWopayBasePath(pathname: string): string {
  if (!WOPAY_BASE_PATH) return pathname;
  if (pathname === WOPAY_BASE_PATH) return '/';
  if (pathname.startsWith(`${WOPAY_BASE_PATH}/`)) {
    return pathname.slice(WOPAY_BASE_PATH.length);
  }
  return pathname;
}

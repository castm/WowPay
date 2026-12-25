/**
 * Public sub-path WoPay is mounted under (e.g. https://example.com/wopay).
 * Kept in one place so Next.js config, server code and client code agree.
 */
export const WOPAY_BASE_PATH = process.env.NEXT_PUBLIC_WOPAY_BASE_PATH || '/wopay';

export function withWopayBasePath(path: string): string {
  if (path === WOPAY_BASE_PATH || path.startsWith(`${WOPAY_BASE_PATH}/`)) return path;
  return `${WOPAY_BASE_PATH}${path.startsWith('/') ? path : `/${path}`}`;
}

export function stripWopayBasePath(pathname: string): string {
  if (pathname === WOPAY_BASE_PATH) return '/';
  if (pathname.startsWith(`${WOPAY_BASE_PATH}/`)) {
    return pathname.slice(WOPAY_BASE_PATH.length);
  }
  return pathname;
}

import { AlipayApiError } from '@/src/lib/alipay';

export const RATE_LIMIT_RETRY_DELAY_SECONDS = 60;
export const MAX_POLL_BACKOFF_SECONDS = 60;

const RATE_LIMIT_ERROR_CODES = new Set(['USER_RATE_LIMIT', 'SYSTEM_RATE_LIMIT']);

export function computePollRetryDelaySeconds(
  consecutiveFailures: number,
  errorCode: string | null
): number {
  if (errorCode && RATE_LIMIT_ERROR_CODES.has(errorCode)) {
    return RATE_LIMIT_RETRY_DELAY_SECONDS;
  }
  const exponent = Math.max(0, consecutiveFailures - 1);
  return Math.min(2 ** exponent, MAX_POLL_BACKOFF_SECONDS);
}

export function extractAlipayErrorCode(error: unknown): string | null {
  return error instanceof AlipayApiError ? error.code : null;
}

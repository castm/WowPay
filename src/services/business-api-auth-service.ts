import type { DatabaseSync } from 'node:sqlite';
import { sha256Hex } from '@/src/lib/crypto';
import { hmacSha256Hex, safeEqualsHex } from '@/src/lib/ids';
import { addSeconds, nowIso } from '@/src/lib/time';
import { getAppByAppId } from '@/src/services/app-service';
import type { BusinessAppRecord } from '@/src/lib/types';

const SIGNATURE_TIMESTAMP_TOLERANCE_SECONDS = 300;
const NONCE_TTL_SECONDS = 300;

export interface BusinessRequestAuthInput {
  method: string;
  path: string;
  rawBody: string;
  headers: {
    appId: string | null;
    timestamp: string | null;
    nonce: string | null;
    signature: string | null;
  };
}

export interface BusinessRequestLike {
  method: string;
  path: string;
  rawBody: string;
  headers: { get(name: string): string | null };
}

export type BusinessRequestAuthResult =
  | { ok: true; app: BusinessAppRecord }
  | { ok: false; code: string; status: number };

export function buildBusinessSignatureCanonical(
  method: string,
  path: string,
  timestamp: string,
  nonce: string,
  rawBody: string
): string {
  return [method.toUpperCase(), path, timestamp, nonce, sha256Hex(rawBody)].join('\n');
}

export function signBusinessRequest(appSecret: string, canonicalString: string): string {
  return hmacSha256Hex(appSecret, canonicalString);
}

export function authenticateBusinessRequestFromHeaders(
  database: DatabaseSync,
  request: BusinessRequestLike
): BusinessRequestAuthResult {
  return authenticateBusinessRequest(database, {
    method: request.method,
    path: request.path,
    rawBody: request.rawBody,
    headers: {
      appId: request.headers.get('x-wopay-app-id'),
      timestamp: request.headers.get('x-wopay-timestamp'),
      nonce: request.headers.get('x-wopay-nonce'),
      signature: request.headers.get('x-wopay-signature')
    }
  });
}

export function authenticateBusinessRequest(
  database: DatabaseSync,
  input: BusinessRequestAuthInput
): BusinessRequestAuthResult {
  const { appId, timestamp, nonce, signature } = input.headers;
  if (!appId || !timestamp || !nonce || !signature) {
    return { ok: false, code: 'MISSING_AUTH_HEADERS', status: 401 };
  }
  const app = getAppByAppId(database, appId);
  if (!app || !app.enabled) {
    return { ok: false, code: 'APP_DISABLED', status: 401 };
  }
  const timestampSeconds = Number.parseInt(timestamp, 10);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(timestampSeconds) ||
    Math.abs(nowSeconds - timestampSeconds) > SIGNATURE_TIMESTAMP_TOLERANCE_SECONDS
  ) {
    return { ok: false, code: 'TIMESTAMP_EXPIRED', status: 401 };
  }
  const now = nowIso();
  database.prepare('DELETE FROM nonces WHERE expires_at < ?').run(now);
  const existingNonce = database.prepare('SELECT nonce FROM nonces WHERE nonce = ?').get(nonce);
  if (existingNonce) {
    return { ok: false, code: 'NONCE_REPLAYED', status: 401 };
  }
  const canonical = buildBusinessSignatureCanonical(
    input.method,
    input.path,
    timestamp,
    nonce,
    input.rawBody
  );
  const expected = signBusinessRequest(app.appSecret, canonical);
  if (!safeEqualsHex(expected, signature)) {
    return { ok: false, code: 'SIGN_INVALID', status: 401 };
  }
  database
    .prepare('INSERT INTO nonces (nonce, expires_at) VALUES (?, ?)')
    .run(nonce, addSeconds(now, NONCE_TTL_SECONDS));
  return { ok: true, app };
}

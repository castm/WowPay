import type { DatabaseSync } from 'node:sqlite';
import { hmacSha256Hex } from '@/src/lib/ids';
import { createLogger } from '@/src/lib/logger';
import { addSeconds, nowIso } from '@/src/lib/time';
import { WEBHOOK_RETRY_DELAYS_SECONDS } from '@/src/services/settings-service';
import { getAppById } from '@/src/services/app-service';

interface DeliveryRow {
  id: string;
  event_id: string;
  app_id: string;
  url: string;
  status: string;
  attempts: number;
  next_attempt_at: string | null;
  last_status_code: number | null;
  last_response: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  event_id: string;
  payload_json: string;
}

export const WEBHOOK_REQUEST_TIMEOUT_MS = 10_000;

export function buildWebhookSignatureHeaders(options: {
  appSecret: string;
  eventId: string;
  timestamp: string;
  rawBody: string;
}): { eventId: string; timestamp: string; signature: string } {
  const signature = hmacSha256Hex(
    options.appSecret,
    `${options.eventId}.${options.timestamp}.${options.rawBody}`
  );
  return { eventId: options.eventId, timestamp: options.timestamp, signature };
}

export async function deliverPendingWebhooks(options: {
  database: DatabaseSync;
  fetchImpl?: typeof fetch;
  now?: Date;
  requestTimeoutMs?: number;
}): Promise<{ attempted: number; succeeded: number; failed: number }> {
  const logger = createLogger('WebhookNotifier');
  const { database } = options;
  const now = options.now ?? new Date();
  const nowText = now.toISOString();
  const deliveries = database
    .prepare(
      "SELECT * FROM webhook_deliveries WHERE status IN ('pending', 'retrying') AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at ASC LIMIT 50"
    )
    .all(nowText) as unknown as DeliveryRow[];
  const fetchImpl = options.fetchImpl ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? WEBHOOK_REQUEST_TIMEOUT_MS;
  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  for (const delivery of deliveries) {
    const event = database
      .prepare('SELECT event_id, payload_json FROM events WHERE event_id = ?')
      .get(delivery.event_id) as EventRow | undefined;
    const app = getAppById(database, delivery.app_id);
    if (!event || !app) {
      database
        .prepare(
          "UPDATE webhook_deliveries SET status = 'abandoned', last_error = ?, updated_at = ? WHERE id = ?"
        )
        .run('EVENT_OR_APP_MISSING', nowText, delivery.id);
      logger.error('Webhook delivery abandoned: event or app missing', {
        deliveryId: delivery.id,
        eventId: delivery.event_id,
        appId: delivery.app_id
      });
      continue;
    }
    attempted += 1;
    const rawBody = event.payload_json;
    const timestampSeconds = String(Math.floor(now.getTime() / 1000));
    const headers = buildWebhookSignatureHeaders({
      appSecret: app.appSecret,
      eventId: event.event_id,
      timestamp: timestampSeconds,
      rawBody
    });
    let statusCode: number | null = null;
    let responseText: string | null = null;
    let errorText: string | null = null;
    try {
      const response = await fetchImpl(delivery.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-WoPay-Event-Id': headers.eventId,
          'X-WoPay-Timestamp': headers.timestamp,
          'X-WoPay-Signature': headers.signature
        },
        body: rawBody,
        signal: AbortSignal.timeout(requestTimeoutMs)
      });
      statusCode = response.status;
      responseText = (await response.text()).slice(0, 2048);
    } catch (error) {
      errorText = error instanceof Error ? error.message : String(error);
    }
    const attempts = delivery.attempts + 1;
    const isSuccess = statusCode !== null && statusCode >= 200 && statusCode < 300;
    if (isSuccess) {
      succeeded += 1;
      database
        .prepare(
          `UPDATE webhook_deliveries SET status = 'success', attempts = ?, last_status_code = ?, last_response = ?, last_error = NULL, next_attempt_at = NULL, updated_at = ? WHERE id = ?`
        )
        .run(attempts, statusCode, responseText, nowText, delivery.id);
      logger.info('Webhook delivered', {
        eventId: delivery.event_id,
        appId: delivery.app_id,
        url: delivery.url,
        attempts,
        statusCode
      });
      continue;
    }
    failed += 1;
    const delaySeconds = WEBHOOK_RETRY_DELAYS_SECONDS[Math.min(attempts - 1, WEBHOOK_RETRY_DELAYS_SECONDS.length - 1)];
    const isExhausted = attempts >= 8;
    const nextAttemptAt = isExhausted ? null : addSeconds(nowText, delaySeconds);
    database
      .prepare(
        `UPDATE webhook_deliveries SET status = ?, attempts = ?, last_status_code = ?, last_response = ?, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        isExhausted ? 'abandoned' : 'retrying',
        attempts,
        statusCode,
        responseText,
        errorText,
        nextAttemptAt,
        nowText,
        delivery.id
      );
    const failureContext = {
      eventId: delivery.event_id,
      appId: delivery.app_id,
      url: delivery.url,
      attempts,
      statusCode,
      error: errorText
    };
    if (isExhausted) {
      logger.error('Webhook delivery abandoned after max attempts', failureContext);
    } else {
      logger.warn('Webhook delivery failed, scheduled retry', {
        ...failureContext,
        nextAttemptAt
      });
    }
  }
  return { attempted, succeeded, failed };
}

export function redeliverWebhookManually(
  database: DatabaseSync,
  deliveryId: string
): boolean {
  const archivedRow = database
    .prepare(
      `SELECT d.archived_at AS delivery_archived_at, e.archived_at AS event_archived_at
       FROM webhook_deliveries d
       LEFT JOIN events e ON e.event_id = d.event_id
       WHERE d.id = ?`
    )
    .get(deliveryId) as
    | { delivery_archived_at: string | null; event_archived_at: string | null }
    | undefined;
  if (!archivedRow || archivedRow.delivery_archived_at !== null || archivedRow.event_archived_at !== null) {
    return false;
  }
  const now = nowIso();
  const result = database
    .prepare(
      "UPDATE webhook_deliveries SET status = 'pending', next_attempt_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM events e WHERE e.event_id = webhook_deliveries.event_id AND e.archived_at IS NOT NULL)"
    )
    .run(now, now, deliveryId);
  return Number(result.changes) === 1;
}

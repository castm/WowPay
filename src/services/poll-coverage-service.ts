import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '@/src/lib/time';

interface RuntimeStateRow {
  key: string;
  last_error: string | null;
  last_success_at: string | null;
  last_attempt_at: string | null;
  last_covered_until: string | null;
  updated_at: string;
}

export interface PollCoverage {
  lastSuccessAt: string | null;
  lastCoveredUntil: string | null;
}

function buildPollStateKey(accountId: string): string {
  return `poll:${accountId}`;
}

export function getPollCoverage(database: DatabaseSync, accountId: string): PollCoverage {
  const row = database
    .prepare('SELECT * FROM operation_runtime_state WHERE key = ?')
    .get(buildPollStateKey(accountId)) as RuntimeStateRow | undefined;
  return {
    lastSuccessAt: row?.last_success_at ?? null,
    lastCoveredUntil: row?.last_covered_until ?? null
  };
}

export function recordPollSuccess(
  database: DatabaseSync,
  accountId: string,
  coveredUntilIso: string
): void {
  const now = nowIso();
  database
    .prepare(
      `INSERT INTO operation_runtime_state
         (key, last_error, last_success_at, last_attempt_at, last_covered_until, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         last_error = NULL,
         last_success_at = excluded.last_success_at,
         last_attempt_at = excluded.last_attempt_at,
         last_covered_until = excluded.last_covered_until,
         updated_at = excluded.updated_at`
    )
    .run(buildPollStateKey(accountId), now, now, coveredUntilIso, now);
}

export function recordPollFailure(
  database: DatabaseSync,
  accountId: string,
  errorMessage: string
): void {
  const now = nowIso();
  database
    .prepare(
      `INSERT INTO operation_runtime_state
         (key, last_error, last_success_at, last_attempt_at, last_covered_until, updated_at)
       VALUES (?, ?, NULL, ?, NULL, ?)
       ON CONFLICT(key) DO UPDATE SET
         last_error = excluded.last_error,
         last_attempt_at = excluded.last_attempt_at,
         updated_at = excluded.updated_at`
    )
    .run(buildPollStateKey(accountId), errorMessage, now, now);
}

import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '@/src/lib/config';
import { createLogger } from '@/src/lib/logger';
import { AlipayApiError, queryAlipayAccountLog } from '@/src/lib/alipay';
import { parseAlipayAmountToCents } from '@/src/lib/money';
import type { AlipayAccountRecord } from '@/src/lib/types';
import { getDecryptedPrivateKey, getEnabledAccounts } from '@/src/services/account-service';
import { matchReceiptToOrder } from '@/src/services/matcher-service';
import { expireOrdersCoveredByPoll } from '@/src/services/order-service';
import { recordPollFailure, recordPollSuccess } from '@/src/services/poll-coverage-service';
import { insertReceiptIfNew } from '@/src/services/receipt-service';
import { getSettings } from '@/src/services/settings-service';
import { computePollRetryDelaySeconds } from '@/src/worker/poll-backoff-policy';

export interface AccountPollResult {
  accountId: string;
  queried: boolean;
  newReceipts: number;
  matched: number;
  expired: number;
  error?: string;
  errorCode?: string | null;
}

interface AccountPollBackoffState {
  consecutiveFailures: number;
  nextAttemptAtMs: number;
}

const MAX_PAGES = 5;
// 支付宝 accountlog.query 实测硬约束：start_time 与 end_time 间隔超过 31 天返回 INVALID_PARAMETER
const MAX_QUERY_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;
const accountPollBackoffStates = new Map<string, AccountPollBackoffState>();

export function resetAccountPollBackoffStates(): void {
  accountPollBackoffStates.clear();
}

export function getEarliestRelevantOrderCreatedAt(
  database: DatabaseSync,
  accountId: string,
  now: Date,
  lateReceiptGraceSeconds: number
): string | null {
  const lateCutoffIso = new Date(now.getTime() - lateReceiptGraceSeconds * 1000).toISOString();
  const row = database
    .prepare(
      `SELECT MIN(created_at) AS earliest FROM orders
       WHERE alipay_account_id = ?
         AND archived_at IS NULL
         AND (
           status = 'pending'
           OR (status = 'expired' AND closed_at IS NOT NULL AND closed_at >= ?)
         )`
    )
    .get(accountId, lateCutoffIso) as { earliest: string | null } | undefined;
  return row?.earliest ?? null;
}

function floorDateToSecondIso(date: Date): string {
  return new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString();
}

export async function pollAccountOnce(options: {
  database: DatabaseSync;
  config: AppConfig;
  account: AlipayAccountRecord;
  fetchImpl?: typeof fetch;
}): Promise<AccountPollResult> {
  const logger = createLogger('AlipayPoller');
  const { database, config, account } = options;
  const settings = getSettings(database);
  const endTime = new Date();
  const earliest = getEarliestRelevantOrderCreatedAt(
    database,
    account.id,
    endTime,
    settings.lateReceiptGraceSeconds
  );
  if (!earliest) return { accountId: account.id, queried: false, newReceipts: 0, matched: 0, expired: 0 };
  const desiredStartMs = new Date(earliest).getTime() - 60_000;
  const startTime = new Date(Math.max(desiredStartMs, endTime.getTime() - MAX_QUERY_WINDOW_MS));
  let pageNo = 1;
  let newReceipts = 0;
  let matched = 0;
  logger.debug('Polling Alipay account logs', {
    accountId: account.id,
    accountName: account.name,
    startTime: startTime.toISOString(),
    endTime: endTime.toISOString()
  });
  try {
    while (pageNo <= MAX_PAGES) {
      const result = await queryAlipayAccountLog({
        gatewayUrl: config.alipayGateway,
        credentials: {
          appId: account.appId,
          appPrivateKeyPem: getDecryptedPrivateKey(account, config),
          alipayPublicKeyPem: account.alipayPublicKey,
          billUserId: account.billUserId ?? undefined,
          openId: account.openId ?? undefined
        },
        startTime,
        endTime,
        pageNo,
        pageSize: 1000,
        fetchImpl: options.fetchImpl,
        amountParser: parseAlipayAmountToCents
      });
      logger.debug('Alipay account log page fetched', {
        accountId: account.id,
        pageNo,
        entryCount: result.entries.length,
        totalSize: result.totalSize
      });
      for (const entry of result.entries) {
        if (!entry.accountLogId) continue;
        const inserted = insertReceiptIfNew(database, account.id, entry);
        if (!inserted.inserted || !inserted.receipt) continue;
        newReceipts += 1;
        const matchResult = matchReceiptToOrder(database, inserted.receipt);
        if (matchResult.matched) matched += 1;
      }
      const total = Number.parseInt(result.totalSize, 10);
      const pageSize = Number.parseInt(result.pageSize, 10);
      if (!Number.isFinite(total) || !Number.isFinite(pageSize) || total <= pageSize * pageNo) {
        break;
      }
      pageNo += 1;
    }
    const coveredUntilIso = floorDateToSecondIso(endTime);
    recordPollSuccess(database, account.id, coveredUntilIso);
    const expired = expireOrdersCoveredByPoll(database, account.id, coveredUntilIso);
    logger.debug('Account poll completed', {
      accountId: account.id,
      coveredUntil: coveredUntilIso,
      newReceipts,
      matched,
      expired
    });
    return { accountId: account.id, queried: true, newReceipts, matched, expired };
  } catch (error) {
    const errorCode = error instanceof AlipayApiError ? error.subCode || error.code : null;
    const message =
      error instanceof AlipayApiError
        ? `${error.code}:${error.subCode}:${error.message}`
        : error instanceof Error
          ? error.message
          : String(error);
    recordPollFailure(database, account.id, message);
    logger.warn('Account poll failed', {
      accountId: account.id,
      accountName: account.name,
      errorCode,
      error: message
    });
    return {
      accountId: account.id,
      queried: true,
      newReceipts,
      matched,
      expired: 0,
      error: message,
      errorCode
    };
  }
}

export async function pollAllEnabledAccounts(options: {
  database: DatabaseSync;
  config: AppConfig;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<AccountPollResult[]> {
  const { database } = options;
  const nowMs = options.nowMs ?? Date.now();
  const accounts = getEnabledAccounts(database);
  const results: AccountPollResult[] = [];
  for (const account of accounts) {
    const backoffState = accountPollBackoffStates.get(account.id);
    if (backoffState && nowMs < backoffState.nextAttemptAtMs) {
      continue;
    }
    const result = await pollAccountOnce({ ...options, account });
    results.push(result);
    if (result.error) {
      const consecutiveFailures = (backoffState?.consecutiveFailures ?? 0) + 1;
      const delaySeconds = computePollRetryDelaySeconds(
        consecutiveFailures,
        result.errorCode ?? null
      );
      accountPollBackoffStates.set(account.id, {
        consecutiveFailures,
        nextAttemptAtMs: nowMs + delaySeconds * 1000
      });
    } else {
      accountPollBackoffStates.delete(account.id);
    }
  }
  return results;
}

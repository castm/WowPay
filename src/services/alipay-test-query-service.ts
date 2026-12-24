import { AlipayApiError, queryAlipayAccountLog } from '@/src/lib/alipay';
import { parseAlipayAmountToCents } from '@/src/lib/money';
import type { AppConfig } from '@/src/lib/config';
import type { AlipayAccountRecord } from '@/src/lib/types';
import { getDecryptedPrivateKey } from '@/src/services/account-service';

export interface AlipayTestQueryResult {
  ok: boolean;
  error?: string;
  entryCount?: number;
  preview?: Array<{
    accountLogId: string;
    direction: string;
    amount: string;
    transDt: string;
  }>;
}

export async function runAlipayTestQuery(options: {
  account: AlipayAccountRecord;
  config: AppConfig;
  fetchImpl?: typeof fetch;
}): Promise<AlipayTestQueryResult> {
  const { account, config } = options;
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - 24 * 3600 * 1000);
  try {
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
      pageNo: 1,
      pageSize: 100,
      fetchImpl: options.fetchImpl,
      amountParser: parseAlipayAmountToCents
    });
    return {
      ok: true,
      entryCount: result.entries.length,
      preview: result.entries.slice(0, 10).map((entry) => ({
        accountLogId: entry.accountLogId,
        direction: entry.direction,
        amount: (entry.amountCents / 100).toFixed(2),
        transDt: entry.transDt
      }))
    };
  } catch (error) {
    if (error instanceof AlipayApiError) {
      return { ok: false, error: `${error.code} ${error.subCode} ${error.message}` };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

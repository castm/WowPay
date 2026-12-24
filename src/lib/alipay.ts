import { createSign, createVerify } from 'node:crypto';
import { formatShanghaiDateTime } from '@/src/lib/time';

export interface AlipayAccountCredentials {
  appId: string;
  appPrivateKeyPem: string;
  alipayPublicKeyPem: string;
  billUserId?: string;
  openId?: string;
}

export interface AlipayAccountLogEntry {
  accountLogId: string;
  alipayOrderNo?: string;
  merchantOrderNo?: string;
  direction: string;
  amountCents: number;
  transDt: string;
  otherAccount?: string;
  type?: string;
  transMemo?: string;
  bizDesc?: string;
  bizNos?: string;
  raw: Record<string, unknown>;
}

export interface AlipayAccountLogQueryResult {
  pageNo: string;
  pageSize: string;
  totalSize: string;
  entries: AlipayAccountLogEntry[];
}

export class AlipayApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly subCode: string,
    message: string
  ) {
    super(message);
    this.name = 'AlipayApiError';
  }
}

export function normalizeKeyText(rawKey: string, kind: 'private' | 'public'): string {
  const compact = rawKey.replace(/\s+/g, '').trim();
  if (compact.includes('-----BEGIN')) return rawKey.trim();
  const header = kind === 'private' ? 'PRIVATE KEY' : 'PUBLIC KEY';
  const lines = compact.match(/.{1,64}/g)?.join('\n') ?? compact;
  return `-----BEGIN ${header}-----\n${lines}\n-----END ${header}-----`;
}

function buildSignContent(parameters: Record<string, string>): string {
  return Object.keys(parameters)
    .filter((key) => key !== 'sign' && parameters[key] !== undefined && parameters[key] !== '')
    .sort()
    .map((key) => `${key}=${parameters[key]}`)
    .join('&');
}

export function signAlipayParameters(
  parameters: Record<string, string>,
  appPrivateKeyPem: string
): string {
  const signer = createSign('RSA-SHA256');
  signer.update(buildSignContent(parameters), 'utf8');
  signer.end();
  return signer.sign(normalizeKeyText(appPrivateKeyPem, 'private'), 'base64');
}

export function verifyAlipayResponseSignature(
  rawResponseText: string,
  alipayPublicKeyPem: string
): boolean {
  let parsed: { sign?: string; [key: string]: unknown };
  try {
    parsed = JSON.parse(rawResponseText);
  } catch {
    return false;
  }
  const sign = parsed.sign;
  if (typeof sign !== 'string' || !sign) return false;
  const responseKey = Object.keys(parsed).find((key) => key.endsWith('_response'));
  if (!responseKey) return false;
  const content = JSON.stringify(parsed[responseKey]);
  const verifier = createVerify('RSA-SHA256');
  verifier.update(content, 'utf8');
  verifier.end();
  return verifier.verify(normalizeKeyText(alipayPublicKeyPem, 'public'), sign, 'base64');
}

export function buildAccountLogQueryParameters(
  credentials: AlipayAccountCredentials,
  startTime: Date,
  endTime: Date,
  pageNo: number,
  pageSize: number
): Record<string, string> {
  const bizContent: Record<string, string> = {
    start_time: formatShanghaiDateTime(startTime),
    end_time: formatShanghaiDateTime(endTime),
    page_no: String(pageNo),
    page_size: String(pageSize)
  };
  if (credentials.billUserId) {
    bizContent.bill_user_id = credentials.billUserId;
  } else if (credentials.openId) {
    bizContent.open_id = credentials.openId;
  }
  const parameters: Record<string, string> = {
    app_id: credentials.appId,
    method: 'alipay.data.bill.accountlog.query',
    format: 'JSON',
    charset: 'UTF-8',
    sign_type: 'RSA2',
    timestamp: formatShanghaiDateTime(new Date()),
    version: '1.0',
    biz_content: JSON.stringify(bizContent)
  };
  parameters.sign = signAlipayParameters(parameters, credentials.appPrivateKeyPem);
  return parameters;
}

export async function queryAlipayAccountLog(options: {
  gatewayUrl: string;
  credentials: AlipayAccountCredentials;
  startTime: Date;
  endTime: Date;
  pageNo: number;
  pageSize: number;
  fetchImpl?: typeof fetch;
  amountParser: (raw: string) => number;
}): Promise<AlipayAccountLogQueryResult> {
  const parameters = buildAccountLogQueryParameters(
    options.credentials,
    options.startTime,
    options.endTime,
    options.pageNo,
    options.pageSize
  );
  const body = new URLSearchParams(parameters).toString();
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(options.gatewayUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body
  });
  const rawText = await response.text();
  if (!verifyAlipayResponseSignature(rawText, options.credentials.alipayPublicKeyPem)) {
    throw new AlipayApiError('SIGNATURE_INVALID', 'SIGNATURE_INVALID', '支付宝响应验签失败');
  }
  const parsed = JSON.parse(rawText) as Record<string, any>;
  const payload = parsed.alipay_data_bill_accountlog_query_response;
  if (!payload || payload.code !== '10000') {
    throw new AlipayApiError(
      String(payload?.code ?? 'UNKNOWN'),
      String(payload?.sub_code ?? ''),
      String(payload?.sub_msg ?? payload?.msg ?? '支付宝查询失败')
    );
  }
  const detailList = Array.isArray(payload.detail_list) ? payload.detail_list : [];
  const entries = detailList.map((item: Record<string, unknown>) => ({
    accountLogId: String(item.account_log_id ?? ''),
    alipayOrderNo: item.alipay_order_no ? String(item.alipay_order_no) : undefined,
    merchantOrderNo: item.merchant_order_no ? String(item.merchant_order_no) : undefined,
    direction: String(item.direction ?? ''),
    amountCents: options.amountParser(String(item.trans_amount ?? '0')),
    transDt: String(item.trans_dt ?? ''),
    otherAccount: item.other_account ? String(item.other_account) : undefined,
    type: item.type ? String(item.type) : undefined,
    transMemo: item.trans_memo ? String(item.trans_memo) : undefined,
    bizDesc: item.biz_desc ? String(item.biz_desc) : undefined,
    bizNos: item.biz_nos ? String(item.biz_nos) : undefined,
    raw: item
  }));
  return {
    pageNo: String(payload.page_no ?? options.pageNo),
    pageSize: String(payload.page_size ?? options.pageSize),
    totalSize: String(payload.total_size ?? entries.length),
    entries
  };
}

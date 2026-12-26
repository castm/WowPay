export type OrderStatus = 'pending' | 'paid' | 'expired' | 'canceled';

export interface AlipayAccountRecord {
  id: string;
  name: string;
  billUserId: string | null;
  openId: string | null;
  appId: string;
  appPrivateKeyEnc: string;
  alipayPublicKey: string;
  qrCodePath: string | null;
  qrCodeContent: string | null;
  businessAppId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessAppRecord {
  id: string;
  appId: string;
  appSecret: string;
  name: string;
  callbackUrl: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  orderNo: string;
  appId: string;
  outTradeNo: string;
  amountCents: number;
  status: OrderStatus;
  alipayAccountId: string;
  qrCodeUrl: string;
  payDeadline: string;
  lockExpiresAt: string;
  closedAt: string | null;
  paidAt: string | null;
  matchedReceiptId: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ReceiptRecord {
  id: string;
  alipayAccountId: string;
  accountLogId: string;
  alipayOrderNo: string | null;
  merchantOrderNo: string | null;
  direction: string;
  amountCents: number;
  transDt: string;
  otherAccount: string | null;
  receiptType: string | null;
  transMemo: string | null;
  bizDesc: string | null;
  bizNos: string | null;
  rawJson: string;
  matchedOrderId: string | null;
  matchState: string;
  createdAt: string;
  archivedAt: string | null;
}

export interface WebhookEventRecord {
  id: string;
  eventId: string;
  type: string;
  orderId: string;
  appId: string;
  payloadJson: string;
  createdAt: string;
  archivedAt: string | null;
}

export interface WebhookDeliveryRecord {
  id: string;
  eventId: string;
  appId: string;
  url: string;
  status: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastStatusCode: number | null;
  lastResponse: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

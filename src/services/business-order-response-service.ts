import { formatCentsToAmount } from '@/src/lib/money';
import type { OrderRecord } from '@/src/lib/types';

export interface BusinessOrderResponsePayload {
  order_no: string;
  out_trade_no: string;
  amount: string;
  status: OrderRecord['status'];
  pay_deadline: string;
  lock_expires_at: string;
  qr_code_url: string;
  paid_at: string | null;
  closed_at: string | null;
}

export function toBusinessOrderResponsePayload(order: OrderRecord): BusinessOrderResponsePayload {
  return {
    order_no: order.orderNo,
    out_trade_no: order.outTradeNo,
    amount: formatCentsToAmount(order.amountCents),
    status: order.status,
    pay_deadline: order.payDeadline,
    lock_expires_at: order.lockExpiresAt,
    qr_code_url: order.qrCodeUrl,
    paid_at: order.paidAt,
    closed_at: order.closedAt
  };
}

export interface BusinessApiErrorMapping {
  code: string;
  message: string;
  status: number;
}

const CREATE_ORDER_ERROR_MAPPINGS: Record<string, BusinessApiErrorMapping> = {
  INVALID_AMOUNT: { code: 'INVALID_REQUEST', message: '金额格式不正确', status: 400 },
  NO_BOUND_ALIPAY_ACCOUNT: {
    code: 'NO_BOUND_ALIPAY_ACCOUNT',
    message: '应用未绑定可用的支付宝账号',
    status: 409
  },
  ACCOUNT_QR_CODE_MISSING: {
    code: 'ACCOUNT_QR_CODE_MISSING',
    message: '绑定的支付宝账号缺少收款码',
    status: 500
  }
};

export function mapCreateOrderErrorToBusinessApiError(error: unknown): BusinessApiErrorMapping {
  const message = error instanceof Error ? error.message : String(error);
  return (
    CREATE_ORDER_ERROR_MAPPINGS[message] ?? {
      code: 'INTERNAL_ERROR',
      message,
      status: 500
    }
  );
}

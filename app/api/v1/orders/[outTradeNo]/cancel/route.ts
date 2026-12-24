import { NextResponse, type NextRequest } from 'next/server';
import { getDatabase } from '@/src/lib/db';
import { createLogger, extractRequestId } from '@/src/lib/logger';
import { authenticateBusinessRequestFromHeaders } from '@/src/services/business-api-auth-service';
import { toBusinessOrderResponsePayload } from '@/src/services/business-order-response-service';
import { cancelOrderByBusinessApi } from '@/src/services/order-service';

export const dynamic = 'force-dynamic';

const CANCEL_ERROR_STATUS: Record<string, number> = {
  ORDER_NOT_FOUND: 404,
  ORDER_SETTLING: 409,
  ORDER_ALREADY_PAID: 409,
  ORDER_EXPIRED: 409
};

const CANCEL_ERROR_MESSAGE: Record<string, string> = {
  ORDER_NOT_FOUND: '订单不存在',
  ORDER_SETTLING: '订单已进入支付确认窗，不能取消',
  ORDER_ALREADY_PAID: '订单已支付，不能取消',
  ORDER_EXPIRED: '订单已过期'
};

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ outTradeNo: string }> }
) {
  const logger = createLogger('api/v1/orders/:outTradeNo/cancel', extractRequestId(request.headers));
  const rawBody = await request.text();
  const database = getDatabase();
  const auth = authenticateBusinessRequestFromHeaders(database, {
    method: request.method,
    path: new URL(request.url).pathname,
    rawBody,
    headers: request.headers
  });
  if (!auth.ok) {
    logger.warn('Cancel order authentication failed', { code: auth.code, status: auth.status });
    return NextResponse.json({ code: auth.code, message: auth.code }, { status: auth.status });
  }
  const { outTradeNo } = await context.params;
  const result = cancelOrderByBusinessApi(database, auth.app.id, outTradeNo);
  if (!result.ok) {
    const status = CANCEL_ERROR_STATUS[result.code] ?? 409;
    logger.warn('Cancel order rejected', {
      appId: auth.app.appId,
      outTradeNo,
      code: result.code,
      status
    });
    return NextResponse.json(
      { code: result.code, message: CANCEL_ERROR_MESSAGE[result.code] ?? result.code },
      { status }
    );
  }
  logger.info('Order canceled by business api', {
    appId: auth.app.appId,
    outTradeNo,
    orderNo: result.order.orderNo,
    status: result.order.status
  });
  return NextResponse.json(toBusinessOrderResponsePayload(result.order));
}

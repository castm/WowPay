import { NextResponse, type NextRequest } from 'next/server';
import { getDatabase } from '@/src/lib/db';
import { createLogger, extractRequestId } from '@/src/lib/logger';
import { authenticateBusinessRequestFromHeaders } from '@/src/services/business-api-auth-service';
import { toBusinessOrderResponsePayload } from '@/src/services/business-order-response-service';
import { getOrderByOutTradeNo } from '@/src/services/order-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ outTradeNo: string }> }
) {
  const logger = createLogger('api/v1/orders/:outTradeNo', extractRequestId(request.headers));
  const database = getDatabase();
  const auth = authenticateBusinessRequestFromHeaders(database, {
    method: request.method,
    path: new URL(request.url).pathname,
    rawBody: '',
    headers: request.headers
  });
  if (!auth.ok) {
    logger.warn('Query order authentication failed', { code: auth.code, status: auth.status });
    return NextResponse.json({ code: auth.code, message: auth.code }, { status: auth.status });
  }
  const { outTradeNo } = await context.params;
  const order = getOrderByOutTradeNo(database, auth.app.id, outTradeNo);
  if (!order) {
    logger.warn('Query order not found', { appId: auth.app.appId, outTradeNo });
    return NextResponse.json({ code: 'ORDER_NOT_FOUND', message: '订单不存在' }, { status: 404 });
  }
  logger.debug('Order queried', {
    appId: auth.app.appId,
    outTradeNo,
    orderNo: order.orderNo,
    status: order.status
  });
  return NextResponse.json(toBusinessOrderResponsePayload(order));
}
